/* TrackerMed · simulados, provas e simulado diagnóstico — motor compartilhado.
 *
 * Um só lugar para os dados (a chave trackermed.simulados.v2 de sempre), as
 * contas (aproveitamento, classificação, análise por área, evolução), o modal
 * de registro e o painel "Simulados e provas". É carregado por simulados.html,
 * plannerstudy.html e historico.html: as três páginas registram, editam e
 * listam os mesmos registros — o que entra por uma aparece nas outras, sem
 * cadastrar duas vezes.
 *
 * O painel (TrackerMedSimulados.painel) é o mesmo componente no Planejamento
 * (coluna estreita) e no Histórico (seção larga): quem monta escolhe só o
 * formato. Ele se redesenha sozinho quando os registros mudam — ver "avisos
 * de mudança" mais abaixo.
 *
 * Shape de um registro. Os campos novos são opcionais — registros antigos, sem
 * `tipo`, valem como 'simulado', e sem `status`, como realizados:
 *   { id, tipo: 'simulado' | 'prova' | 'teste' | 'questoes' | 'diagnostico',
 *     materia, questoes, acertos, tempo: 'HH:MM' | '', data: 'YYYY-MM-DD',
 *     planoId, planoNome, conteudoId, conteudoNome, ts,
 *     sessaoBlocoId?, origem?: 'historico',          // lançado numa sessão do Histórico
 *     fromRevisao?, revHistId?,                      // lançado numa revisão
 *     areas?: [{ nome, questoes, acertos }],       // só no diagnóstico
 *     status?: 'agendado' | 'realizado' | 'cancelado',
 *     realizadoEm?: ts,                             // quando o resultado foi lançado
 *     agenda?: {                                    // só em quem nasceu agendado
 *       criadoEm: ts, data: 'YYYY-MM-DD' (data planejada; a última, se mudou),
 *       dataOriginal: 'YYYY-MM-DD', hora: 'HH:MM' | '',
 *       questoes: n | null, tempo: 'HH:MM' | '',    // previstos (opcionais)
 *       eventos: [{ em: ts, acao: 'agendado' | 'reagendado' | 'cancelado' |
 *                   'reaberto' | 'concluido', de?, para?, data? }] } }
 *
 * Agendamento: um simulado, prova, teste ou diagnóstico pode ser marcado para
 * uma data futura. Enquanto está 'agendado' (ou 'cancelado') ele NÃO é um
 * resultado: questoes/acertos ficam em 0, `data` é a data planejada, e nenhuma
 * conta (painel, página Simulados, Home, Dashboard, diagnóstico) o inclui — use
 * `realizado(s)` / `realizados()`. Ao concluir, o MESMO registro (mesmo id) vira
 * 'realizado' com o desempenho e a data em que foi feito; o bloco `agenda`
 * continua lá, com o log do planejamento (agendado, reagendado, concluído).
 *
 * 'questoes' é o BLOCO DE QUESTÕES (banco de questões, lista, app): conta em
 * tudo como os outros tipos e tem a aba própria (Questões) na página Simulados.
 *
 * Sessão de estudo (Histórico): o registro de estudo lança simulados e blocos
 * de questões feitos na sessão pelo campo `campoQuestoes` e grava com
 * `gravarDaSessao` — um registro por atividade, ligado ao bloco da sessão por
 * `sessaoBlocoId`, sem cópia dos números na sessão (ver "sessão de estudo"
 * mais abaixo).
 *
 * `conteudoId === '__todos__'` é a opção "Todos os conteúdos" (simulado ou
 * prova que cobre várias disciplinas). No diagnóstico, `questoes`/`acertos`
 * guardam a soma das áreas — Home e Dashboard, que só somam esses dois campos,
 * continuam funcionando sem saber que o tipo existe.
 */
(function () {
  'use strict';
  if (window.TrackerMedSimulados) return;

  const KEY = 'trackermed.simulados.v2';
  const PLANOS_KEY = 'trackermed.planos.v1';
  const FOCO_KEY = 'trackermed.semestreAtivo.v1';
  const SNAP_KEY = 'trackermed.semestres.v1';
  const DISC_KEY = 'trackermed.disciplinas.v1';
  const TODOS = '__todos__';
  const TODOS_NOME = 'Todos os conteúdos';
  // Abaixo da meta a área entra como prioridade de estudo — o mesmo limiar de
  // "conteúdos a reforçar" do Dashboard.
  const META = 70;
  // Com menos questões que isso o percentual de uma área oscila demais.
  const AMOSTRA_MIN = 10;

  // `nome` é a forma minúscula usada nas frases; `a` é o artigo (o simulado,
  // a prova, o teste, o bloco de questões, o diagnóstico). `curto` é o rótulo
  // das etiquetas (chips), onde o nome inteiro não cabe.
  const TIPOS = {
    simulado:    { label: 'Simulado',    icon: '📝', nome: 'simulado',    nomes: 'simulados',    a: 'o' },
    prova:       { label: 'Prova',       icon: '🎓', nome: 'prova',       nomes: 'provas',       a: 'a' },
    teste:       { label: 'Teste',       icon: '✏️', nome: 'teste',       nomes: 'testes',       a: 'o' },
    questoes:    { label: 'Bloco de questões', curto: 'Questões', icon: '✅', nome: 'bloco de questões', nomes: 'blocos de questões', a: 'o' },
    diagnostico: { label: 'Diagnóstico', icon: '🩺', nome: 'diagnóstico', nomes: 'diagnósticos', a: 'o' }
  };
  // Situação de um registro. Sem `status` = realizado (registros antigos).
  const STATUS = {
    agendado:  { label: 'Agendado',  icon: '📅' },
    realizado: { label: 'Realizado', icon: '✓' },
    cancelado: { label: 'Cancelado', icon: '✕' }
  };
  const PLANO_ICON = { semestre: '🎓', residencia: '🏥', enamed: '📋', objetivo: '📌' };

  // Situação de uma área no diagnóstico. São faixas de referência do site (não
  // um critério oficial): servem para ordenar o que estudar primeiro.
  const NIVEIS = {
    critico:    { label: 'Crítico',     faixa: 'abaixo de 50%', glifo: '!',
                  dica: 'Comece pela base: reveja a teoria dos temas centrais e só depois faça questões comentadas, anotando o motivo de cada erro.' },
    reforcar:   { label: 'Reforçar',    faixa: '50 a 69%',      glifo: '↑',
                  dica: 'A base existe, falta consistência: blocos de questões por tema e revisão dirigida do que você errou.' },
    consolidar: { label: 'Consolidar',  faixa: '70 a 84%',      glifo: '→',
                  dica: 'Mantenha o ritmo com questões mistas e revisão espaçada.' },
    forte:      { label: 'Ponto forte', faixa: '85% ou mais',   glifo: '✓',
                  dica: 'Só manutenção: revisão espaçada e questões dentro de simulados gerais.' }
  };
  function nivelDe(pct) {
    if (pct == null) return null;
    if (pct < 50) return 'critico';
    if (pct < META) return 'reforcar';
    if (pct < 85) return 'consolidar';
    return 'forte';
  }

  // As cinco grandes áreas das provas de residência — ponto de partida da
  // tabela do diagnóstico. A aluna renomeia, remove e acrescenta à vontade.
  const AREAS_PADRAO = ['Clínica Médica', 'Cirurgia Geral', 'Ginecologia e Obstetrícia', 'Pediatria', 'Medicina Preventiva e Social'];
  const AREAS_EXTRAS = ['Medicina de Família e Comunidade', 'Saúde Mental', 'Saúde Coletiva', 'Urgência e Emergência', 'Ciências Básicas', 'Ética e Bioética'];

  // ---- utilidades ---------------------------------------------------------
  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const jparse = (s, fb) => { try { const v = JSON.parse(s); return v == null ? fb : v; } catch (e) { return fb; } };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Chave de comparação de nomes: sem acento, sem caixa, espaços colapsados.
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const uid = () => 'sm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const pad2 = n => String(n).padStart(2, '0');
  const plural = (n, um, varios) => n === 1 ? um : varios;

  // Hoje (YYYY-MM-DD) no fuso de Cuiabá, como no resto do site (ver theme.js).
  function hoje() {
    if (window.TrackerMedTime) return window.TrackerMedTime.todayKey();
    const d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  // Dia (YYYY-MM-DD) de um timestamp — também no fuso de Cuiabá, para casar
  // com hoje() (um registro feito às 23h30 de lá não vira "amanhã" num aparelho
  // em outro fuso).
  function isoDeTs(ts) {
    const d = new Date(Number(ts) || 0);
    if (isNaN(d.getTime()) || !ts) return '';
    const T = window.TrackerMedTime;
    if (T && typeof T.parts === 'function') {
      try {
        const p = T.parts(d);
        if (p && p.year && p.month && p.day) return p.year + '-' + pad2(p.month) + '-' + pad2(p.day);
      } catch (e) {}
    }
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  // '2026-12-17' → '17 dez' (ou '17 dez 2025' quando o ano não é o atual).
  function fmtData(iso, opts) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return '';
    const curto = Number(m[3]) + ' ' + MESES[Number(m[2]) - 1];
    const anoAtual = hoje().slice(0, 4);
    if (opts && opts.ano === false) return curto;
    return (m[1] !== anoAtual || (opts && opts.ano)) ? curto + ' ' + m[1] : curto;
  }
  // '17/12/26' — rótulo compacto de eixo.
  function fmtDataNum(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? m[3] + '/' + m[2] + '/' + m[1].slice(2) : '';
  }
  function fmtTempo(t) {
    if (!t) return '—';
    const [h, m] = String(t).split(':').map(Number);
    if (!h && !m) return '—';
    if (h && m) return `${h}h ${pad2(m)}min`;
    if (h) return `${h}h`;
    return `${m}min`;
  }
  // Datas como dias de calendário (meio-dia UTC): somar e subtrair dias não
  // escorrega com horário de verão nem com o fuso do aparelho.
  const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const isoValido = iso => ISO_RE.test(iso || '');
  function utcDe(iso) {
    const m = ISO_RE.exec(iso || '');
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : NaN;
  }
  function somarDias(iso, n) {
    const t = utcDe(iso);
    if (isNaN(t)) return '';
    const d = new Date(t + n * 86400000);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  // Dias de `de` até `ate` (positivo = `ate` no futuro).
  function diasEntre(de, ate) {
    const a = utcDe(de), b = utcDe(ate);
    return (isNaN(a) || isNaN(b)) ? null : Math.round((b - a) / 86400000);
  }
  const DIAS_SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  // '2026-12-19' → 'sáb, 19 dez'
  function fmtDataSemana(iso, opts) {
    const t = utcDe(iso);
    if (isNaN(t)) return '';
    return DIAS_SEM[new Date(t).getUTCDay()] + ', ' + fmtData(iso, opts);
  }
  // Distância de hoje em palavras: 'hoje', 'amanhã', 'em 3 dias', 'ontem', 'há 2 dias'.
  function fmtRelativo(iso) {
    const n = diasEntre(hoje(), iso);
    if (n == null) return '';
    if (n === 0) return 'hoje';
    if (n === 1) return 'amanhã';
    if (n === -1) return 'ontem';
    return n > 0 ? `em ${n} dias` : `há ${-n} dias`;
  }
  // 'HH:MM' válido (00:00–23:59) ou ''.
  function horaValida(h) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(h || '').trim());
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return '';
    return pad2(Number(m[1])) + ':' + m[2];
  }

  // ---- dados --------------------------------------------------------------
  function load() {
    const v = jparse(lsGet(KEY), []);
    if (!Array.isArray(v)) return [];
    return v.filter(s => s && typeof s === 'object').map(s => { if (!s.id) s.id = uid(); return s; });
  }
  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); }
    catch (e) { return false; }
    emitir();
    return true;
  }
  function emitir() { try { window.dispatchEvent(new CustomEvent('tmsimulados')); } catch (e) {} }
  const get = id => load().find(s => s.id === id) || null;
  function remover(id) {
    const list = load();
    const i = list.findIndex(s => s.id === id);
    if (i < 0) return null;
    const [fora] = list.splice(i, 1);
    save(list);
    return { registro: fora, indice: i };
  }
  // Devolve um registro apagado ao lugar de onde saiu ("Desfazer").
  function restaurar(removido) {
    if (!removido || !removido.registro) return;
    const list = load();
    if (list.some(s => s.id === removido.registro.id)) return;
    list.splice(Math.min(removido.indice, list.length), 0, removido.registro);
    save(list);
  }
  // Troca um registro pela versão guardada (o "Desfazer" de concluir/cancelar).
  function substituir(rec) {
    if (!rec || !rec.id) return;
    const list = load();
    const i = list.findIndex(s => s.id === rec.id);
    if (i >= 0) list[i] = rec; else list.unshift(rec);
    save(list);
  }
  const tipoDe = s => (s && TIPOS[s.tipo]) ? s.tipo : 'simulado';
  const dataDe = s => (s && s.data) || isoDeTs(s && s.ts);

  // ---- agendamento ----------------------------------------------------------
  // Só o que foi realizado é resultado: é o que entra em média, questões,
  // classificação, diagnóstico, Home e Dashboard.
  const statusDe = s => (s && (s.status === 'agendado' || s.status === 'cancelado')) ? s.status : 'realizado';
  const realizado = s => statusDe(s) === 'realizado';
  const realizados = list => (list || load()).filter(realizado);
  // Data planejada (a atual) e horário de um agendamento.
  const dataPlanejada = s => (s && s.agenda && isoValido(s.agenda.data)) ? s.agenda.data : dataDe(s);
  const horaDe = s => (s && s.agenda && horaValida(s.agenda.hora)) || '';
  // Agendado com a data já passada e sem resultado lançado.
  const atrasado = s => statusDe(s) === 'agendado' && dataPlanejada(s) < hoje();
  // Agendados do mais próximo ao mais distante (os atrasados primeiro).
  function ordenarAgenda(list) {
    return list.slice().sort((x, y) =>
      String(dataPlanejada(x)).localeCompare(String(dataPlanejada(y))) ||
      String(horaDe(x) || '99').localeCompare(String(horaDe(y) || '99')) ||
      (Number(x.ts) || 0) - (Number(y.ts) || 0));
  }
  const agendados = list => ordenarAgenda((list || load()).filter(s => statusDe(s) === 'agendado'));
  const cancelados = list => ordenarAgenda((list || load()).filter(s => statusDe(s) === 'cancelado')).reverse();
  // Agendados de um dia (data planejada) — para o Histórico e o Planejamento.
  const agendadosDoDia = (iso, list) => agendados(list).filter(s => dataPlanejada(s) === iso);
  // '1 prova agendada', '2 simulados agendados', '3 agendamentos' (tipos mistos).
  function rotuloAgendados(list) {
    const n = (list || []).length;
    if (!n) return '';
    const tipos = new Set(list.map(tipoDe));
    if (tipos.size > 1) return `${n} ${plural(n, 'agendamento', 'agendamentos')}`;
    const t = TIPOS[[...tipos][0]];
    return n === 1 ? `1 ${t.nome} agendad${t.a}` : `${n} ${t.nomes} agendad${t.a}s`;
  }
  // Vezes que a data mudou depois de marcada.
  const nReagendamentos = s => ((s && s.agenda && Array.isArray(s.agenda.eventos)) ? s.agenda.eventos : []).filter(ev => ev && ev.acao === 'reagendado').length;
  function evento(acao, extra) { return Object.assign({ em: Date.now(), acao }, extra || {}); }
  function comEvento(agenda, ev) {
    const a = Object.assign({}, agenda || {});
    a.eventos = (Array.isArray(a.eventos) ? a.eventos.slice() : []).concat([ev]);
    return a;
  }
  // Cancela um agendamento sem apagar: ele fica guardado (com o log) e pode
  // ser reagendado. Oferece "Desfazer".
  function cancelar(id) {
    const list = load();
    const i = list.findIndex(s => s.id === id);
    if (i < 0 || statusDe(list[i]) !== 'agendado') return false;
    const antes = list[i];
    list[i] = Object.assign({}, antes, { status: 'cancelado', agenda: comEvento(antes.agenda, evento('cancelado')) });
    if (!save(list)) { toast('Não foi possível salvar — o armazenamento do navegador está cheio ou bloqueado.'); return false; }
    const t = TIPOS[tipoDe(antes)];
    toast(`Agendamento cancelado — ${t.a} ${t.nome} continua guardad${t.a} em "cancelados".`, { acao: { rotulo: 'Desfazer', fn: () => substituir(antes) } });
    return true;
  }

  // ---- simulado ou bloco de questões feito numa SESSÃO de estudo ------------
  // O registro de estudo do Histórico lança aqui o que foi feito com questões
  // durante a sessão. Cada atividade é UM registro desta mesma chave, ligado à
  // sessão por `sessaoBlocoId` (o id do bloco em trackermed.plan.v1). A sessão
  // não guarda cópia dos números — quem a mostra lê daqui —, então o que entra
  // pelo Histórico já está em Simulados, na aba Questões, na Home e no
  // Dashboard, e corrigir em qualquer lugar corrige em todos. As HORAS contam
  // só no bloco da sessão; o `tempo` do registro é o de resolução das questões
  // e nenhuma conta de horas o soma.
  const TIPOS_ATIVIDADE = ['simulado', 'questoes'];
  const daSessao = (blocoId, list) => blocoId ? (list || load()).filter(s => s && s.sessaoBlocoId === blocoId) : [];
  const tempoOk = t => /^\d{2}:\d{2}$/.test(String(t || '')) ? String(t) : '';
  const minDeTempo = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
  // Grava as atividades de uma sessão (cria, atualiza e remove as que saíram).
  //   itens: [{ id?, agendadoId?, tipo, questoes, acertos, tempo: 'HH:MM' | '', nome? }]
  //   base:  { data: 'AAAA-MM-DD', materia, planoId?, conteudoId?, conteudoNome? }
  // `agendadoId`: a atividade é um simulado que estava agendado — o MESMO
  // registro vira resultado (como o "Concluir" da agenda), sem criar outro.
  // Devolve { ok, ids, novos, removidos }.
  function gravarDaSessao(blocoId, itens, base) {
    if (!blocoId) return { ok: false, ids: [], novos: 0, removidos: [] };
    base = base || {};
    const list = load();
    const agora = Date.now();
    const foco = focoId();
    const planoPadrao = base.planoId || ((foco && planos().some(p => p.id === foco)) ? foco : null);
    const planoNomePadrao = planoPadrao ? ((planos().find(p => p.id === planoPadrao) || {}).nome || '') : '';
    const ids = [];
    let novos = 0;
    (itens || []).forEach(it => {
      let rec = it && it.id ? list.find(s => s.id === it.id) : null;
      if (!rec && it && it.agendadoId) {
        const ag = list.find(s => s.id === it.agendadoId);
        if (ag && statusDe(ag) !== 'realizado') {
          rec = ag;
          rec.status = 'realizado';
          rec.realizadoEm = agora;
          rec.agenda = comEvento(rec.agenda || { data: dataDe(rec) }, evento('concluido', { data: base.data }));
        }
      }
      if (!rec) { rec = { id: uid(), ts: agora, origem: 'historico' }; list.unshift(rec); novos++; }
      const tipo = (TIPOS[it.tipo] && it.tipo !== 'diagnostico') ? it.tipo : 'simulado';
      const q = Math.max(0, Math.round(Number(it.questoes) || 0));
      const a = Math.min(q, Math.max(0, Math.round(Number(it.acertos) || 0)));
      Object.assign(rec, {
        tipo, questoes: q, acertos: a, tempo: tempoOk(it.tempo), data: base.data,
        materia: String(it.nome || '').trim() || String(base.materia || '').trim() || TIPOS[tipo].label,
        sessaoBlocoId: blocoId
      });
      delete rec.areas;
      if (!rec.planoId && planoPadrao) { rec.planoId = planoPadrao; rec.planoNome = planoNomePadrao; }
      if (base.conteudoId) { rec.conteudoId = base.conteudoId; rec.conteudoNome = base.conteudoNome || ''; }
      ids.push(rec.id);
    });
    const manter = new Set(ids);
    const sai = s => s && s.sessaoBlocoId === blocoId && !manter.has(s.id);
    const removidos = list.filter(sai);
    if (!ids.length && !removidos.length) return { ok: true, ids, novos: 0, removidos };
    const ok = save(list.filter(s => !sai(s)));
    return { ok, ids, novos, removidos };
  }
  // A sessão foi apagada: as atividades dela saem junto (devolve o que saiu).
  function removerDaSessao(blocoId) {
    if (!blocoId) return [];
    const list = load();
    const fora = list.filter(s => s.sessaoBlocoId === blocoId);
    if (fora.length) save(list.filter(s => s.sessaoBlocoId !== blocoId));
    return fora;
  }
  // Linha curta (HTML escapado) de uma atividade, pras listas das páginas:
  // '📝 Simulado ENARE · 48/60 (80%) · ⏱ 2h'.
  function linhaAtividade(s, opts) {
    const t = TIPOS[tipoDe(s)], r = resumo(s);
    const partes = [`${t.icon} ${esc((opts && opts.nome === false) ? t.label : (s.materia && opts && opts.materia && norm(s.materia) !== norm(opts.materia) ? `${t.label} · ${s.materia}` : t.label))}`];
    partes.push(`${r.a}/${r.q}${r.pct != null ? ` (${r.pct}%)` : ''}`);
    const tm = fmtTempo(s.tempo);
    if (tm !== '—') partes.push('⏱ ' + esc(tm));
    return partes.join(' · ');
  }

  // Números seguros de um registro (acertos nunca passa do total).
  function resumo(s) {
    const q = Math.max(0, Math.round(Number(s && s.questoes) || 0));
    const a = Math.min(q, Math.max(0, Math.round(Number(s && s.acertos) || 0)));
    return { q, a, e: q - a, pct: q > 0 ? Math.round(a / q * 100) : null };
  }
  // Mais recentes primeiro: pela data do simulado e, no empate, pelo cadastro.
  function ordenar(list) {
    return list.slice().sort((x, y) =>
      String(dataDe(y)).localeCompare(String(dataDe(x))) || (Number(y.ts) || 0) - (Number(x.ts) || 0));
  }
  function classificar(pct) {
    if (pct <= 74) return { key: 'refazer', label: 'Refazer' };
    if (pct <= 75) return { key: 'bom', label: 'Bom' };
    if (pct <= 84) return { key: 'muito-bom', label: 'Muito bom' };
    if (pct <= 94) return { key: 'excelente', label: 'Excelente' };
    return { key: 'sensacional', label: 'Sensacional' };
  }

  // ---- planos e conteúdos -------------------------------------------------
  // Os conteúdos vêm das disciplinas do plano — das chaves vivas se ele está em
  // foco, senão do snapshot arquivado — mais as matérias listadas no plano.
  const planos = () => { const v = jparse(lsGet(PLANOS_KEY), []); return Array.isArray(v) ? v : []; };
  const focoId = () => lsGet(FOCO_KEY) || null;
  function disciplinasDoPlano(planoId) {
    try {
      if (!planoId || planoId === focoId()) { const v = jparse(lsGet(DISC_KEY), []); return Array.isArray(v) ? v : []; }
      const snap = jparse(lsGet(SNAP_KEY), {})[planoId];
      const v = snap ? jparse(snap.disciplinas, []) : [];
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function conteudosDoPlano(planoId) {
    const grupos = [];
    if (!planoId) return grupos;
    disciplinasDoPlano(planoId).forEach(d => {
      const itens = (d.conteudos || []).filter(c => c && c.nome).map(c => ({ id: c.id || 'c:' + c.nome, nome: c.nome }));
      if (itens.length) grupos.push({ grupo: d.nome || 'Disciplina', itens });
    });
    const p = planos().find(x => x.id === planoId);
    const mats = ((p && p.materias) || []).filter(Boolean).map(m => ({ id: 'mat:' + m, nome: m }));
    if (mats.length) grupos.push({ grupo: 'Matérias do plano', itens: mats });
    return grupos;
  }
  // Nomes de matérias de um plano (disciplinas + matérias avulsas), sem repetir.
  function materiasDoPlano(planoId) {
    const vistos = new Set(), out = [];
    const add = n => { const k = norm(n); if (k && !vistos.has(k)) { vistos.add(k); out.push(String(n).trim()); } };
    disciplinasDoPlano(planoId).forEach(d => add(d && d.nome));
    const p = planos().find(x => x.id === planoId);
    ((p && p.materias) || []).forEach(add);
    return out;
  }
  function nomePlano(s) {
    if (!s || !s.planoId) return '';
    const p = planos().find(x => x.id === s.planoId);
    return p ? p.nome : (s.planoNome || 'Plano removido');
  }
  function iconePlano(s) {
    const p = s && s.planoId ? planos().find(x => x.id === s.planoId) : null;
    return PLANO_ICON[p && p.tipo] || '📘';
  }
  function nomeConteudo(s) {
    if (!s || !s.conteudoId) return '';
    if (s.conteudoId === TODOS) return TODOS_NOME;
    let nome = '';
    conteudosDoPlano(s.planoId).some(g => g.itens.some(c => { if (c.id === s.conteudoId) { nome = c.nome; return true; } return false; }));
    return nome || s.conteudoNome || '';
  }

  // ---- diagnóstico: análise por área e evolução ----------------------------
  function analisar(rec) {
    const brutas = Array.isArray(rec && rec.areas) ? rec.areas : [];
    const areas = brutas.map(ar => {
      const r = resumo(ar || {});
      return { nome: String((ar && ar.nome) || '').trim() || 'Área sem nome', chave: norm(ar && ar.nome), q: r.q, a: r.a, e: r.e, pct: r.pct };
    }).filter(ar => ar.q > 0);
    let q, a;
    if (areas.length) { q = areas.reduce((s, x) => s + x.q, 0); a = areas.reduce((s, x) => s + x.a, 0); }
    else { const r = resumo(rec || {}); q = r.q; a = r.a; }
    const e = q - a;
    const pct = q > 0 ? Math.round(a / q * 100) : null;
    areas.forEach(ar => {
      ar.nivel = nivelDe(ar.pct);
      ar.parteErros = e > 0 ? Math.round(ar.e / e * 100) : 0;
      ar.amostraPequena = ar.q < AMOSTRA_MIN;
    });
    // Da mais frágil para a mais forte; no empate, quem tem mais erros vem antes.
    const ranking = areas.slice().sort((x, y) => x.pct - y.pct || y.e - x.e || x.nome.localeCompare(y.nome, 'pt-BR'));
    return {
      q, a, e, pct, nivel: nivelDe(pct), areas, ranking,
      fracas: ranking.filter(ar => ar.pct < META),
      pior: ranking[0] || null,
      melhor: ranking[ranking.length - 1] || null
    };
  }
  // Diagnósticos realizados, do mais antigo para o mais novo (um diagnóstico só
  // agendado ainda não tem áreas nem resultado).
  function diagnosticos() {
    return realizados().filter(s => tipoDe(s) === 'diagnostico').sort((x, y) =>
      String(dataDe(x)).localeCompare(String(dataDe(y))) || (Number(x.ts) || 0) - (Number(y.ts) || 0));
  }
  // Série do aproveitamento geral e, por área (casada pelo nome), do primeiro
  // ao último diagnóstico em que ela aparece.
  function evolucao() {
    const pontos = diagnosticos().map(d => {
      const an = analisar(d);
      return { id: d.id, nome: d.materia || 'Diagnóstico', data: dataDe(d), pct: an.pct, q: an.q, a: an.a, e: an.e, an };
    }).filter(p => p.pct != null);
    const mapa = new Map();
    pontos.forEach((p, i) => p.an.areas.forEach(ar => {
      if (!mapa.has(ar.chave)) mapa.set(ar.chave, { nome: ar.nome, pontos: [] });
      const g = mapa.get(ar.chave);
      g.nome = ar.nome;
      g.pontos.push({ i, id: p.id, data: p.data, pct: ar.pct, q: ar.q, a: ar.a });
    }));
    const areas = [...mapa.values()].map(g => {
      const primeiro = g.pontos[0], ultimo = g.pontos[g.pontos.length - 1];
      return { nome: g.nome, pontos: g.pontos, primeiro, ultimo, delta: g.pontos.length > 1 ? ultimo.pct - primeiro.pct : null };
    });
    return { pontos, areas };
  }

  // ---- marcações prontas (chips) -------------------------------------------
  function chipTipo(tipo) {
    const t = TIPOS[tipo] || TIPOS.simulado;
    return `<span class="tms-chip ${esc(tipo)}" title="${esc(t.label)}">${t.icon} ${esc(t.curto || t.label)}</span>`;
  }
  // Situação de um registro na agenda: Agendado · Hoje · Atrasado · Cancelado ·
  // Realizado. Atrasado e Hoje são calculados (data planejada × hoje).
  function chipStatus(s) {
    const st = statusDe(s);
    if (st === 'agendado') {
      if (atrasado(s)) return '<span class="tms-st atrasado"><i aria-hidden="true">!</i>Atrasado</span>';
      if (dataPlanejada(s) === hoje()) return '<span class="tms-st hoje"><i aria-hidden="true">📅</i>Hoje</span>';
      return '<span class="tms-st agendado"><i aria-hidden="true">📅</i>Agendado</span>';
    }
    if (st === 'cancelado') return '<span class="tms-st cancelado"><i aria-hidden="true">✕</i>Cancelado</span>';
    return '<span class="tms-st realizado"><i aria-hidden="true">✓</i>Realizado</span>';
  }
  function chipNivel(nivel) {
    const n = NIVEIS[nivel];
    if (!n) return '';
    return `<span class="tms-nivel ${esc(nivel)}"><i aria-hidden="true">${n.glifo}</i>${esc(n.label)}</span>`;
  }

  // ---- estilo (injetado uma vez; usa os tokens de tema do app.css) ---------
  const CSS = `
:root { --tms-crit: #D6293E; --tms-warn: #D9780A; --tms-ok: #7E6577; --tms-good: #0E9F6E; --tms-accent: #C2255C; --tms-on: #fff; }
[data-theme="dark"] { --tms-crit: #FF6B6B; --tms-warn: #F4A72F; --tms-ok: #A88BA0; --tms-good: #1FC28A; --tms-accent: #E85A97; --tms-on: #1F0E1E; }
.tms-chip { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface-soft); color: var(--text-soft); white-space: nowrap; }
.tms-chip.diagnostico { border-color: var(--tms-accent); color: var(--text); }
.tms-nivel { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; color: var(--text); white-space: nowrap; }
.tms-nivel i { flex: none; width: 16px; height: 16px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-style: normal; font-size: 10px; font-weight: 800; line-height: 1; color: var(--tms-on); background: var(--tms-ok); }
.tms-nivel.critico i { background: var(--tms-crit); }
.tms-nivel.reforcar i { background: var(--tms-warn); }
.tms-nivel.consolidar i { background: var(--tms-ok); }
.tms-nivel.forte i { background: var(--tms-good); }
.tms-backdrop { position: fixed; inset: 0; z-index: 320; display: none; align-items: center; justify-content: center; padding: 20px; background: rgba(43,15,38,.55); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }
[data-theme="dark"] .tms-backdrop { background: rgba(0,0,0,.65); }
.tms-backdrop.open { display: flex; }
.tms-box { position: relative; width: 620px; max-width: 100%; max-height: 92vh; overflow-y: auto; padding: 28px 30px 24px; background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 14px; box-shadow: var(--sh-3, 0 20px 60px rgba(0,0,0,.3)); }
@media (prefers-reduced-motion: no-preference) { .tms-backdrop.open .tms-box { animation: tmsIn .26s cubic-bezier(.22,.61,.36,1) both; } @keyframes tmsIn { from { opacity: 0; transform: translateY(12px) scale(.98); } to { opacity: 1; transform: none; } } }
.tms-box h2 { font-family: 'Fraunces', serif; font-size: 26px; font-weight: 500; letter-spacing: -.02em; padding-right: 32px; color: var(--text); }
.tms-box h2 i { color: var(--cobalt); font-style: italic; }
.tms-sub { font-size: 13px; color: var(--text-mute); margin: 6px 0 18px; }
.tms-x { position: absolute; right: 16px; top: 14px; width: 34px; height: 34px; border: 0; background: transparent; color: var(--text-mute); font-size: 24px; line-height: 1; cursor: pointer; border-radius: 8px; }
.tms-x:hover { color: var(--text); background: var(--surface-soft); }
.tms-field { margin-bottom: 14px; min-width: 0; }
.tms-field > label, .tms-lbl { display: block; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; font-weight: 600; color: var(--text-mute); margin-bottom: 6px; }
.tms-box input[type="text"], .tms-box input[type="number"], .tms-box input[type="date"], .tms-box input[type="time"], .tms-box select { width: 100%; min-width: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); color: var(--text); font: inherit; font-size: 14px; transition: border-color .2s, box-shadow .2s; }
.tms-box input:focus, .tms-box select:focus { outline: none; border-color: var(--cobalt); box-shadow: var(--ring, 0 0 0 3px rgba(194,37,92,.3)); }
.tms-box button:focus-visible { outline: 2px solid var(--cobalt); outline-offset: 2px; }
.tms-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.tms-row3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; }
.tms-hint { font-size: 12px; color: var(--text-mute); margin-top: 6px; line-height: 1.45; }
.tms-seg { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
.tms-seg.tms-modo { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.tms-modo button { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 10px 8px; line-height: 1.25; }
.tms-modo button small { font-size: 11px; font-weight: 500; opacity: .85; }
.tms-seg button { padding: 10px 6px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); color: var(--text-soft); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; transition: border-color .15s, background-color .15s, color .15s; }
.tms-seg button:hover:not(:disabled):not(.active) { border-color: var(--cobalt); color: var(--cobalt); }
.tms-seg button.active { background: var(--cobalt); border-color: var(--cobalt); color: #fff; }
.tms-seg button:disabled { opacity: .4; cursor: not-allowed; }
.tms-tempo { display: flex; align-items: center; gap: 6px; }
.tms-tempo input { text-align: center; }
.tms-tempo span { font-size: 12px; color: var(--text-mute); flex: none; }
.tms-areas-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px 14px; flex-wrap: wrap; margin-bottom: 8px; }
.tms-areas-top .tms-lbl { margin: 0; }
.tms-presets { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 11px; color: var(--text-mute); }
.tms-presets button, .tms-add-area { border: 1px solid var(--border); background: var(--surface-soft); color: var(--text-soft); font: inherit; font-size: 11px; font-weight: 600; padding: 5px 10px; border-radius: 999px; cursor: pointer; }
.tms-presets button:hover, .tms-add-area:hover { border-color: var(--cobalt); color: var(--cobalt); }
.tms-areas { display: flex; flex-direction: column; gap: 6px; }
.tms-area, .tms-area-head, .tms-area-total { display: grid; grid-template-columns: minmax(0, 1fr) 76px 76px 76px 52px 28px; gap: 6px; align-items: center; }
.tms-area-head { font-size: 10px; letter-spacing: .1em; text-transform: uppercase; font-weight: 600; color: var(--text-mute); padding: 0 2px; }
.tms-area-head span:not(:first-child) { text-align: center; }
.tms-cell { display: block; min-width: 0; }
.tms-cell > span { display: none; }
.tms-area input[type="number"] { text-align: center; padding-left: 6px; padding-right: 6px; font-variant-numeric: tabular-nums; }
.tms-area .tms-pct, .tms-area-total .tms-pct { text-align: center; font-weight: 700; font-size: 13px; font-variant-numeric: tabular-nums; color: var(--text); }
.tms-area .tms-rm { width: 28px; height: 28px; border: 0; background: transparent; color: var(--text-mute); font-size: 18px; line-height: 1; cursor: pointer; border-radius: 6px; }
.tms-area .tms-rm:hover { color: var(--tms-crit); background: var(--surface-soft); }
.tms-area.invalida input { border-color: var(--tms-crit); }
.tms-area-total { margin-top: 4px; padding: 10px 2px 0; border-top: 1px dashed var(--border); font-size: 13px; font-weight: 600; color: var(--text); }
.tms-area-total span:not(:first-child) { text-align: center; font-variant-numeric: tabular-nums; }
.tms-add-area { margin-top: 10px; }
.tms-preview { margin: 4px 0 0; padding: 13px 16px; background: var(--surface-soft); border-left: 3px solid var(--border); border-radius: 0 8px 8px 0; font-size: 13px; color: var(--text-mute); line-height: 1.5; }
.tms-preview.on { border-left-color: var(--cobalt); }
.tms-preview b { font-family: 'Fraunces', serif; font-size: 20px; font-weight: 500; color: var(--text); letter-spacing: -.01em; }
.tms-preview .tms-nivel, .tms-preview .tms-tag { margin-left: 6px; vertical-align: 2px; }
.tms-tag { display: inline-flex; align-items: center; padding: 4px 10px; font-size: 10px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; border-radius: 3px; }
.tms-tag.refazer { background: var(--rose); color: #fff; }
.tms-tag.bom { background: var(--amber); color: var(--ink); }
.tms-tag.muito-bom { background: var(--cobalt); color: #fff; }
.tms-tag.excelente { background: var(--mint); color: var(--ink); }
.tms-tag.sensacional { background: var(--acid); color: var(--ink); }
.tms-erro { display: none; margin-top: 10px; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--tms-crit); background: var(--surface-soft); color: var(--text); font-size: 13px; }
.tms-erro.on { display: block; }
.tms-erro button { display: inline-block; margin: 8px 0 0; border: 1px solid var(--cobalt); background: transparent; color: var(--cobalt); font: inherit; font-size: 12px; font-weight: 700; padding: 6px 12px; border-radius: 999px; cursor: pointer; }
.tms-erro button:hover { background: var(--cobalt); color: #fff; }
.tms-ag-campos { margin-top: 2px; }
.tms-ag-aviso { margin: 0 0 14px; padding: 12px 14px; border: 1px dashed var(--cobalt); border-radius: 8px; background: var(--surface-soft); font-size: 13px; color: var(--text-soft); line-height: 1.5; }
.tms-ag-aviso b { color: var(--text); font-weight: 600; }
.tms-hist { margin: 0 0 14px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); }
.tms-hist .tms-lbl { margin-bottom: 8px; }
.tms-hist ol { list-style: none; margin: 0; padding: 0 0 0 4px; display: flex; flex-direction: column; gap: 6px; }
.tms-hist li { position: relative; padding-left: 18px; font-size: 12.5px; color: var(--text-soft); line-height: 1.45; }
.tms-hist li::before { content: ""; position: absolute; left: 0; top: 6px; width: 8px; height: 8px; border-radius: 50%; background: var(--cobalt); }
.tms-hist li.cancelado::before { background: var(--text-mute); }
.tms-hist li.concluido::before { background: var(--tms-good); }
.tms-hist li:not(:last-child)::after { content: ""; position: absolute; left: 3.5px; top: 15px; bottom: -8px; width: 1px; background: var(--border); }
.tms-hist li b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
.tms-st { display: inline-flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; padding: 3px 8px; border-radius: 999px; white-space: nowrap; border: 1px dashed var(--cobalt); color: var(--cobalt); background: transparent; }
.tms-st i { font-style: normal; font-size: 10px; line-height: 1; }
.tms-st.hoje { border-style: solid; background: var(--cobalt); color: #fff; }
.tms-st.atrasado { border: 1px solid var(--tms-warn); color: var(--tms-warn); }
.tms-st.atrasado i { display: inline-flex; align-items: center; justify-content: center; width: 13px; height: 13px; border-radius: 50%; background: var(--tms-warn); color: var(--tms-on); font-weight: 800; font-size: 9px; }
.tms-st.cancelado { border: 1px solid var(--border); color: var(--text-mute); }
.tms-st.realizado { border: 1px solid var(--tms-good); color: var(--tms-good); }
[data-theme="dark"] .tms-st.agendado { border-color: var(--acid); color: var(--acid); }
[data-theme="dark"] .tms-st.hoje { background: var(--acid); border-color: var(--acid); color: var(--ink); }
.tms-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--border); }
.tms-cancel { background: transparent; border: 1px solid var(--border); color: var(--text); padding: 10px 18px; font: inherit; font-size: 13px; border-radius: 8px; cursor: pointer; }
.tms-cancel:hover { border-color: var(--text); }
.tms-cancel-ag { margin-right: auto; background: transparent; border: 0; color: var(--tms-crit); padding: 10px 4px; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
.tms-cancel-ag:hover { text-decoration-thickness: 2px; }
.tms-cancel-ag[hidden] { display: none; }
.tms-save { background-image: var(--grad-brand, linear-gradient(120deg, #C2255C, #7C5CFC)); color: #fff; border: 0; padding: 10px 22px; font: inherit; font-size: 13px; font-weight: 600; border-radius: 8px; cursor: pointer; box-shadow: var(--sh-glow, none); transition: transform .2s, box-shadow .2s; }
.tms-save:hover { transform: translateY(-2px); }
@media (max-width: 600px) {
  .tms-backdrop { padding: 10px; align-items: flex-end; }
  .tms-box { padding: 22px 18px 18px; max-height: 94vh; border-radius: 14px 14px 10px 10px; }
  .tms-box h2 { font-size: 22px; }
  .tms-row2 { grid-template-columns: 1fr; gap: 0; }
  .tms-row3 { gap: 8px; }
  .tms-seg { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .tms-seg.tms-modo { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tms-seg button { font-size: 12px; padding: 10px 2px; }
  .tms-modo button small { font-size: 10.5px; }
  .tms-area-head { display: none; }
  .tms-area { grid-template-columns: repeat(3, minmax(0, 1fr)) 52px; gap: 6px; padding: 10px; border: 1px solid var(--border); border-radius: 10px; }
  .tms-area .tms-nome { grid-column: 1 / 4; }
  .tms-area .tms-rm { grid-column: 4; grid-row: 1; justify-self: end; }
  .tms-cell > span { display: block; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; font-weight: 600; color: var(--text-mute); margin-bottom: 3px; text-align: center; }
  .tms-area .tms-pct { align-self: end; padding-bottom: 11px; }
  .tms-area-total { grid-template-columns: minmax(0, 1fr) auto auto auto auto; gap: 10px; }
  .tms-area-total span:last-child { display: none; }
  .tms-actions { position: sticky; bottom: -18px; background: var(--surface); margin: 18px -18px -18px; padding: 12px 18px 16px; }
  .tms-actions { flex-wrap: wrap; }
  .tms-actions button { flex: 1; }
  .tms-actions .tms-cancel-ag { flex: 1 1 100%; order: 3; padding: 4px; }
}
.tms-at { min-width: 0; }
.tms-at-lista { display: flex; flex-direction: column; gap: 10px; }
.tms-at-lista:empty { display: none; }
.tms-at-item { min-width: 0; padding: 12px 12px 10px; border: 1px solid var(--border); border-left: 3px solid var(--cobalt); border-radius: 0 10px 10px 0; background: var(--surface); }
.tms-at-top { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.tms-at-tipos { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; flex: 1; min-width: 0; }
.tms-at-tipos button { padding: 6px 12px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface-soft); color: var(--text-soft); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; transition: border-color .15s, background-color .15s, color .15s; }
.tms-at-tipos button:hover:not(.active) { border-color: var(--cobalt); color: var(--cobalt); }
.tms-at-tipos button.active { background: var(--cobalt); border-color: var(--cobalt); color: #fff; }
.tms-at-tipos button[hidden] { display: none; }
.tms-at-fixo:empty { display: none; }
.tms-at-rm { flex: none; width: 30px; height: 30px; border: 0; background: transparent; color: var(--text-mute); font-size: 20px; line-height: 1; cursor: pointer; border-radius: 6px; }
.tms-at-rm:hover { color: var(--tms-crit); background: var(--surface-soft); }
.tms-at label, .tms-at .tms-at-l { display: block; font-size: 10.5px; letter-spacing: .1em; text-transform: uppercase; font-weight: 600; color: var(--text-mute); margin-bottom: 4px; }
.tms-at input[type="number"], .tms-at input[type="text"], .tms-at select { width: 100%; min-width: 0; padding: 9px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); color: var(--text); font: inherit; font-size: 14px; transition: border-color .2s, box-shadow .2s; }
.tms-at input[type="number"] { text-align: center; font-variant-numeric: tabular-nums; padding-left: 4px; padding-right: 4px; }
.tms-at input:focus, .tms-at select:focus { outline: none; border-color: var(--cobalt); box-shadow: var(--ring, 0 0 0 3px rgba(194,37,92,.3)); }
.tms-at button:focus-visible { outline: 2px solid var(--cobalt); outline-offset: 2px; }
.tms-at-ag { margin-bottom: 10px; }
.tms-at-ag[hidden] { display: none; }
.tms-at-nums { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(0, 1.6fr); gap: 8px; align-items: end; }
.tms-at-nome { margin-top: 8px; }
.tms-at-res { margin-top: 8px; font-size: 12px; color: var(--text-mute); line-height: 1.45; }
.tms-at-res b { color: var(--text); font-weight: 700; }
.tms-at-res .tms-tag { margin: 0 2px; padding: 2px 8px; vertical-align: 1px; }
.tms-at-res .err { color: var(--tms-crit); font-weight: 600; }
.tms-at-add { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.tms-at-lista:empty + .tms-at-add { margin-top: 0; }
.tms-at-add button { border: 1px dashed var(--border); background: transparent; color: var(--cobalt); font: inherit; font-size: 12.5px; font-weight: 600; padding: 8px 14px; border-radius: 999px; cursor: pointer; transition: border-color .15s, background-color .15s; }
.tms-at-add button:hover { border-color: var(--cobalt); background: var(--surface-soft); }
[data-theme="dark"] .tms-at-add button { color: var(--acid); }
[data-theme="dark"] .tms-at-add button:hover { border-color: var(--acid); }
.tms-vinc-sessao { color: var(--text-soft); }
.tms-vinc-sessao a { color: var(--cobalt); font-weight: 600; }
@media (max-width: 600px) {
  .tms-at-nums { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .tms-at-tempo { grid-column: 1 / -1; }
  .tms-at-tempo .tms-tempo { max-width: 220px; }
}
.tms-painel { min-width: 0; }
.tms-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
.tms-p-topo { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; margin-bottom: 12px; }
.tms-p-resumo { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.tms-p-resumo div { display: flex; flex-direction: column; justify-content: center; background: var(--surface-soft); border-radius: 8px; padding: 8px 4px; text-align: center; min-width: 0; }
.tms-p-resumo b { display: block; font-family: 'Fraunces', serif; font-size: 18px; font-weight: 500; color: var(--text); line-height: 1.2; font-variant-numeric: tabular-nums; }
.tms-p-resumo span { font-size: 9.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--text-mute); font-weight: 600; }
.tms-p-diag { display: block; padding: 10px 12px; border: 1px solid var(--border); border-left: 3px solid var(--cobalt); border-radius: 0 8px 8px 0; background: var(--surface-soft); font-size: 12px; color: var(--text-soft); line-height: 1.45; text-decoration: none; overflow-wrap: anywhere; min-width: 0; transition: border-color .2s; }
.tms-p-diag:hover { border-color: var(--cobalt); }
.tms-p-diag .k { display: block; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; font-weight: 700; color: var(--text-mute); margin-bottom: 3px; }
.tms-p-diag b { color: var(--text); font-weight: 600; }
.tms-p-diag .go { display: block; margin-top: 4px; color: var(--cobalt); font-weight: 600; }
.tms-p-lista { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.tms-p-item { display: block; min-width: 0; padding: 12px 12px 10px; background: var(--surface-soft); border-left: 3px solid var(--cobalt); border-radius: 0 8px 8px 0; }
.tms-p-item.refazer { border-left-color: var(--rose); }
.tms-p-item.bom { border-left-color: var(--amber); }
.tms-p-item.muito-bom { border-left-color: var(--cobalt); }
.tms-p-item.excelente { border-left-color: var(--mint); }
.tms-p-item.sensacional { border-left-color: var(--acid); }
.tms-p-item.diagnostico { border-left-color: var(--tms-accent); }
@media (prefers-reduced-motion: no-preference) { .tms-p-item { transition: transform .2s cubic-bezier(.22,.61,.36,1); } .tms-p-item:hover { transform: translateX(3px); } }
.tms-p-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.tms-p-pct { font-family: 'Fraunces', serif; font-size: 18px; font-weight: 500; color: var(--text); font-variant-numeric: tabular-nums; line-height: 1; white-space: nowrap; }
.tms-p-nome { font-family: 'Fraunces', serif; font-size: 14px; font-weight: 500; color: var(--text); line-height: 1.3; overflow-wrap: anywhere; }
.tms-p-sub { color: var(--text-mute); font-size: 11px; margin: 4px 0 8px; line-height: 1.4; overflow-wrap: anywhere; }
.tms-p-sub span { display: block; }
.tms-p-acts { display: flex; gap: 4px; }
.tms-p-acts button { flex: 1; background: var(--surface); border: 1px solid var(--border); padding: 6px 8px; font: inherit; font-size: 10px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--text-soft); cursor: pointer; transition: background-color .15s, border-color .15s, color .15s; }
.tms-p-acts button[data-act="edit"]:hover { background: var(--cobalt); border-color: var(--cobalt); color: #fff; }
.tms-p-acts button[data-act="del"]:hover { background: var(--rose); border-color: var(--rose); color: #fff; }
.tms-p-vazio { font-size: 12px; color: var(--text-mute); font-style: italic; text-align: center; padding: 24px 0; line-height: 1.5; }
.tms-p-vazio b { color: var(--text); font-weight: 600; }
.tms-p-pe { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-top: 12px; }
.tms-p-mais { background: transparent; border: 1px dashed var(--border); border-radius: 999px; padding: 6px 14px; font: inherit; font-size: 12px; font-weight: 600; color: var(--text-soft); cursor: pointer; transition: border-color .15s, color .15s; }
.tms-p-mais:hover { border-color: var(--cobalt); color: var(--cobalt); }
.tms-p-link { font-size: 12px; font-weight: 600; color: var(--cobalt); text-decoration: none; }
.tms-p-link:hover { text-decoration: underline; }
.tms-painel button:focus-visible, .tms-painel a:focus-visible { outline: 2px solid var(--cobalt); outline-offset: 2px; }
.tms-sec-h { display: flex; align-items: baseline; justify-content: space-between; gap: 4px 10px; flex-wrap: wrap; margin: 0 0 8px; }
.tms-sec-t { margin: 0; font-family: inherit; font-size: 11px; letter-spacing: .1em; text-transform: uppercase; font-weight: 700; color: var(--text-soft); }
.tms-sec-n { font-size: 11px; color: var(--text-mute); }
.tms-ag { margin: 0 0 16px; }
.tms-ag-lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.tms-ag-item { display: grid; grid-template-columns: 46px minmax(0, 1fr); gap: 4px 12px; padding: 10px 12px; border: 1px dashed var(--cobalt); border-radius: 10px; background: var(--surface); min-width: 0; }
.tms-ag-item.hoje { border-style: solid; box-shadow: inset 3px 0 0 var(--cobalt); }
.tms-ag-item.atrasado { border: 1px solid var(--tms-warn); box-shadow: inset 3px 0 0 var(--tms-warn); }
.tms-ag-item.cancelado { border: 1px solid var(--border); background: var(--surface-soft); }
.tms-ag-item.cancelado .tms-p-nome { text-decoration: line-through; color: var(--text-soft); }
.tms-ag-dt { grid-row: 1 / 3; align-self: start; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 6px 2px; border-radius: 8px; background: var(--surface-soft); text-align: center; line-height: 1.1; }
.tms-ag-item.cancelado .tms-ag-dt { background: var(--surface); }
.tms-ag-dt small { font-size: 9.5px; letter-spacing: .08em; text-transform: uppercase; font-weight: 700; color: var(--text-mute); }
.tms-ag-dt b { font-family: 'Fraunces', serif; font-size: 20px; font-weight: 500; color: var(--text); font-variant-numeric: tabular-nums; }
.tms-ag-info { min-width: 0; }
.tms-ag-top { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 5px; }
.tms-ag-item .tms-p-sub { margin: 3px 0 0; }
.tms-ag-item .tms-p-acts { grid-column: 1 / -1; margin-top: 6px; }
.tms-ag-item .tms-p-acts button { white-space: nowrap; padding-left: 4px; padding-right: 4px; }
.tms-p-acts button[data-act="concluir"] { background: var(--cobalt); border-color: var(--cobalt); color: #fff; }
.tms-p-acts button[data-act="concluir"]:hover { filter: brightness(1.1); }
.tms-p-acts button[data-act="cancelar"]:hover { border-color: var(--text); color: var(--text); }
.tms-p-acts button[data-act="reabrir"]:hover { background: var(--cobalt); border-color: var(--cobalt); color: #fff; }
.tms-ag-vazio { font-size: 12px; color: var(--text-mute); padding: 10px 12px; border: 1px dashed var(--border); border-radius: 10px; line-height: 1.45; }
.tms-ag-vazio b { color: var(--text); font-weight: 600; }
.tms-ag-pe { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 8px; }
.tms-ag-canc { margin-top: 8px; }
.tms-p-item .tms-p-plan { color: var(--cobalt); }
[data-theme="dark"] .tms-ag-item:not(.atrasado):not(.cancelado) { border-color: var(--acid); }
[data-theme="dark"] .tms-ag-item.hoje { box-shadow: inset 3px 0 0 var(--acid); }
[data-theme="dark"] .tms-p-acts button[data-act="concluir"] { background: var(--acid); border-color: var(--acid); color: var(--ink); }
[data-theme="dark"] .tms-p-item .tms-p-plan { color: var(--acid); }
[data-theme="dark"] .tms-p-diag .go, [data-theme="dark"] .tms-p-link, [data-theme="dark"] .tms-p-mais:hover { color: var(--acid); }
[data-theme="dark"] .tms-p-mais:hover, [data-theme="dark"] .tms-painel button:focus-visible, [data-theme="dark"] .tms-painel a:focus-visible { border-color: var(--acid); outline-color: var(--acid); }
@media (pointer: coarse) { .tms-p-acts button, .tms-p-mais { min-height: 36px; } }
.tms-painel--largo .tms-p-resumo b { font-size: 24px; }
.tms-painel--largo .tms-p-resumo div { padding: 12px 6px; }
.tms-painel--largo .tms-p-diag { font-size: 13px; padding: 12px 16px; }
.tms-painel--largo { container-type: inline-size; container-name: tmspainel; }
@container tmspainel (min-width: 680px) {
  .tms-painel--largo .tms-p-topo { grid-template-columns: minmax(240px, 1fr) minmax(0, 2fr); align-items: stretch; margin-bottom: 14px; }
  .tms-painel--largo .tms-p-item { display: grid; grid-template-columns: 124px minmax(0, 1fr) auto auto; grid-template-areas: "tipo nome pct acts" "tipo sub pct acts"; align-items: center; column-gap: 16px; padding: 12px 16px; }
  .tms-painel--largo .tms-p-top { display: contents; }
  .tms-painel--largo .tms-p-top .tms-chip { grid-area: tipo; justify-self: start; }
  .tms-painel--largo .tms-p-pct { grid-area: pct; font-size: 22px; min-width: 58px; text-align: right; }
  .tms-painel--largo .tms-p-nome { grid-area: nome; align-self: end; font-size: 15px; }
  .tms-painel--largo .tms-p-sub { grid-area: sub; align-self: start; margin: 3px 0 0; font-size: 12px; }
  .tms-painel--largo .tms-p-sub span { display: inline; }
  .tms-painel--largo .tms-p-sub span + span::before { content: " · "; }
  .tms-painel--largo .tms-p-acts { grid-area: acts; }
  .tms-painel--largo .tms-p-acts button { flex: none; padding: 7px 12px; border-radius: 6px; }
  .tms-painel--largo .tms-ag-item { grid-template-columns: 54px minmax(0, 1fr) auto; align-items: center; column-gap: 16px; padding: 10px 16px 10px 12px; }
  .tms-painel--largo .tms-ag-dt { grid-row: auto; align-self: stretch; }
  .tms-painel--largo .tms-ag-item .tms-p-acts { grid-column: auto; margin-top: 0; }
  .tms-painel--largo .tms-ag-item .tms-p-sub span { display: inline; }
  .tms-painel--largo .tms-ag-item .tms-p-sub span + span::before { content: " · "; }
}`;
  function ensureStyle() {
    if (document.getElementById('tmsStyle')) return;
    const st = document.createElement('style');
    st.id = 'tmsStyle';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  // ---- modal de registro ----------------------------------------------------
  // modo: 'registrar' (resultado de algo já feito) ou 'agendar' (planejar uma
  // data). Concluir um agendamento = abrir o registro dele em 'registrar'.
  const st = { id: null, rec: null, tipo: 'simulado', modo: 'registrar', podeTrocarModo: true, foco: null, opts: {} };
  let modal = null;
  const $ = id => document.getElementById(id);

  const ROTULOS = {
    simulado: {
      nome: 'Matéria ou nome do simulado *', ph: 'ex: Clínica Médica, Simulado geral, ENARE 2024…',
      dica: 'Simulado feito como treino — de um conteúdo, de uma matéria ou de várias.'
    },
    prova: {
      nome: 'Matéria ou nome da prova *', ph: 'ex: P1 de Cardiologia, Prova antiga de Pediatria…',
      dica: 'Prova da faculdade, de residência ou antiga, resolvida como treino.'
    },
    teste: {
      nome: 'Matéria ou nome do teste *', ph: 'ex: Teste de ECG, Quiz de Farmacologia, Bateria de 20 questões…',
      dica: 'Teste rápido, quiz ou bateria curta de questões, feito como treino.'
    },
    questoes: {
      nome: 'Matéria ou nome do bloco *', ph: 'ex: Cardiologia, Banco de questões de Pediatria…',
      dica: 'Bloco de questões resolvido como treino (banco de questões, lista, app). Aparece na aba Questões da página Simulados.'
    },
    diagnostico: {
      nome: 'Nome do diagnóstico *', ph: 'ex: Diagnóstico inicial, Diagnóstico do 8º semestre…',
      dica: 'Mede o seu nível de partida. Informe, por área, o total de questões e os acertos — erros e aproveitamento saem sozinhos.'
    }
  };

  function ensureModal() {
    ensureStyle();
    if (modal) return;
    modal = document.createElement('div');
    modal.className = 'tms-backdrop';
    modal.id = 'tmsModal';
    modal.innerHTML = `
<div class="tms-box" role="dialog" aria-modal="true" aria-labelledby="tmsTitulo">
  <button type="button" class="tms-x" data-tms="fechar" aria-label="Fechar">×</button>
  <h2 id="tmsTitulo"></h2>
  <p class="tms-sub" id="tmsSub"></p>
  <form id="tmsForm" novalidate>
    <div class="tms-field" id="tmsModoWrap">
      <span class="tms-lbl" id="tmsModoLbl">Situação</span>
      <div class="tms-seg tms-modo" id="tmsModo" role="radiogroup" aria-labelledby="tmsModoLbl">
        <button type="button" role="radio" data-modo="registrar">✓ Já fiz<small id="tmsModoRegSub">registrar o resultado</small></button>
        <button type="button" role="radio" data-modo="agendar">📅 Vou fazer<small id="tmsModoAgSub">agendar para uma data</small></button>
      </div>
    </div>
    <div class="tms-hist" id="tmsHist" hidden></div>
    <div class="tms-field">
      <span class="tms-lbl" id="tmsTipoLbl">Tipo</span>
      <div class="tms-seg" id="tmsSeg" role="radiogroup" aria-labelledby="tmsTipoLbl">
        <button type="button" role="radio" data-tipo="simulado">${TIPOS.simulado.icon} Simulado</button>
        <button type="button" role="radio" data-tipo="prova">${TIPOS.prova.icon} Prova</button>
        <button type="button" role="radio" data-tipo="teste">${TIPOS.teste.icon} Teste</button>
        <button type="button" role="radio" data-tipo="questoes">${TIPOS.questoes.icon} Questões</button>
        <button type="button" role="radio" data-tipo="diagnostico">${TIPOS.diagnostico.icon} Diagnóstico</button>
      </div>
      <div class="tms-hint" id="tmsTipoDica"></div>
      <div class="tms-hint tms-vinc-sessao" id="tmsVincSessao" hidden></div>
    </div>
    <div class="tms-field">
      <label for="tmsNome" id="tmsNomeLbl"></label>
      <input type="text" id="tmsNome" maxlength="120" list="tmsNomes" autocomplete="off">
      <datalist id="tmsNomes"></datalist>
    </div>
    <div class="tms-row2" id="tmsVinculo">
      <div class="tms-field">
        <label for="tmsPlano">Plano de estudos</label>
        <select id="tmsPlano"></select>
      </div>
      <div class="tms-field" id="tmsContWrap">
        <label for="tmsCont">Conteúdos abordados</label>
        <select id="tmsCont"></select>
      </div>
    </div>
    <div class="tms-ag-campos" id="tmsAgCampos" hidden>
      <div class="tms-row2">
        <div class="tms-field"><label for="tmsAgData">Data planejada *</label><input type="date" id="tmsAgData"></div>
        <div class="tms-field"><label for="tmsAgHora">Horário (opcional)</label><input type="time" id="tmsAgHora" step="300"></div>
      </div>
      <div class="tms-row2">
        <div class="tms-field"><label for="tmsAgQ">Questões previstas (opcional)</label><input type="number" id="tmsAgQ" min="1" step="1" inputmode="numeric" placeholder="ex: 100"></div>
        <div class="tms-field">
          <span class="tms-lbl" id="tmsAgTempoLbl">Duração prevista (opcional)</span>
          <div class="tms-tempo" role="group" aria-labelledby="tmsAgTempoLbl">
            <input type="number" id="tmsAgH" min="0" max="23" step="1" inputmode="numeric" placeholder="0" aria-label="Horas previstas"><span>h</span>
            <input type="number" id="tmsAgM" min="0" max="59" step="1" inputmode="numeric" placeholder="00" aria-label="Minutos previstos"><span>min</span>
          </div>
        </div>
      </div>
    </div>
    <div id="tmsResultado">
    <div id="tmsSimples">
      <div class="tms-row3">
        <div class="tms-field"><label for="tmsQ">Questões *</label><input type="number" id="tmsQ" min="1" step="1" inputmode="numeric" placeholder="ex: 60"></div>
        <div class="tms-field"><label for="tmsA">Acertos *</label><input type="number" id="tmsA" min="0" step="1" inputmode="numeric" placeholder="ex: 48"></div>
        <div class="tms-field"><label for="tmsE">Erros</label><input type="number" id="tmsE" min="0" step="1" inputmode="numeric" placeholder="automático"></div>
      </div>
    </div>
    <div id="tmsDiag" hidden>
      <div class="tms-areas-top">
        <span class="tms-lbl">Áreas do conhecimento</span>
        <span class="tms-presets" id="tmsPresets"></span>
      </div>
      <div class="tms-area-head" aria-hidden="true"><span>Área</span><span>Questões</span><span>Acertos</span><span>Erros</span><span>%</span><span></span></div>
      <div class="tms-areas" id="tmsAreas"></div>
      <div class="tms-area-total" id="tmsAreaTotal"></div>
      <button type="button" class="tms-add-area" data-tms="add-area">+ Adicionar área</button>
      <datalist id="tmsAreasSug"></datalist>
    </div>
    <div class="tms-row2" style="margin-top:14px">
      <div class="tms-field">
        <span class="tms-lbl" id="tmsTempoLbl">Tempo gasto (opcional)</span>
        <div class="tms-tempo" role="group" aria-labelledby="tmsTempoLbl">
          <input type="number" id="tmsH" min="0" max="23" step="1" inputmode="numeric" placeholder="0" aria-label="Horas"><span>h</span>
          <input type="number" id="tmsM" min="0" max="59" step="1" inputmode="numeric" placeholder="00" aria-label="Minutos"><span>min</span>
        </div>
      </div>
      <div class="tms-field"><label for="tmsData" id="tmsDataLbl">Data</label><input type="date" id="tmsData"></div>
    </div>
    </div>
    <div class="tms-preview" id="tmsPreview" aria-live="polite"></div>
    <div class="tms-erro" id="tmsErro" role="alert"></div>
    <div class="tms-actions">
      <button type="button" class="tms-cancel-ag" data-tms="cancelar-ag" id="tmsCancelarAg" hidden title="Tira da agenda sem apagar — dá pra reagendar depois">Cancelar agendamento</button>
      <button type="button" class="tms-cancel" data-tms="fechar" id="tmsFechar">Cancelar</button>
      <button type="submit" class="tms-save" id="tmsSalvar">Salvar</button>
    </div>
  </form>
</div>`;
    document.body.appendChild(modal);

    modal.addEventListener('mousedown', e => { modal._alvoDown = e.target; });
    modal.addEventListener('click', e => {
      // Fecha só se o clique começou e terminou no fundo (arrastar texto não fecha).
      if (e.target === modal && modal._alvoDown === modal) { fechar(); return; }
      const b = e.target.closest('[data-tms], [data-tipo], [data-preset], [data-modo]');
      if (!b || !modal.contains(b)) return;
      if (b.dataset.modo) setModo(b.dataset.modo);
      else if (b.dataset.tipo) { if (!b.disabled) setTipo(b.dataset.tipo); }
      else if (b.dataset.tms === 'cancelar-ag') {
        // Cancela pela própria janela (o aviso traz o "Desfazer"). Cancela antes
        // de fechar: as telas se redesenham primeiro e o foco volta para um
        // botão que ainda existe.
        const id = st.id;
        if (id) cancelar(id);
        fechar();
      }
      else if (b.dataset.tms === 'ir-agendar') {
        // "Essa data ainda não chegou": leva a data digitada para o agendamento.
        const d = $('tmsData').value;
        if (isoValido(d) && d >= hoje()) $('tmsAgData').value = d;
        setModo('agendar');
        $('tmsAgData').focus();
      }
      else if (b.dataset.preset) aplicarPreset(b.dataset.preset);
      else if (b.dataset.tms === 'fechar') fechar();
      else if (b.dataset.tms === 'add-area') { addArea({}, true); atualizar(); }
      else if (b.dataset.tms === 'rm-area') {
        const row = b.closest('.tms-area');
        if (row) row.remove();
        if (!$('tmsAreas').children.length) addArea({});
        atualizar();
      }
    });
    // No documento (e não só no modal): Esc e Tab funcionam mesmo se o foco
    // ainda estiver no botão que abriu a janela.
    document.addEventListener('keydown', e => {
      if (!modal.classList.contains('open')) return;
      // Ctrl/⌘+K abriria a busca rápida por cima desta janela — e o Esc seguinte
      // fecharia as duas, perdendo o que foi digitado. Aqui o atalho não age.
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(); return; }
      if (e.key !== 'Tab') return;
      // Mantém o foco dentro do modal.
      const itens = [...modal.querySelectorAll('button, input, select, a[href]')].filter(el => !el.disabled && el.offsetParent !== null);
      if (!itens.length) return;
      const pri = itens[0], ult = itens[itens.length - 1], at = document.activeElement;
      if (!modal.contains(at)) { e.preventDefault(); (e.shiftKey ? ult : pri).focus(); }
      else if (e.shiftKey && at === pri) { e.preventDefault(); ult.focus(); }
      else if (!e.shiftKey && at === ult) { e.preventDefault(); pri.focus(); }
    }, true);
    $('tmsForm').addEventListener('submit', e => { e.preventDefault(); salvar(); });
    $('tmsPlano').addEventListener('change', () => { popularConteudos($('tmsPlano').value); popularSugestoes(); montarPresets(); });
    ['tmsQ', 'tmsA', 'tmsE'].forEach(id => $(id).addEventListener('input', () => {
      sincronizar($('tmsQ'), $('tmsA'), $('tmsE'), id === 'tmsE' ? 'e' : id === 'tmsQ' ? 'q' : 'a');
      atualizar();
    }));
    ['tmsData', 'tmsAgData', 'tmsAgHora', 'tmsAgQ', 'tmsAgH', 'tmsAgM'].forEach(id => {
      $(id).addEventListener('input', atualizar);
      $(id).addEventListener('change', atualizar);
    });
    $('tmsAreas').addEventListener('input', e => {
      const row = e.target.closest('.tms-area');
      if (!row) return;
      const origem = e.target.classList.contains('tms-q') ? 'q' : e.target.classList.contains('tms-a') ? 'a' : e.target.classList.contains('tms-e') ? 'e' : '';
      if (origem) sincronizar(row.querySelector('.tms-q'), row.querySelector('.tms-a'), row.querySelector('.tms-e'), origem);
      atualizar();
    });
  }

  // Inteiro >= 0 de um campo; NaN se vazio ou inválido.
  function intDe(el) {
    const v = String((el && el.value) || '').trim();
    if (v === '') return NaN;
    const n = Number(v.replace(',', '.'));
    return (Number.isFinite(n) && n >= 0 && Math.floor(n) === n) ? n : NaN;
  }
  const invalido = el => String((el && el.value) || '').trim() !== '' && isNaN(intDe(el));

  // Total, acertos e erros andam juntos: erros = total − acertos. Se a aluna
  // preferir digitar os erros, os acertos é que são calculados.
  function sincronizar(qEl, aEl, eEl, origem) {
    const q = intDe(qEl), a = intDe(aEl), e = intDe(eEl);
    if (origem === 'e') {
      if (!isNaN(q) && !isNaN(e)) aEl.value = e <= q ? q - e : '';
      return;
    }
    if (!isNaN(q) && !isNaN(a)) { eEl.value = a <= q ? q - a : ''; return; }
    if (origem === 'q' && !isNaN(q) && isNaN(a) && !isNaN(e) && e <= q) { aEl.value = q - e; return; }
    if (isNaN(a)) eEl.value = '';
  }

  function popularPlano(selId, selNome) {
    const sel = $('tmsPlano');
    const lista = planos();
    let html = '<option value="">— sem plano —</option>' + lista.map(p =>
      `<option value="${esc(p.id)}" data-nome="${esc(p.nome)}">${PLANO_ICON[p.tipo] || '📘'} ${esc(p.nome)}</option>`).join('');
    if (selId && !lista.some(p => p.id === selId)) {
      html += `<option value="${esc(selId)}" data-nome="${esc(selNome || '')}">⚠️ ${esc(selNome || 'Plano removido')}</option>`;
    }
    sel.innerHTML = html;
    sel.value = selId || '';
  }
  // "Todos os conteúdos" está sempre disponível, com ou sem plano escolhido —
  // é a opção para simulados e provas que cobrem várias disciplinas.
  function popularConteudos(planoId, selId, selNome) {
    const sel = $('tmsCont');
    const atual = selId !== undefined ? selId : sel.value;
    const grupos = conteudosDoPlano(planoId);
    let html = '<option value="">— sem conteúdo específico —</option>' +
      `<option value="${TODOS}">📚 ${TODOS_NOME}</option>`;
    grupos.forEach(g => {
      html += `<optgroup label="${esc(g.grupo)}">` + g.itens.map(c =>
        `<option value="${esc(c.id)}" data-nome="${esc(c.nome)}">${esc(c.nome)}</option>`).join('') + '</optgroup>';
    });
    if (!planoId) html += '<option value="" disabled>escolha um plano para listar conteúdos específicos</option>';
    else if (!grupos.length) html += '<option value="" disabled>nenhum conteúdo cadastrado neste plano</option>';
    const conhecido = !atual || atual === TODOS || grupos.some(g => g.itens.some(c => c.id === atual));
    if (!conhecido && selNome !== undefined) {
      html += `<optgroup label="Removido do plano"><option value="${esc(atual)}" data-nome="${esc(selNome || '')}">⚠️ ${esc(selNome || 'Conteúdo removido')}</option></optgroup>`;
    }
    sel.innerHTML = html;
    sel.value = (conhecido || selNome !== undefined) ? (atual || '') : '';
    if (sel.selectedIndex < 0) sel.value = '';
  }
  // Sugestões de digitação: matérias do plano escolhido (ou do plano em foco).
  function popularSugestoes() {
    const planoId = $('tmsPlano').value || focoId();
    const mats = materiasDoPlano(planoId);
    $('tmsNomes').innerHTML = (st.tipo === 'diagnostico' ? [] : mats).map(n => `<option value="${esc(n)}"></option>`).join('');
    const vistos = new Set(), areas = [];
    AREAS_PADRAO.concat(AREAS_EXTRAS, mats).forEach(n => { const k = norm(n); if (k && !vistos.has(k)) { vistos.add(k); areas.push(n); } });
    $('tmsAreasSug').innerHTML = areas.map(n => `<option value="${esc(n)}"></option>`).join('');
  }

  // ---- áreas do diagnóstico ------------------------------------------------
  function addArea(ar, focar) {
    const row = document.createElement('div');
    row.className = 'tms-area';
    const q = ar && ar.questoes != null && ar.questoes !== '' ? Number(ar.questoes) : NaN;
    const a = ar && ar.acertos != null && ar.acertos !== '' ? Number(ar.acertos) : NaN;
    row.innerHTML = `
      <input type="text" class="tms-nome" maxlength="80" list="tmsAreasSug" placeholder="Nome da área" aria-label="Nome da área" autocomplete="off">
      <label class="tms-cell"><span>Questões</span><input type="number" class="tms-q" min="0" step="1" inputmode="numeric" placeholder="0" aria-label="Total de questões"></label>
      <label class="tms-cell"><span>Acertos</span><input type="number" class="tms-a" min="0" step="1" inputmode="numeric" placeholder="0" aria-label="Acertos"></label>
      <label class="tms-cell"><span>Erros</span><input type="number" class="tms-e" min="0" step="1" inputmode="numeric" placeholder="auto" aria-label="Erros"></label>
      <output class="tms-pct" aria-label="Aproveitamento">—</output>
      <button type="button" class="tms-rm" data-tms="rm-area" aria-label="Remover área" title="Remover área">×</button>`;
    row.querySelector('.tms-nome').value = (ar && ar.nome) || '';
    if (!isNaN(q)) row.querySelector('.tms-q').value = q;
    if (!isNaN(a)) row.querySelector('.tms-a').value = a;
    if (!isNaN(q) && !isNaN(a) && a <= q) row.querySelector('.tms-e').value = q - a;
    $('tmsAreas').appendChild(row);
    if (focar) row.querySelector('.tms-nome').focus();
    return row;
  }
  function linhasDeArea() {
    return [...$('tmsAreas').querySelectorAll('.tms-area')].map(row => ({
      row,
      nomeEl: row.querySelector('.tms-nome'), qEl: row.querySelector('.tms-q'),
      aEl: row.querySelector('.tms-a'), eEl: row.querySelector('.tms-e'), pctEl: row.querySelector('.tms-pct')
    }));
  }
  function montarAreas(lista) {
    $('tmsAreas').innerHTML = '';
    (lista && lista.length ? lista : AREAS_PADRAO.map(nome => ({ nome }))).forEach(ar => addArea(ar));
  }
  function montarPresets() {
    const planoId = $('tmsPlano').value || focoId();
    const temPlano = materiasDoPlano(planoId).length > 0;
    const temUltimo = diagnosticos().some(d => d.id !== st.id && Array.isArray(d.areas) && d.areas.length);
    $('tmsPresets').innerHTML = 'Preencher com: <button type="button" data-preset="grandes">Grandes áreas</button>' +
      (temPlano ? '<button type="button" data-preset="plano">Disciplinas do plano</button>' : '') +
      (temUltimo ? '<button type="button" data-preset="ultimo">Último diagnóstico</button>' : '');
  }
  // Troca a lista de áreas sem perder o que já foi digitado: números de áreas
  // que continuam na lista são mantidos, e linhas preenchidas que ficariam de
  // fora vão para o fim.
  function aplicarPreset(qual) {
    let nomes = AREAS_PADRAO;
    if (qual === 'plano') nomes = materiasDoPlano($('tmsPlano').value || focoId());
    else if (qual === 'ultimo') {
      const ds = diagnosticos().filter(d => d.id !== st.id && Array.isArray(d.areas) && d.areas.length);
      nomes = ds.length ? ds[ds.length - 1].areas.map(ar => ar.nome) : AREAS_PADRAO;
    }
    const atuais = linhasDeArea().map(l => ({ nome: l.nomeEl.value.trim(), questoes: l.qEl.value, acertos: l.aEl.value }));
    const porNome = new Map();
    atuais.forEach(ar => { if (ar.nome) porNome.set(norm(ar.nome), ar); });
    const usados = new Set();
    const nova = nomes.filter(Boolean).map(nome => {
      const k = norm(nome), antigo = porNome.get(k);
      usados.add(k);
      return antigo ? { nome, questoes: antigo.questoes, acertos: antigo.acertos } : { nome };
    });
    atuais.forEach(ar => {
      const temNumero = String(ar.questoes).trim() !== '' || String(ar.acertos).trim() !== '';
      if (temNumero && !usados.has(norm(ar.nome))) nova.push(ar);
    });
    montarAreas(nova);
    atualizar();
  }
  // Lê a tabela de áreas. Devolve { areas, q, a } ou { erro, el }.
  function lerAreas() {
    const areas = [], vistos = new Set();
    for (const l of linhasDeArea()) {
      l.row.classList.remove('invalida');
      const nome = l.nomeEl.value.trim();
      const vazia = !l.qEl.value.trim() && !l.aEl.value.trim() && !l.eEl.value.trim();
      if (vazia) continue;                       // área listada mas sem dados: ignora
      const falha = (msg, el) => { l.row.classList.add('invalida'); return { erro: msg, el }; };
      if (invalido(l.qEl) || invalido(l.aEl) || invalido(l.eEl)) return falha(`${nome || 'Área'}: use números inteiros (0 ou mais).`, l.qEl);
      const q = intDe(l.qEl), a = intDe(l.aEl);
      if (!nome) return falha('Dê um nome para a área que tem questões preenchidas.', l.nomeEl);
      if (isNaN(q) || q < 1) return falha(`${nome}: informe o total de questões.`, l.qEl);
      if (isNaN(a)) return falha(`${nome}: informe os acertos (ou os erros).`, l.aEl);
      if (a > q) return falha(`${nome}: acertos não pode ser maior que o total de questões.`, l.aEl);
      if (vistos.has(norm(nome))) return falha(`A área "${nome}" aparece duas vezes — junte as duas linhas.`, l.nomeEl);
      vistos.add(norm(nome));
      areas.push({ nome, questoes: q, acertos: a });
    }
    if (!areas.length) return { erro: 'Preencha o total de questões e os acertos de pelo menos uma área.', el: (linhasDeArea()[0] || {}).qEl };
    return { areas, q: areas.reduce((s, x) => s + x.questoes, 0), a: areas.reduce((s, x) => s + x.acertos, 0) };
  }

  // ---- prévia ao vivo --------------------------------------------------------
  function atualizar() {
    mostrarErro('');
    if (st.modo === 'agendar') { previewAgenda(); return; }
    previewResultado();
    // Resultado com data no futuro não existe: aponta o caminho do agendamento.
    const d = $('tmsData').value;
    if (dataFuturaBloqueada(d)) {
      const box = $('tmsPreview');
      box.className = 'tms-preview';
      box.innerHTML = `<strong style="color:var(--text)">📅 ${esc(fmtDataSemana(d))} ainda não chegou.</strong> Resultado só se registra depois de feito — para planejar, ` +
        (st.podeTrocarModo ? 'escolha <strong style="color:var(--text)">Vou fazer · agendar</strong> lá em cima.' : 'use <strong style="color:var(--text)">📅 Agendar</strong>.');
    }
  }
  // Registrar resultado numa data futura: só é aceito se a data já era essa
  // (registro antigo que tinha data adiantada — não trava a edição dele).
  function dataFuturaBloqueada(d) {
    if (!isoValido(d) || d <= hoje()) return false;
    return !(st.rec && realizado(st.rec) && st.rec.data === d);
  }
  // Agendar para uma data que já passou: só se for a data que ele já tinha
  // (editar outro detalhe de um agendamento atrasado não obriga a mudar a data).
  function dataPassadaBloqueada(d) {
    if (!isoValido(d) || d >= hoje()) return false;
    return !(st.rec && statusDe(st.rec) === 'agendado' && dataPlanejada(st.rec) === d);
  }
  function tempoDeCampos(hEl, mEl) {
    if (invalido(hEl) || invalido(mEl) || intDe(hEl) > 23 || intDe(mEl) > 59) return null;
    const h = intDe(hEl) || 0, m = intDe(mEl) || 0;
    return (h || m) ? pad2(h) + ':' + pad2(m) : '';
  }
  function previewAgenda() {
    const box = $('tmsPreview');
    const d = $('tmsAgData').value;
    if (!isoValido(d)) { box.className = 'tms-preview'; box.textContent = 'Escolha a data em que pretende fazer — hoje ou uma data futura.'; return; }
    if (d < hoje()) {
      box.className = 'tms-preview';
      box.innerHTML = dataPassadaBloqueada(d)
        ? '<span style="color:var(--tms-crit)">Essa data já passou.</span> Para agendar, escolha hoje ou uma data futura — se você já fez, marque <strong style="color:var(--text)">Já fiz</strong> e registre o resultado.'
        : `<strong style="color:var(--tms-warn)">Atrasado desde ${esc(fmtDataSemana(d))}.</strong> Escolha uma nova data — ou, se já fez, marque <strong style="color:var(--text)">Já fiz</strong> e registre o resultado.`;
      return;
    }
    const hora = horaValida($('tmsAgHora').value);
    const q = intDe($('tmsAgQ'));
    const tempo = tempoDeCampos($('tmsAgH'), $('tmsAgM'));
    const prev = [];
    if (q > 0) prev.push(`${q} ${plural(q, 'questão prevista', 'questões previstas')}`);
    if (tempo) prev.push(`duração prevista de ${fmtTempo(tempo)}`);
    box.className = 'tms-preview on';
    box.innerHTML = `📅 <b>${esc(fmtDataSemana(d))}</b> · ${esc(fmtRelativo(d))}${hora ? ' · às ' + esc(hora) : ''}<br>` +
      (prev.length ? esc(prev.join(' · ')) + '. ' : '') +
      'Fica na agenda e só entra nas estatísticas quando você registrar o resultado.';
  }
  function previewResultado() {
    const box = $('tmsPreview');
    if (st.tipo === 'diagnostico') {
      let q = 0, a = 0, n = 0, erroLinha = false;
      const feitas = [];
      linhasDeArea().forEach(l => {
        const lq = intDe(l.qEl), la = intDe(l.aEl);
        const ok = !isNaN(lq) && lq > 0 && !isNaN(la) && la <= lq;
        if (!isNaN(lq) && !isNaN(la) && la > lq) erroLinha = true;
        l.pctEl.textContent = ok ? Math.round(la / lq * 100) + '%' : '—';
        if (ok) { q += lq; a += la; n++; feitas.push({ nome: l.nomeEl.value.trim() || 'Área sem nome', pct: Math.round(la / lq * 100), e: lq - la }); }
      });
      const pct = q > 0 ? Math.round(a / q * 100) : null;
      $('tmsAreaTotal').innerHTML = `<span>Geral</span><span>${q || '—'}</span><span>${q ? a : '—'}</span><span>${q ? q - a : '—'}</span><span class="tms-pct">${pct != null ? pct + '%' : '—'}</span><span></span>`;
      if (erroLinha) { box.className = 'tms-preview'; box.innerHTML = '<span style="color:var(--tms-crit)">Em alguma área os acertos passam do total de questões.</span>'; return; }
      if (pct == null) { box.className = 'tms-preview'; box.textContent = 'Preencha questões e acertos de cada área — erros e aproveitamento são calculados na hora.'; return; }
      feitas.sort((x, y) => x.pct - y.pct || y.e - x.e);
      const pior = feitas[0];
      box.className = 'tms-preview on';
      box.innerHTML = `Aproveitamento geral <b>${pct}%</b>${chipNivel(nivelDe(pct))}<br>${a} ${plural(a, 'acerto', 'acertos')} e ${q - a} ${plural(q - a, 'erro', 'erros')} em ${q} questões de ${n} ${plural(n, 'área', 'áreas')}` +
        (n > 1 ? ` · menor aproveitamento: <span style="color:var(--text);font-weight:600">${esc(pior.nome)} (${pior.pct}%)</span>` : '');
      return;
    }
    const q = intDe($('tmsQ')), a = intDe($('tmsA'));
    if (!q || isNaN(a)) { box.className = 'tms-preview'; box.textContent = 'Preencha questões e acertos (ou erros) para ver o resultado.'; return; }
    if (a > q) { box.className = 'tms-preview'; box.innerHTML = '<span style="color:var(--tms-crit)">Acertos não pode ser maior que o total de questões.</span>'; return; }
    const pct = Math.round(a / q * 100), c = classificar(pct);
    box.className = 'tms-preview on';
    box.innerHTML = `Aproveitamento <b>${pct}%</b> <span class="tms-tag ${c.key}">${c.label}</span><br>${a} ${plural(a, 'acerto', 'acertos')} · ${q - a} ${plural(q - a, 'erro', 'erros')} em ${q} ${plural(q, 'questão', 'questões')}`;
  }
  function mostrarErro(msg, el, botao) {
    const box = $('tmsErro');
    if (!box) return;
    box.textContent = msg || '';
    if (msg && botao) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.tms = botao.tms;
      b.textContent = botao.rotulo;
      box.appendChild(document.createElement('br'));
      box.appendChild(b);
    }
    box.classList.toggle('on', !!msg);
    if (msg && el && el.focus) el.focus();
  }

  // ---- abrir / fechar / salvar ----------------------------------------------
  function setTipo(tipo) {
    if (!TIPOS[tipo]) tipo = 'simulado';
    st.tipo = tipo;
    const diag = tipo === 'diagnostico';
    modal.querySelectorAll('#tmsSeg button').forEach(b => {
      const on = b.dataset.tipo === tipo;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    const r = ROTULOS[tipo];
    $('tmsNomeLbl').textContent = r.nome;
    $('tmsNome').placeholder = r.ph;
    $('tmsTipoDica').textContent = r.dica;
    $('tmsSimples').hidden = diag;
    $('tmsDiag').hidden = !diag;
    $('tmsContWrap').style.display = diag ? 'none' : '';
    $('tmsVinculo').style.gridTemplateColumns = diag ? '1fr' : '';
    // Nome sugerido para um diagnóstico novo (sem atropelar o que foi digitado).
    const nomeEl = $('tmsNome');
    if (!st.id) {
      if (diag && (!nomeEl.value.trim() || nomeEl.dataset.auto === '1')) {
        // Conta também os agendados (e pula nomes já usados), pra dois
        // diagnósticos planejados não nascerem com o mesmo nome.
        const usados = new Set(load().filter(x => tipoDe(x) === 'diagnostico').map(x => norm(x.materia)));
        let n = load().filter(x => tipoDe(x) === 'diagnostico' && statusDe(x) !== 'cancelado').length;
        const nomeN = k => k ? `Diagnóstico ${k + 1}` : 'Diagnóstico inicial';
        while (usados.has(norm(nomeN(n))) && n < 500) n++;
        nomeEl.value = nomeN(n);
        nomeEl.dataset.auto = '1';
      } else if (!diag && nomeEl.dataset.auto === '1') {
        nomeEl.value = '';
        nomeEl.dataset.auto = '';
      }
    }
    popularSugestoes();
    if (diag) montarPresets();
    aplicarModo();
  }

  // Já fiz (registrar o resultado) × Vou fazer (agendar). Num agendamento
  // aberto, "Já fiz" é o caminho para concluí-lo.
  function setModo(modo) {
    st.modo = modo === 'agendar' ? 'agendar' : 'registrar';
    aplicarModo();
  }
  function aplicarModo() {
    const ag = st.modo === 'agendar';
    const stRec = st.rec ? statusDe(st.rec) : null;
    modal.querySelectorAll('#tmsModo button').forEach(b => {
      const on = b.dataset.modo === st.modo;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    $('tmsModoWrap').hidden = !st.podeTrocarModo;
    $('tmsModoRegSub').textContent = stRec === 'agendado' || stRec === 'cancelado' ? 'concluir e registrar o resultado' : 'registrar o resultado';
    $('tmsModoAgSub').textContent = stRec === 'agendado' ? 'manter na agenda' : stRec === 'cancelado' ? 'voltar para a agenda' : 'agendar para uma data';
    $('tmsAgCampos').hidden = !ag;
    $('tmsResultado').hidden = ag;
    $('tmsDataLbl').textContent = (stRec === 'agendado' || stRec === 'cancelado') ? 'Data em que fez' : 'Data';

    const t = TIPOS[st.tipo], nm = t.nome, diag = st.tipo === 'diagnostico';
    let titulo, sub, botao = 'Salvar';
    if (ag) {
      if (stRec === 'agendado') {
        titulo = 'Editar <i>agendamento</i>';
        sub = 'Mude a data, o horário ou os detalhes — a mudança de data fica no histórico. Para lançar o desempenho, escolha “Já fiz”.';
        botao = 'Salvar agendamento';
      } else if (stRec === 'cancelado') {
        titulo = `Reagendar <i>${esc(nm)}</i>`;
        sub = `Escolha uma nova data: ${t.a === 'a' ? 'ela' : 'ele'} volta para a agenda, com o histórico preservado.`;
        botao = 'Reagendar';
      } else {
        titulo = `Agendar <i>${esc(nm)}</i>`;
        sub = 'Planeje para hoje ou uma data futura. Fica na agenda e só entra nas estatísticas quando você registrar o resultado.';
        botao = 'Agendar';
      }
    } else if (stRec === 'agendado' || stRec === 'cancelado') {
      titulo = `Concluir <i>${esc(nm)}</i>`;
      sub = 'Registre o desempenho: a partir de agora ele conta nas estatísticas, e o histórico do agendamento continua guardado.';
      botao = 'Concluir e salvar';
    } else if (st.id) {
      titulo = `Editar <i>${esc(nm)}</i>`;
      sub = diag ? 'Seu ponto de partida por área do conhecimento. O percentual e os erros são calculados automaticamente.'
        : 'O percentual, os erros e a classificação são calculados automaticamente.';
    } else {
      titulo = diag ? 'Simulado <i>diagnóstico</i>' : `Registrar <i>${esc(nm)}</i>`;
      sub = diag ? 'Seu ponto de partida por área do conhecimento. O percentual e os erros são calculados automaticamente.'
        : 'O percentual, os erros e a classificação são calculados automaticamente.';
    }
    $('tmsTitulo').innerHTML = titulo;
    $('tmsSub').textContent = sub;
    $('tmsSalvar').textContent = botao;
    // Num agendamento aberto, dá pra cancelá-lo daqui; aí o botão de sair vira
    // "Fechar", pra não confundir os dois "cancelar".
    const podeCancelar = stRec === 'agendado';
    $('tmsCancelarAg').hidden = !podeCancelar;
    $('tmsFechar').textContent = podeCancelar ? 'Fechar' : 'Cancelar';
    const hist = st.rec && st.rec.agenda ? htmlHistorico(st.rec) : '';
    $('tmsHist').hidden = !hist;
    $('tmsHist').innerHTML = hist;
    atualizar();
  }

  // Linha do tempo do planejamento de um registro (agendado → reagendado →
  // cancelado/reaberto → concluído). Registro antigo sem eventos: só a criação.
  function htmlHistorico(rec) {
    const ag = (rec && rec.agenda) || {};
    let evs = Array.isArray(ag.eventos) ? ag.eventos.filter(Boolean) : [];
    if (!evs.length) evs = [{ em: ag.criadoEm || rec.ts, acao: 'agendado', para: ag.dataOriginal || ag.data }];
    const quando = ev => { const iso = isoDeTs(ev.em); return iso ? `<b>${esc(fmtData(iso))}</b> · ` : ''; };
    const dia = iso => esc(fmtDataSemana(iso) || fmtData(iso) || '—');
    const itens = evs.map(ev => {
      switch (ev.acao) {
        case 'agendado':   return `<li>${quando(ev)}agendado para ${dia(ev.para)}</li>`;
        case 'reagendado': return `<li>${quando(ev)}reagendado: ${esc(fmtData(ev.de) || '—')} → ${dia(ev.para)}</li>`;
        case 'cancelado':  return `<li class="cancelado">${quando(ev)}agendamento cancelado</li>`;
        case 'reaberto':   return `<li>${quando(ev)}de volta à agenda, para ${dia(ev.para)}</li>`;
        case 'concluido':  return `<li class="concluido">${quando(ev)}concluído — feito em ${dia(ev.data)}</li>`;
        case 'corrigido':  return `<li class="concluido">${quando(ev)}data do resultado corrigida: ${esc(fmtData(ev.de) || '—')} → ${dia(ev.para)}</li>`;
        default:           return '';
      }
    }).join('');
    const prev = [];
    if (ag.hora) prev.push('às ' + esc(ag.hora));
    if (Number(ag.questoes) > 0) prev.push(`${Number(ag.questoes)} ${plural(Number(ag.questoes), 'questão prevista', 'questões previstas')}`);
    if (ag.tempo) prev.push('duração prevista de ' + esc(fmtTempo(ag.tempo)));
    return `<span class="tms-lbl">Histórico do agendamento</span><ol>${itens}</ol>` +
      (prev.length ? `<div class="tms-hint">Planejado: ${prev.join(' · ')}.</div>` : '');
  }

  // Abre a janela. opts:
  //   { tipo, data, modo: 'registrar' | 'agendar', conteudoId, aoSalvar }  → novo
  //   { id }                  → edita (agendado/cancelado abre no agendamento)
  //   { id, concluir: true }  → conclui um agendamento (lança o resultado)
  // Sem `modo`, uma `data` futura abre direto no agendamento.
  function abrir(opts) {
    opts = opts || {};
    ensureModal();
    const rec = opts.id ? get(opts.id) : null;
    st.id = rec ? rec.id : null;
    st.rec = rec ? Object.assign({}, rec) : null;
    st.opts = opts;
    st.foco = document.activeElement;
    // A moldura estável (painel ou lista da página) em volta do botão que abriu
    // a janela — para onde o foco volta se o botão sumir no redesenho.
    st.focoHost = (st.foco && st.foco.closest) ? st.foco.closest('[data-tms-host]') : null;
    $('tmsForm').reset();
    const nomeEl = $('tmsNome');
    nomeEl.dataset.auto = '';
    nomeEl.oninput = () => { nomeEl.dataset.auto = ''; };
    mostrarErro('');
    const hj = hoje();
    const optData = isoValido(opts.data) ? opts.data : '';

    const stRec = rec ? statusDe(rec) : null;
    if (rec) st.modo = (stRec === 'realizado' || opts.concluir) ? 'registrar' : 'agendar';
    else st.modo = opts.modo === 'agendar' || opts.modo === 'registrar' ? opts.modo : (optData > hj ? 'agendar' : 'registrar');
    // Um resultado já lançado não volta a ser agendamento (para desfazer uma
    // conclusão há o "Desfazer" do aviso, ou Editar/Excluir).
    st.podeTrocarModo = !rec || stRec !== 'realizado';

    const tipo = rec ? tipoDe(rec) : (TIPOS[opts.tipo] ? opts.tipo : 'simulado');
    // Num resultado já lançado, diagnóstico continua diagnóstico (a tabela por
    // área não tem equivalente nos outros tipos); os outros trocam livremente.
    // Um agendamento ainda não tem números: troca para qualquer tipo.
    modal.querySelectorAll('#tmsSeg button').forEach(b => {
      b.disabled = stRec === 'realizado' && ((tipo === 'diagnostico') !== (b.dataset.tipo === 'diagnostico'));
    });
    $('tmsData').max = hj;
    $('tmsAgData').min = hj;

    const foco = focoId();
    const temFoco = foco && planos().some(p => p.id === foco);
    // Diagnóstico novo (ou concluído agora) já nasce com as áreas do anterior,
    // pra comparação casar.
    const areasBase = () => {
      const ds = diagnosticos().filter(d => Array.isArray(d.areas) && d.areas.length);
      return ds.length ? ds[ds.length - 1].areas.map(ar => ({ nome: ar.nome })) : null;
    };
    if (rec) {
      nomeEl.value = rec.materia || '';
      popularPlano(rec.planoId, rec.planoNome);
      popularConteudos(rec.planoId, rec.conteudoId || '', rec.conteudoNome || '');
      if (stRec === 'realizado') {
        const r = resumo(rec);
        if (r.q) { $('tmsQ').value = r.q; $('tmsA').value = r.a; $('tmsE').value = r.e; }
        const [h, m] = String(rec.tempo || '').split(':').map(Number);
        if (h) $('tmsH').value = h;
        if (m) $('tmsM').value = m;
        $('tmsData').value = rec.data || hj;
        montarAreas(tipo === 'diagnostico' ? (rec.areas || []) : null);
        $('tmsAgData').value = somarDias(hj, 1);
      } else {
        const ag = rec.agenda || {};
        const dp = dataPlanejada(rec);
        // Concluir: se a data planejada já chegou, é nela que foi feito (dá pra
        // mudar); se está à frente (fez antes), é hoje.
        $('tmsData').value = (isoValido(dp) && dp <= hj) ? dp : hj;
        if (Number(ag.questoes) > 0) $('tmsQ').value = Number(ag.questoes);
        montarAreas(areasBase());
        // Reagendar um cancelado cuja data já passou: a data fica em branco
        // (escolha consciente); um agendado atrasado mantém a dele.
        $('tmsAgData').value = (stRec === 'cancelado' && dp < hj) ? '' : (dp || '');
        $('tmsAgHora').value = horaValida(ag.hora);
        if (Number(ag.questoes) > 0) $('tmsAgQ').value = Number(ag.questoes);
        const [h, m] = String(ag.tempo || '').split(':').map(Number);
        if (h) $('tmsAgH').value = h;
        if (m) $('tmsAgM').value = m;
      }
    } else {
      popularPlano(temFoco ? foco : '');
      popularConteudos(temFoco ? foco : '', opts.conteudoId || '');
      // Resultado novo nasce com a data de hoje — ou com a que a página pedir
      // (o Histórico passa o dia selecionado na semana), nunca no futuro.
      $('tmsData').value = (optData && optData <= hj) ? optData : hj;
      // Agendamento novo: a data pedida, se não passou; senão, amanhã.
      $('tmsAgData').value = (optData && optData >= hj) ? optData : somarDias(hj, 1);
      montarAreas(areasBase());
    }
    setTipo(tipo);
    // Lançado pelo registro de estudo do Histórico: é o mesmo registro que a
    // sessão mostra — corrigir aqui corrige lá.
    const vinc = $('tmsVincSessao');
    if (rec && rec.sessaoBlocoId) {
      const t = TIPOS[tipo];
      vinc.hidden = false;
      vinc.innerHTML = `↳ Lançad${t.a} numa sessão de estudo do <a href="historico.html?data=${esc(rec.data || '')}">Histórico</a>${rec.data ? ' (' + esc(fmtDataSemana(rec.data)) + ')' : ''}. É o mesmo registro: corrigir aqui corrige lá. A data e a matéria seguem a sessão — pra mudá-las, use o ✎ dela.`;
    } else { vinc.hidden = true; vinc.innerHTML = ''; }
    modal.classList.add('open');
    // Leva o foco ao nome — a não ser que a janela já tenha fechado ou que o
    // foco já esteja em algum campo dela (não rouba o que está sendo digitado).
    // Ao concluir um agendamento, o foco vai direto às questões.
    setTimeout(() => {
      try {
        if (!aberto() || modal.contains(document.activeElement)) return;
        const concluindo = st.modo === 'registrar' && stRec && stRec !== 'realizado';
        const alvo = concluindo ? (st.tipo === 'diagnostico' ? null : ($('tmsQ').value ? $('tmsA') : $('tmsQ'))) : null;
        if (alvo) { alvo.focus(); return; }
        nomeEl.focus();
        if (nomeEl.dataset.auto === '1') nomeEl.select();
      } catch (e) {}
    }, 40);
  }
  function fechar() {
    if (!modal) return;
    modal.classList.remove('open');
    // Mudança de fora que chegou com a janela aberta (ver "avisos de mudança").
    if (pendente) conferir();
    let f = st.foco;
    st.foco = null;
    // O botão que abriu a janela pode ter sido redesenhado junto com a lista:
    // procura o equivalente (mesmo registro, mesma ação).
    // Se ele mudou de lugar (concluído sai da agenda e vai para os realizados),
    // qualquer botão do mesmo registro serve; senão, o primeiro botão do
    // painel de onde a janela foi aberta.
    if (f && !document.contains(f)) {
      const velho = f, sid = velho.dataset ? velho.dataset.sid : '';
      const doMesmo = sid ? [...document.querySelectorAll('button[data-sid]')].filter(b => b.dataset.sid === sid) : [];
      f = doMesmo.find(b => b.dataset.act === velho.dataset.act) || doMesmo[0] || null;
      if (!f && st.focoHost && document.contains(st.focoHost)) f = st.focoHost.querySelector('button, a[href]');
    }
    st.focoHost = null;
    if (f && f.focus && document.contains(f)) { try { f.focus(); } catch (e) {} }
  }
  const aberto = () => !!(modal && modal.classList.contains('open'));

  function salvar() {
    const tipo = st.tipo;
    const t = TIPOS[tipo];
    const nome = $('tmsNome').value.trim();
    if (!nome) return mostrarErro(tipo === 'diagnostico' ? 'Dê um nome para o diagnóstico.' : 'Informe a matéria ou o nome.', $('tmsNome'));

    const planoSel = $('tmsPlano');
    const planoId = planoSel.value || null;
    const planoOpt = planoSel.selectedOptions[0];
    const planoNome = planoId && planoOpt ? (planoOpt.dataset.nome || '') : '';
    let conteudoId = TODOS, conteudoNome = TODOS_NOME;
    if (tipo !== 'diagnostico') {
      const contSel = $('tmsCont');
      const contOpt = contSel.selectedOptions[0];
      conteudoId = contSel.value || null;
      conteudoNome = conteudoId === TODOS ? TODOS_NOME : (conteudoId && contOpt ? (contOpt.dataset.nome || contOpt.textContent) : '');
    }

    const list = load();
    const i = st.id ? list.findIndex(x => x.id === st.id) : -1;
    // A versão guardada agora (pode ter mudado em outra aba desde que a janela
    // abriu); se foi apagada lá, a que estava na janela.
    const base = i >= 0 ? list[i] : (st.id && st.rec ? st.rec : null);
    const stBase = base ? statusDe(base) : null;
    // Concluído, cancelado ou reaberto em outra aba/aparelho com esta janela
    // aberta: salvar por cima desfaria o que foi feito lá (um resultado voltaria
    // a ser agendamento, por exemplo). Pede pra reabrir com a versão atual.
    if (st.rec && base && stBase !== statusDe(st.rec)) {
      const agora = { agendado: 'agendado', realizado: 'concluído', cancelado: 'cancelado' }[stBase];
      return mostrarErro(`Esse registro foi ${agora} em outra aba ou aparelho enquanto esta janela estava aberta. Feche e abra de novo para ver a versão atual — nada foi salvo.`);
    }
    let dados, acao;

    if (st.modo === 'agendar') {
      const d = $('tmsAgData').value;
      if (!isoValido(d)) return mostrarErro('Escolha a data em que pretende fazer.', $('tmsAgData'));
      if (dataPassadaBloqueada(d)) return mostrarErro('Essa data já passou. Para agendar, escolha hoje ou uma data futura — se você já fez, marque “Já fiz” e registre o resultado.', $('tmsAgData'));
      const horaRaw = $('tmsAgHora').value.trim();
      const hora = horaValida(horaRaw);
      if (horaRaw && !hora) return mostrarErro('Horário: use o formato 00:00.', $('tmsAgHora'));
      const qEl = $('tmsAgQ');
      if (invalido(qEl)) return mostrarErro('Questões previstas: use um número inteiro (ou deixe em branco).', qEl);
      const q = intDe(qEl);
      if (q === 0) return mostrarErro('Questões previstas: use 1 ou mais (ou deixe em branco).', qEl);
      const tempoPrev = tempoDeCampos($('tmsAgH'), $('tmsAgM'));
      if (tempoPrev === null) return mostrarErro('Duração prevista: use horas de 0 a 23 e minutos de 0 a 59.', $('tmsAgH'));

      let agenda;
      if (base && base.agenda) {
        agenda = Object.assign({}, base.agenda);
        const antes = isoValido(agenda.data) ? agenda.data : dataDe(base);
        if (stBase === 'cancelado') { agenda = comEvento(agenda, evento('reaberto', { de: antes, para: d })); acao = 'reaberto'; }
        else if (antes !== d) { agenda = comEvento(agenda, evento('reagendado', { de: antes, para: d })); acao = 'reagendado'; }
        else acao = 'editado';
      } else {
        agenda = { criadoEm: Date.now(), dataOriginal: d, eventos: [evento('agendado', { para: d })] };
        acao = 'agendado';
      }
      agenda.data = d;
      agenda.hora = hora;
      agenda.questoes = q > 0 ? q : null;
      agenda.tempo = tempoPrev;
      dados = { tipo, materia: nome, status: 'agendado', questoes: 0, acertos: 0, tempo: '', data: d, planoId, planoNome, conteudoId, conteudoNome, agenda };
    } else {
      const tempo = tempoDeCampos($('tmsH'), $('tmsM'));
      if (tempo === null) return mostrarErro('Tempo gasto: use horas de 0 a 23 e minutos de 0 a 59.', $('tmsH'));
      const data = $('tmsData').value || hoje();
      if (!isoValido(data)) return mostrarErro('Data inválida.', $('tmsData'));
      if (dataFuturaBloqueada(data)) {
        return mostrarErro(`${fmtDataSemana(data)} ainda não chegou — resultado só se registra depois de feito.`, $('tmsData'),
          st.podeTrocarModo ? { tms: 'ir-agendar', rotulo: '📅 Agendar para essa data' } : null);
      }
      if (tipo === 'diagnostico') {
        const r = lerAreas();
        if (r.erro) return mostrarErro(r.erro, r.el);
        dados = { tipo, materia: nome, questoes: r.q, acertos: r.a, areas: r.areas, tempo, data, planoId, planoNome, conteudoId, conteudoNome };
      } else {
        const qEl = $('tmsQ'), aEl = $('tmsA');
        if (invalido(qEl) || invalido(aEl) || invalido($('tmsE'))) return mostrarErro('Use números inteiros em questões, acertos e erros.', qEl);
        const q = intDe(qEl), a = intDe(aEl);
        if (isNaN(q) || q < 1) return mostrarErro('Informe a quantidade de questões.', qEl);
        if (isNaN(a)) return mostrarErro('Informe os acertos (ou os erros).', aEl);
        if (a > q) return mostrarErro('Acertos não pode ser maior que o total de questões.', aEl);
        dados = { tipo, materia: nome, questoes: q, acertos: a, tempo, data, planoId, planoNome, conteudoId, conteudoNome };
      }
      if (base && stBase !== 'realizado') {
        // Concluindo um agendamento: o mesmo registro vira resultado e o
        // planejamento fica no log.
        dados.status = 'realizado';
        dados.realizadoEm = Date.now();
        dados.agenda = comEvento(base.agenda || { data: dataDe(base) }, evento('concluido', { data }));
        acao = 'concluido';
      } else {
        acao = base ? 'editado' : 'registrado';
        // Resultado que veio da agenda com a data corrigida: o log registra.
        if (base && base.agenda && isoValido(base.data) && base.data !== data) {
          dados.agenda = comEvento(base.agenda, evento('corrigido', { de: base.data, para: data }));
        }
      }
    }

    let salvo;
    const limpar = r => {
      if (r.tipo !== 'diagnostico' || r.status === 'agendado') delete r.areas;
      if (r.status === 'agendado') delete r.realizadoEm;
      return r;
    };
    if (i >= 0) {
      salvo = limpar(Object.assign({}, list[i], dados));
      list[i] = salvo;
    } else if (base) {
      // O registro em edição foi apagado em outra aba ou aparelho com esta
      // janela aberta. Ele volta com o mesmo id (e não como um registro novo):
      // se o "Desfazer" de lá também for usado, não ficam duas cópias.
      salvo = limpar(Object.assign({}, base, dados));
      list.unshift(salvo);
    } else {
      salvo = limpar(Object.assign({ id: uid() }, dados, { ts: Date.now() }));
      list.unshift(salvo);
    }
    if (!save(list)) return mostrarErro('Não foi possível salvar — o armazenamento do navegador está cheio ou bloqueado.');
    const novo = !base;
    const aoSalvar = st.opts && st.opts.aoSalvar;
    fechar();
    const fem = t.a === 'a';
    const o = fem ? 'a' : 'o';
    if (acao === 'agendado') toast(`${t.label} agendad${o} para ${fmtDataSemana(salvo.data)} ✓`, { tipo: 'ok' });
    else if (acao === 'reagendado') toast(`${t.label} reagendad${o} para ${fmtDataSemana(salvo.data)} ✓`, { tipo: 'ok' });
    else if (acao === 'reaberto') toast(`${t.label} de volta à agenda, para ${fmtDataSemana(salvo.data)} ✓`, { tipo: 'ok' });
    else if (acao === 'concluido') {
      const antes = base;
      toast(`${t.label} concluíd${o} ✓ — agora entra nas estatísticas.`, { tipo: 'ok', acao: { rotulo: 'Desfazer', fn: () => substituir(antes) } });
    }
    else if (salvo.status === 'agendado') toast('Agendamento atualizado ✓', { tipo: 'ok' });
    else toast(`${t.label} ${novo ? 'registrad' : 'atualizad'}${o} ✓`, { tipo: 'ok' });
    if (typeof aoSalvar === 'function') { try { aoSalvar(salvo, novo); } catch (e) {} }
  }

  function toast(msg, opts) {
    if (window.TrackerMedUI && typeof window.TrackerMedUI.toast === 'function') window.TrackerMedUI.toast(msg, opts);
  }
  // Apaga com confirmação e oferece "Desfazer".
  function apagar(id) {
    const s = get(id);
    if (!s) return false;
    const t = TIPOS[tipoDe(s)];
    const sr = statusDe(s);
    const qual = sr === 'agendado' ? ` agendad${t.a}` : sr === 'cancelado' ? ` cancelad${t.a}` : '';
    const aviso = s.agenda ? '\n\nO histórico do agendamento vai junto.' : '';
    if (!confirm(`Apagar ${t.a} ${t.nome}${qual} "${s.materia || 'sem nome'}"?${aviso}`)) return false;
    const removido = remover(id);
    toast(`${t.label} apagad${t.a}.`, { acao: { rotulo: 'Desfazer', fn: () => restaurar(removido) } });
    return true;
  }

  // ---- campo "Atividades realizadas" (simulado / bloco de questões) ------------
  // Pedaço de formulário usado pelo registro de estudo do Histórico (várias
  // atividades por sessão) e pelo registro de revisão (uma só). Monta os campos
  // (tipo, questões, acertos, erros, tempo de resolução e, no Histórico, nome e
  // "era um agendamento?") e valida; quem grava é gravarDaSessao (ou o motor das
  // revisões). Acertos e erros andam juntos como no resto do site: digitou um,
  // o outro sai sozinho.
  //   const c = campoQuestoes(elOuId, { multiplo: true, tipoPadrao, agendados: () => lista, aoMudar: fn })
  //   c.definir([{ id, tipo, questoes, acertos, tempo, nome }])
  //   c.ler()     → { itens: [{ id, agendadoId, tipo, questoes, acertos, tempo, nome }] }
  //                 ou { itens, erro: 'mensagem', el: campo }
  //   c.minutos() → soma do tempo de resolução das atividades preenchidas
  //   c.resumo()  → HTML curto do que está preenchido (pra prévia do registro)
  //   c.adicionar(tipo)
  let atSeq = 0;
  function campoQuestoes(alvo, opts) {
    ensureStyle();
    const host = typeof alvo === 'string' ? document.getElementById(alvo) : alvo;
    if (!host) return null;
    opts = Object.assign({ multiplo: true, tipoPadrao: 'questoes' }, opts || {});
    if (opts.comNome == null) opts.comNome = !!opts.multiplo;
    const pref = 'tmsAt' + (++atSeq);
    let n = 0;
    host.classList.add('tms-at');
    host.innerHTML = '<div class="tms-at-lista"></div>' + (opts.multiplo ? `<div class="tms-at-add">
  <button type="button" data-at="add" data-tipo="simulado">+ ${TIPOS.simulado.icon} Simulado</button>
  <button type="button" data-at="add" data-tipo="questoes">+ ${TIPOS.questoes.icon} Bloco de questões</button>
</div>` : '');
    const listaEl = host.querySelector('.tms-at-lista');
    const linhas = () => [...listaEl.querySelectorAll('.tms-at-item')];
    const campos = row => ({
      q: row.querySelector('.tms-at-q'), a: row.querySelector('.tms-at-a'), e: row.querySelector('.tms-at-e'),
      h: row.querySelector('.tms-at-h'), m: row.querySelector('.tms-at-m'),
      nome: row.querySelector('.tms-at-nome'), ag: row.querySelector('.tms-at-agsel'), res: row.querySelector('.tms-at-res')
    });
    const mudou = () => { if (typeof opts.aoMudar === 'function') { try { opts.aoMudar(); } catch (e) { console.error(e); } } };
    const PH_NOME = {
      simulado: 'Nome do simulado (opcional) — ex: ENARE 2024, Simulado de Clínica',
      questoes: 'Nome do bloco (opcional) — ex: Banco de Cardio, Lista de Nefro'
    };
    // Agendados que esta linha pode concluir: simulado/prova/teste numa linha
    // de simulado, blocos numa linha de bloco — e nenhum já escolhido por outra.
    function candidatos(row) {
      if (!opts.multiplo || typeof opts.agendados !== 'function' || row.dataset.id) return [];
      const tipos = row.dataset.tipo === 'questoes' ? ['questoes'] : ['simulado', 'prova', 'teste'];
      const usados = new Set(linhas().filter(r => r !== row).map(r => r.dataset.agendado).filter(Boolean));
      let lista = [];
      try { lista = opts.agendados() || []; } catch (e) {}
      return lista.filter(s => s && tipos.indexOf(tipoDe(s)) >= 0 && statusDe(s) === 'agendado' && !usados.has(s.id));
    }
    function montarAgenda(row) {
      const f = campos(row), wrap = row.querySelector('.tms-at-ag');
      if (!f.ag || !wrap) return;
      const atual = row.dataset.agendado || '';
      const cands = candidatos(row);
      if (!cands.length && !atual) { wrap.hidden = true; f.ag.innerHTML = ''; return; }
      wrap.hidden = false;
      f.ag.innerHTML = '<option value="">Não — é um registro novo</option>' + cands.map(s => {
        const t = TIPOS[tipoDe(s)];
        const quando = fmtDataSemana(dataPlanejada(s)) + (atrasado(s) ? ' · atrasado' : '');
        return `<option value="${esc(s.id)}">${t.icon} ${esc(s.materia || t.label)} — agendad${t.a} p/ ${esc(quando)}</option>`;
      }).join('');
      f.ag.value = atual;
      if (f.ag.selectedIndex < 0) { f.ag.value = ''; row.dataset.agendado = ''; }
    }
    function setTipo(row, tipo) {
      if (!TIPOS[tipo] || tipo === 'diagnostico') tipo = opts.tipoPadrao;
      row.dataset.tipo = tipo;
      const fixo = TIPOS_ATIVIDADE.indexOf(tipo) < 0;   // prova/teste vindos de um agendamento
      row.querySelectorAll('[data-at-tipo]').forEach(b => {
        const on = b.dataset.atTipo === tipo;
        b.classList.toggle('active', on);
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.hidden = fixo;
      });
      const fx = row.querySelector('.tms-at-fixo');
      if (fx) fx.innerHTML = fixo ? chipTipo(tipo) : '';
      const f = campos(row);
      if (f.nome) f.nome.placeholder = PH_NOME[tipo] || `Nome d${TIPOS[tipo].a} ${TIPOS[tipo].nome} (opcional)`;
      atualizarLinha(row);
    }
    function atualizarLinha(row) {
      const f = campos(row);
      if (!f.res) return;
      const q = intDe(f.q), a = intDe(f.a);
      const tm = tempoDeCampos(f.h, f.m);
      if (!isNaN(q) && !isNaN(a) && a > q) { f.res.innerHTML = '<span class="err">Os acertos passam do total de questões.</span>'; return; }
      if (!(q > 0) || isNaN(a)) { f.res.textContent = 'Informe as questões e os acertos (ou os erros): o aproveitamento sai sozinho.'; return; }
      const pct = Math.round(a / q * 100), c = classificar(pct);
      const min = tm ? minDeTempo(tm) : 0;
      const ritmo = min > 0 ? ` · ${String(Math.round(min / q * 10) / 10).replace('.', ',')} min por questão` : '';
      f.res.innerHTML = `Aproveitamento <b>${pct}%</b> <span class="tms-tag ${c.key}">${c.label}</span> · ${a} ${plural(a, 'acerto', 'acertos')} e ${q - a} ${plural(q - a, 'erro', 'erros')}${ritmo}`;
    }
    function adicionar(tipo, it, focar) {
      it = it || {};
      const i = ++n;
      const id = k => `${pref}-${k}-${i}`;
      const row = document.createElement('div');
      row.className = 'tms-at-item';
      row.dataset.id = it.id || '';
      row.dataset.agendado = '';
      row.innerHTML = `
  <div class="tms-at-top">
    <div class="tms-at-tipos" role="radiogroup" aria-label="Tipo da atividade">
      ${TIPOS_ATIVIDADE.map(t => `<button type="button" role="radio" data-at-tipo="${t}">${TIPOS[t].icon} ${esc(TIPOS[t].label)}</button>`).join('')}
      <span class="tms-at-fixo"></span>
    </div>
    ${opts.multiplo ? '<button type="button" class="tms-at-rm" data-at="rm" aria-label="Remover esta atividade" title="Remover esta atividade">×</button>' : ''}
  </div>
  ${opts.multiplo ? `<div class="tms-at-ag" hidden><label for="${id('ag')}">Era um agendamento?</label><select id="${id('ag')}" class="tms-at-agsel"></select></div>` : ''}
  <div class="tms-at-nums">
    <div><label for="${id('q')}">Questões</label><input type="number" id="${id('q')}" class="tms-at-q" min="1" step="1" inputmode="numeric" placeholder="ex: 30"></div>
    <div><label for="${id('a')}">Acertos</label><input type="number" id="${id('a')}" class="tms-at-a" min="0" step="1" inputmode="numeric" placeholder="ex: 24"></div>
    <div><label for="${id('e')}">Erros</label><input type="number" id="${id('e')}" class="tms-at-e" min="0" step="1" inputmode="numeric" placeholder="auto"></div>
    <div class="tms-at-tempo"><span class="tms-at-l" id="${id('tl')}">Tempo de resolução</span>
      <div class="tms-tempo" role="group" aria-labelledby="${id('tl')}"><input type="number" class="tms-at-h" min="0" max="23" step="1" inputmode="numeric" placeholder="0" aria-label="Horas de resolução"><span>h</span><input type="number" class="tms-at-m" min="0" max="59" step="1" inputmode="numeric" placeholder="00" aria-label="Minutos de resolução"><span>min</span></div>
    </div>
  </div>
  ${opts.comNome ? '<input type="text" class="tms-at-nome" maxlength="120" aria-label="Nome (opcional; sem nome, vale a matéria da sessão)">' : ''}
  <div class="tms-at-res" aria-live="polite"></div>`;
      listaEl.appendChild(row);
      const f = campos(row);
      const q = Number(it.questoes), a = Number(it.acertos);
      if (q > 0) { f.q.value = q; f.a.value = Math.min(q, Math.max(0, a || 0)); f.e.value = q - Number(f.a.value); }
      const [h, m] = String(it.tempo || '').split(':').map(Number);
      if (h) f.h.value = h;
      if (m) f.m.value = m;
      if (f.nome) f.nome.value = it.nome || '';
      setTipo(row, tipo || it.tipo);
      montarAgenda(row);
      if (focar) setTimeout(() => { try { f.q.focus(); } catch (e) {} }, 20);
      return row;
    }
    function definir(itens) {
      listaEl.innerHTML = '';
      (itens || []).forEach(it => adicionar(it.tipo, it));
      if (!opts.multiplo && !linhas().length) adicionar(opts.tipoPadrao);
    }
    function vazia(row) {
      const f = campos(row);
      return ['q', 'a', 'e', 'h', 'm'].every(k => !String(f[k].value || '').trim()) && !(f.nome && f.nome.value.trim()) && !row.dataset.agendado;
    }
    function ler() {
      const itens = [];
      for (const row of linhas()) {
        if (vazia(row)) continue;
        const f = campos(row);
        const t = TIPOS[row.dataset.tipo] || TIPOS.simulado;
        const doTipo = `${t.a === 'a' ? 'da' : 'do'} ${t.nome}`;
        if (invalido(f.q) || invalido(f.a) || invalido(f.e)) return { itens, erro: `Use números inteiros nas questões, acertos e erros ${doTipo}.`, el: f.q };
        const q = intDe(f.q), a = intDe(f.a);
        if (isNaN(q) || q < 1) return { itens, erro: `Informe quantas questões teve ${t.a} ${t.nome}.`, el: f.q };
        if (isNaN(a)) return { itens, erro: `Informe os acertos (ou os erros) ${doTipo}.`, el: f.a };
        if (a > q) return { itens, erro: `Os acertos ${doTipo} não podem passar do total de questões.`, el: f.a };
        const tempo = tempoDeCampos(f.h, f.m);
        if (tempo === null) return { itens, erro: `Tempo de resolução ${doTipo}: use horas de 0 a 23 e minutos de 0 a 59.`, el: f.h };
        itens.push({ id: row.dataset.id || null, agendadoId: row.dataset.agendado || null, tipo: row.dataset.tipo, questoes: q, acertos: a, tempo, nome: f.nome ? f.nome.value.trim() : '' });
      }
      return { itens };
    }
    function minutos() {
      return linhas().reduce((s, row) => { const f = campos(row), t = tempoDeCampos(f.h, f.m); return s + (t ? minDeTempo(t) : 0); }, 0);
    }
    function resumoHTML() {
      return linhas().map(row => {
        const f = campos(row), q = intDe(f.q), a = intDe(f.a);
        if (!(q > 0) || isNaN(a) || a > q) return '';
        const t = TIPOS[row.dataset.tipo] || TIPOS.simulado;
        return `${t.icon} ${esc(t.nome)} ${a}/${q} (${Math.round(a / q * 100)}%)`;
      }).filter(Boolean).join(' · ');
    }

    host.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || !host.contains(b)) return;
      const row = b.closest('.tms-at-item');
      if (b.dataset.atTipo && row) { setTipo(row, b.dataset.atTipo); row.dataset.agendado = ''; montarAgenda(row); mudou(); }
      else if (b.dataset.at === 'rm' && row) {
        const prox = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        linhas().forEach(montarAgenda);
        const alvoFoco = prox ? prox.querySelector('input') : host.querySelector('[data-at="add"]');
        if (alvoFoco) { try { alvoFoco.focus(); } catch (err) {} }
        mudou();
      }
      else if (b.dataset.at === 'add') { adicionar(b.dataset.tipo, null, true); mudou(); }
    });
    host.addEventListener('input', e => {
      const row = e.target.closest('.tms-at-item');
      if (!row) return;
      const f = campos(row), el = e.target;
      if (el === f.q || el === f.a || el === f.e) sincronizar(f.q, f.a, f.e, el === f.e ? 'e' : el === f.q ? 'q' : 'a');
      if (el === f.nome) f.nome.dataset.auto = '';
      atualizarLinha(row);
      mudou();
    });
    host.addEventListener('change', e => {
      const row = e.target.closest('.tms-at-item');
      if (!row || !e.target.classList.contains('tms-at-agsel')) return;
      const id = e.target.value;
      const ag = id ? get(id) : null;
      const f = campos(row);
      if (ag) {
        // Concluir um agendado: herda o nome, o tipo (prova/teste ficam como
        // são) e as questões previstas.
        row.dataset.agendado = ag.id;
        if (f.nome && (!f.nome.value.trim() || f.nome.dataset.auto === '1')) { f.nome.value = ag.materia || ''; f.nome.dataset.auto = '1'; }
        const prev = Number(ag.agenda && ag.agenda.questoes);
        if (prev > 0 && !String(f.q.value).trim()) { f.q.value = prev; sincronizar(f.q, f.a, f.e, 'q'); }
        setTipo(row, tipoDe(ag));
      } else {
        row.dataset.agendado = '';
        if (f.nome && f.nome.dataset.auto === '1') { f.nome.value = ''; f.nome.dataset.auto = ''; }
        if (TIPOS_ATIVIDADE.indexOf(row.dataset.tipo) < 0) setTipo(row, 'simulado');
      }
      linhas().forEach(r => { if (r !== row) montarAgenda(r); });
      mudou();
    });
    if (!opts.multiplo) adicionar(opts.tipoPadrao);
    return {
      el: host, definir, ler, minutos, resumo: resumoHTML,
      adicionar: tipo => { const r = adicionar(tipo, null, true); mudou(); return r; },
      vazio: () => linhas().every(vazia),
      atualizarAgenda: () => linhas().forEach(montarAgenda)
    };
  }

  // ---- avisos de mudança ------------------------------------------------------
  // Quem mostra os registros (os painéis, a página Simulados) redesenha quando
  // eles mudam. As origens possíveis:
  //   · esta aba salvou ou apagou                       → evento 'tmsimulados'
  //   · outra aba mexeu (Planejamento ↔ Histórico)      → evento 'storage'
  //   · a nuvem trouxe novidades de outro aparelho      → evento 'tmsync'
  //   · a página voltou do cache do botão "voltar", ou a aba/app voltou ao
  //     primeiro plano depois de um tempo parada        → 'pageshow' / 'visibilitychange'
  // Nas origens de fora desta aba só redesenha se algo mudou de verdade (compara
  // com o que foi visto por último). Com o modal aberto o aviso fica guardado e
  // sai quando ele fecha — nada se perde e a tela não pula durante a digitação.
  const ouvintes = [];
  let visto = null, pendente = false, ligado = false;
  // Retrato do que os painéis mostram: os registros e de onde saem os nomes de
  // plano e de conteúdo (planos, disciplinas vivas, plano em foco e os
  // snapshots dos planos fora de foco).
  const VIGIADAS = [KEY, PLANOS_KEY, DISC_KEY, FOCO_KEY, SNAP_KEY];
  const retrato = () => VIGIADAS.map(k => lsGet(k) || '');
  const mesmoRetrato = (a, b) => !!a && !!b && a.every((v, i) => v === b[i]);
  function avisar() {
    pendente = false;
    visto = retrato();
    ouvintes.slice().forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  }
  function conferir() {
    if (mesmoRetrato(retrato(), visto)) { pendente = false; return; }
    if (aberto()) pendente = true; else avisar();
  }
  function ligar() {
    if (ligado) return;
    ligado = true;
    visto = retrato();
    window.addEventListener('tmsimulados', avisar);
    window.addEventListener('storage', e => {
      if (e && (e.key === null || VIGIADAS.indexOf(e.key) >= 0)) conferir();
    });
    window.addEventListener('tmsync', conferir);
    window.addEventListener('pageshow', e => { if (e && e.persisted) conferir(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) conferir(); });
  }
  // Registra quem quer ser avisado; devolve a função que cancela o aviso.
  function onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    ligar();
    if (ouvintes.indexOf(fn) < 0) ouvintes.push(fn);
    return () => { const i = ouvintes.indexOf(fn); if (i >= 0) ouvintes.splice(i, 1); };
  }

  // ---- painel "Simulados e provas" --------------------------------------------
  // O mesmo componente no Planejamento (layout 'coluna') e no Histórico (layout
  // 'largo'): resumo, último diagnóstico, os AGENDADOS (próximos, atrasados e,
  // sob demanda, os cancelados) e os REALIZADOS mais recentes, cada um com as
  // suas ações. Não guarda nada próprio — lê e grava a chave de sempre —, por
  // isso o que é registrado ou agendado numa página já está na outra.
  //   TrackerMedSimulados.painel(elementoOuId, { layout: 'coluna' | 'largo', max: 5, maxAgenda: 3 })
  //   TrackerMedSimulados.agenda(elementoOuId, { maxAgenda: 4 })   // só a agenda
  //     opções extras da agenda: tipos: ['diagnostico'] (filtra), titulo: '...',
  //     seVazia: false (sem agendados nem cancelados, não desenha nada)
  const paineis = [];
  function itemPainel(s) {
    const r = resumo(s), tipo = tipoDe(s);
    const c = (tipo !== 'diagnostico' && r.pct != null) ? classificar(r.pct) : null;
    const nome = s.materia || 'Sem nome';
    const linha1 = [];
    const quando = fmtData(dataDe(s));
    if (quando) linha1.push(esc(quando));
    linha1.push(`${r.a}/${r.q} acertos`, `${r.e} ${plural(r.e, 'erro', 'erros')}`);
    const linha2 = [];
    // Veio de um agendamento: mostra o que foi planejado.
    if (s.agenda) {
      const dp = isoValido(s.agenda.data) ? s.agenda.data : '';
      const nr = nReagendamentos(s);
      let txt = '📅 ' + (dp && dp !== dataDe(s) ? `planejado p/ ${esc(fmtData(dp))}` : 'feito na data agendada');
      if (nr) txt += ` · reagendado ${nr}×`;
      linha2.push(`<span class="tms-p-plan">${txt}</span>`);
    }
    const plano = nomePlano(s);
    if (plano) linha2.push(`${iconePlano(s)} ${esc(plano)}`);
    if (tipo === 'diagnostico') {
      const n = Array.isArray(s.areas) ? s.areas.length : 0;
      if (n) linha2.push(`${n} ${plural(n, 'área', 'áreas')}`);
    } else {
      const cont = nomeConteudo(s);
      if (cont) linha2.push(`${s.conteudoId === TODOS ? '📚' : '📖'} ${esc(cont)}`);
    }
    const tempo = fmtTempo(s.tempo);
    if (tempo !== '—') linha2.push('⏱ ' + tempo);
    if (s.fromRevisao) linha2.push('↻ de uma revisão');
    if (s.sessaoBlocoId) linha2.push('↳ do Histórico');
    const sid = esc(s.id);
    return `<li class="tms-p-item ${c ? c.key : tipo}">
  <div class="tms-p-top">${chipTipo(tipo)}<span class="tms-p-pct">${r.pct == null ? '—' : r.pct + '%'}${c ? `<span class="tms-sr"> — ${esc(c.label)}</span>` : ''}</span></div>
  <div class="tms-p-nome">${esc(nome)}</div>
  <div class="tms-p-sub"><span>${linha1.join(' · ')}</span>${linha2.length ? `<span>${linha2.join(' · ')}</span>` : ''}</div>
  <div class="tms-p-acts">
    <button type="button" data-sid="${sid}" data-act="edit" aria-label="Editar: ${esc(nome)}">Editar</button>
    <button type="button" data-sid="${sid}" data-act="del" aria-label="Excluir: ${esc(nome)}">Excluir</button>
  </div>
</li>`;
  }
  // Um agendamento (ou cancelamento) na agenda: data em destaque, situação,
  // o que foi planejado e as ações — concluir (lançar o resultado), editar a
  // data/detalhes, cancelar; nos cancelados, reagendar ou excluir.
  function itemAgenda(s) {
    const tipo = tipoDe(s), sr = statusDe(s);
    const dp = dataPlanejada(s), hora = horaDe(s);
    const ag = s.agenda || {};
    const m = ISO_RE.exec(dp || '');
    const tile = m
      ? `<div class="tms-ag-dt" aria-hidden="true"><small>${esc(DIAS_SEM[new Date(utcDe(dp)).getUTCDay()])}</small><b>${Number(m[3])}</b><small>${esc(MESES[Number(m[2]) - 1])}</small></div>`
      : '<div class="tms-ag-dt" aria-hidden="true"><b>?</b></div>';
    const cls = sr === 'cancelado' ? 'cancelado' : atrasado(s) ? 'atrasado' : dp === hoje() ? 'hoje' : '';
    const nome = s.materia || 'Sem nome';
    const l1 = [esc(fmtDataSemana(dp) || 'sem data')];
    if (hora) l1.push('às ' + esc(hora));
    if (sr === 'agendado' && dp !== hoje()) l1.push(esc(fmtRelativo(dp)));
    const l2 = [];
    if (Number(ag.questoes) > 0) l2.push(`${Number(ag.questoes)} ${plural(Number(ag.questoes), 'questão', 'questões')}`);
    if (ag.tempo) l2.push('⏱ ' + esc(fmtTempo(ag.tempo)));
    const plano = nomePlano(s);
    if (plano) l2.push(`${iconePlano(s)} ${esc(plano)}`);
    const cont = tipo !== 'diagnostico' ? nomeConteudo(s) : '';
    if (cont) l2.push(`${s.conteudoId === TODOS ? '📚' : '📖'} ${esc(cont)}`);
    const nr = nReagendamentos(s);
    if (nr) l2.push(`reagendado ${nr}×`);
    const sid = esc(s.id), en = esc(nome);
    const acts = sr === 'cancelado'
      ? `<button type="button" data-sid="${sid}" data-act="reabrir" aria-label="Reagendar: ${en}">Reagendar</button>
    <button type="button" data-sid="${sid}" data-act="del" aria-label="Excluir: ${en}">Excluir</button>`
      : `<button type="button" data-sid="${sid}" data-act="concluir" aria-label="Concluir e registrar o resultado: ${en}" title="Já fez? Registre o desempenho">✓ Concluir</button>
    <button type="button" data-sid="${sid}" data-act="edit" aria-label="Editar o agendamento: ${en}" title="Mudar a data, o horário ou os detalhes">Editar</button>
    <button type="button" data-sid="${sid}" data-act="cancelar" aria-label="Cancelar o agendamento: ${en}" title="Tira da agenda sem apagar — dá pra reagendar">Cancelar</button>`;
    return `<li class="tms-ag-item ${cls}">
  ${tile}
  <div class="tms-ag-info">
    <div class="tms-ag-top">${chipTipo(tipo)}${chipStatus(s)}</div>
    <div class="tms-p-nome">${en}</div>
    <div class="tms-p-sub"><span>${l1.join(' · ')}</span>${l2.length ? `<span>${l2.join(' · ')}</span>` : ''}</div>
  </div>
  <div class="tms-p-acts">
    ${acts}
  </div>
</li>`;
  }
  function htmlAgenda(p, todos) {
    // `tipos`: só esses tipos (a aba do diagnóstico mostra só os diagnósticos).
    const filtro = Array.isArray(p.opts.tipos) && p.opts.tipos.length ? (s => p.opts.tipos.indexOf(tipoDe(s)) >= 0) : null;
    const base = filtro ? todos.filter(filtro) : todos;
    const ags = agendados(base), cans = cancelados(base);
    // `seVazia: false`: sem nada agendado nem cancelado, não desenha nada.
    if (p.opts.seVazia === false && !ags.length && !cans.length) return '';
    const titulo = p.opts.titulo || 'Agendados';
    let html = `<section class="tms-ag" aria-label="${esc(p.opts.titulo || 'Simulados, provas e testes agendados')}">`;
    const nAtr = ags.filter(atrasado).length;
    const prox = ags.find(s => !atrasado(s));
    const info = [];
    if (ags.length) info.push(`${ags.length} ${plural(ags.length, 'agendado', 'agendados')}`);
    if (nAtr) info.push(`${nAtr} ${plural(nAtr, 'atrasado', 'atrasados')}`);
    else if (prox) info.push('próximo ' + (dataPlanejada(prox) === hoje() ? 'hoje' : fmtRelativo(dataPlanejada(prox))));
    html += `<div class="tms-sec-h"><h4 class="tms-sec-t">📅 ${esc(titulo)}</h4>${info.length ? `<span class="tms-sec-n">${esc(info.join(' · '))}</span>` : ''}</div>`;
    if (!ags.length) {
      html += '<div class="tms-ag-vazio">Nada agendado. Use <b>📅 Agendar</b> para planejar os próximos simulados, provas e testes — eles só entram nas estatísticas quando você registrar o resultado.</div>';
    } else {
      const vis = ags.slice(0, p.limiteAg);
      html += `<ul class="tms-ag-lista" aria-label="Agendados, do mais próximo ao mais distante">${vis.map(itemAgenda).join('')}</ul>`;
    }
    const resto = ags.length - Math.min(ags.length, p.limiteAg);
    const pe = [];
    if (resto > 0) pe.push(`<button type="button" class="tms-p-mais" data-p="mais-ag">Mostrar mais ${Math.min(resto, p.opts.maxAgenda)}</button>`);
    if (cans.length) pe.push(`<button type="button" class="tms-p-mais" data-p="canc" aria-expanded="${p.verCanc ? 'true' : 'false'}">${p.verCanc ? 'Ocultar' : 'Ver'} ${plural(cans.length, 'cancelado', 'cancelados')} (${cans.length})</button>`);
    if (pe.length) html += `<div class="tms-ag-pe">${pe.join('')}</div>`;
    if (cans.length && p.verCanc) html += `<ul class="tms-ag-lista tms-ag-canc" aria-label="Agendamentos cancelados">${cans.map(itemAgenda).join('')}</ul>`;
    return html + '</section>';
  }
  function desenharPainel(p) {
    const el = p.el;
    const lista = load();
    const todos = ordenar(realizados(lista));
    // O resumo conta só simulados, provas e testes REALIZADOS; o diagnóstico tem
    // o cartão dele e os agendados ainda não são resultado.
    let n = 0, q = 0, a = 0;
    todos.forEach(s => { if (tipoDe(s) !== 'diagnostico') { const r = resumo(s); n++; q += r.q; a += r.a; } });
    // Se o foco estava dentro do painel (botão ou link), volta para o
    // equivalente depois do redesenho — o teclado não é jogado pro topo da página.
    const ativo = document.activeElement;
    let foco = null;
    if (ativo && ativo !== el && el.contains(ativo) && ativo.classList) {
      const d = ativo.dataset || {};
      const item = ativo.closest('.tms-p-item, .tms-ag-item');
      foco = {
        sid: d.sid || '', act: d.act || '', p: d.p || '',
        link: ativo.classList.contains('tms-p-diag') ? '.tms-p-diag' : (ativo.classList.contains('tms-p-link') ? '.tms-p-link' : ''),
        lista: item ? (item.classList.contains('tms-ag-item') ? '.tms-ag-item' : '.tms-p-item') : '',
        pos: item ? [...el.querySelectorAll(item.classList.contains('tms-ag-item') ? '.tms-ag-item' : '.tms-p-item')].indexOf(item) : -1
      };
    }

    const largo = p.opts.layout === 'largo';
    let html = `<div class="tms-painel tms-painel--${largo ? 'largo' : 'coluna'}">`;
    if (p.opts.soAgenda) {
      const ag = htmlAgenda(p, lista);
      if (!ag) { el.innerHTML = ''; return; }
      html += ag;
    } else {
      html += `<div class="tms-p-topo">
<div class="tms-p-resumo" role="group" aria-label="Resumo dos simulados, provas e testes realizados">
  <div><b>${n}</b><span>${plural(n, 'realizado', 'realizados')}</span></div>
  <div><b>${q ? Math.round(a / q * 100) + '%' : '—'}</b><span>média</span></div>
  <div><b>${q}</b><span>${plural(q, 'questão', 'questões')}</span></div>
</div>`;
      // Último diagnóstico: as fragilidades são o ponto de partida do estudo.
      const diags = diagnosticos();
      if (diags.length) {
        const d = diags[diags.length - 1], an = analisar(d);
        const fracas = an.fracas.slice(0, 2).map(ar => `${esc(ar.nome)} (${ar.pct}%)`).join(', ');
        const quando = fmtData(dataDe(d));
        html += `<a class="tms-p-diag" href="simulados.html#diagnostico">
  <span class="k">🩺 Último diagnóstico${quando ? ' · ' + esc(quando) : ''}</span>
  <b>${an.pct == null ? '—' : an.pct + '%'}</b> de aproveitamento geral.
  ${fracas ? `Priorize: <b>${fracas}</b>.` : (an.areas.length ? `Nenhuma área abaixo de ${META}%.` : '')}
  <span class="go">Ver a análise por área →</span>
</a>`;
      } else {
        html += `<a class="tms-p-diag" href="simulados.html#diagnostico">
  <span class="k">🩺 Simulado diagnóstico</span>
  Ainda não mediu seu ponto de partida por área.
  <span class="go">Fazer o primeiro diagnóstico →</span>
</a>`;
      }
      html += '</div>';
      if (p.opts.agenda !== false) html += htmlAgenda(p, lista);
      html += `<div class="tms-sec-h"><h4 class="tms-sec-t">✓ Realizados</h4>${todos.length ? `<span class="tms-sec-n">${todos.length} ${plural(todos.length, 'resultado', 'resultados')}</span>` : ''}</div>`;
      if (!todos.length) {
        html += '<div class="tms-p-vazio">Nenhum simulado, prova ou teste realizado ainda.<br>Clique em <b>+ Registrar</b> pra lançar um resultado.</div>';
        if (lista.length) html += '<div class="tms-p-pe"><a class="tms-p-link" href="simulados.html">Ver tudo em Simulados →</a></div>';
      } else {
        const visiveis = todos.slice(0, p.limite);
        const resto = todos.length - visiveis.length;
        html += `<ul class="tms-p-lista" aria-label="Simulados, provas e testes realizados, dos mais recentes">${visiveis.map(itemPainel).join('')}</ul><div class="tms-p-pe">` +
          (resto > 0 ? `<button type="button" class="tms-p-mais" data-p="mais">Mostrar mais ${Math.min(resto, p.opts.max)}</button>` : '') +
          '<a class="tms-p-link" href="simulados.html">Ver tudo em Simulados →</a></div>';
      }
    }
    el.innerHTML = html + '</div>';

    if (foco) {
      let alvo = null;
      if (foco.link) alvo = el.querySelector(foco.link);
      else if (foco.p) alvo = el.querySelector(`[data-p="${foco.p}"]`);
      else if (foco.sid) alvo = [...el.querySelectorAll('button[data-sid]')].find(b => b.dataset.sid === foco.sid && b.dataset.act === foco.act) || null;
      // O mesmo registro mudou de lista (concluído, cancelado) ou saiu dela
      // (apagado): o foco vai para qualquer botão dele, senão ao vizinho.
      if (!alvo && foco.sid) alvo = el.querySelector(`button[data-sid="${window.CSS && window.CSS.escape ? window.CSS.escape(foco.sid) : foco.sid}"]`);
      if (!alvo && foco.pos >= 0 && foco.lista) {
        const itens = el.querySelectorAll(foco.lista);
        const vizinho = itens[Math.min(foco.pos, itens.length - 1)];
        alvo = vizinho ? vizinho.querySelector('button') : null;
      }
      if (!alvo) alvo = el.querySelector('.tms-p-link, .tms-p-diag, button');
      if (alvo) { try { alvo.focus({ preventScroll: true }); } catch (e) {} }
    }
  }
  function cliquePainel(p, e) {
    const b = e.target.closest ? e.target.closest('button[data-act], button[data-p]') : null;
    if (!b || !p.el.contains(b)) return;
    const focar = sel => {
      const alvo = p.el.querySelector(sel);
      if (alvo) { try { alvo.focus(); } catch (err) {} }
    };
    if (b.dataset.p === 'mais') {
      const antes = p.limite;
      p.limite += p.opts.max;
      desenharPainel(p);
      // O foco segue para o primeiro registro que acabou de aparecer.
      const novo = p.el.querySelectorAll('.tms-p-item')[antes];
      const btn = novo && novo.querySelector('button');
      if (btn) { try { btn.focus(); } catch (err) {} }
      return;
    }
    if (b.dataset.p === 'mais-ag') {
      const antes = p.limiteAg;
      p.limiteAg += p.opts.maxAgenda;
      desenharPainel(p);
      const novo = p.el.querySelectorAll('.tms-ag-lista:not(.tms-ag-canc) .tms-ag-item')[antes];
      const btn = novo && novo.querySelector('button');
      if (btn) { try { btn.focus(); } catch (err) {} }
      return;
    }
    if (b.dataset.p === 'canc') {
      p.verCanc = !p.verCanc;
      desenharPainel(p);
      if (p.verCanc) focar('.tms-ag-canc .tms-ag-item button');
      else focar('[data-p="canc"]');
      return;
    }
    const id = b.dataset.sid;
    // Registro apagado em outra aba ou aparelho com este painel ainda na tela.
    if (!get(id)) { desenharPainel(p); toast('Esse registro não existe mais — a lista foi atualizada.'); return; }
    const act = b.dataset.act;
    if (act === 'edit' || act === 'reabrir') abrir({ id });
    else if (act === 'concluir') abrir({ id, concluir: true });
    else if (act === 'cancelar') cancelar(id);
    else if (act === 'del') apagar(id);
  }
  function redesenharPaineis() {
    for (let i = paineis.length - 1; i >= 0; i--) {
      if (!document.contains(paineis[i].el)) paineis.splice(i, 1);
      else desenharPainel(paineis[i]);
    }
  }
  function painel(alvo, opts) {
    const el = typeof alvo === 'string' ? document.getElementById(alvo) : alvo;
    if (!el || !el.addEventListener) return null;
    let p = paineis.find(x => x.el === el);
    if (!p) {
      p = { el, opts: {}, limite: 0, limiteAg: 0, verCanc: false };
      paineis.push(p);
      el.setAttribute('data-tms-host', '');
      el.addEventListener('click', e => cliquePainel(p, e));
    }
    const o = Object.assign({ layout: 'coluna', max: 5 }, opts || {});
    o.max = Math.max(1, Math.round(Number(o.max)) || 5);
    o.maxAgenda = Math.max(1, Math.round(Number(o.maxAgenda)) || (o.layout === 'largo' ? 4 : 3));
    p.opts = o;
    p.limite = o.max;
    p.limiteAg = o.maxAgenda;
    ensureStyle();
    onChange(redesenharPaineis);
    desenharPainel(p);
    return { redesenhar: () => desenharPainel(p) };
  }
  // Só a agenda (agendados + cancelados), no formato largo — para quem já
  // desenha a própria lista de resultados (a página Simulados).
  const agenda = (alvo, opts) => painel(alvo, Object.assign({ layout: 'largo' }, opts || {}, { soAgenda: true }));

  if (document.head) ensureStyle();
  else document.addEventListener('DOMContentLoaded', ensureStyle);

  window.TrackerMedSimulados = {
    KEY, TODOS, TODOS_NOME, META, AMOSTRA_MIN, TIPOS, STATUS, NIVEIS, PLANO_ICON, AREAS_PADRAO,
    load, save, get, remover, restaurar, apagar, ordenar, tipoDe, dataDe, resumo, classificar, nivelDe,
    statusDe, realizado, realizados, agendados, cancelados, agendadosDoDia, rotuloAgendados, dataPlanejada, horaDe, atrasado,
    nReagendamentos, cancelar,
    TIPOS_ATIVIDADE, daSessao, gravarDaSessao, removerDaSessao, linhaAtividade, campoQuestoes, minDeTempo,
    planos, focoId, conteudosDoPlano, materiasDoPlano, nomePlano, iconePlano, nomeConteudo,
    analisar, diagnosticos, evolucao,
    abrir, fechar, aberto, onChange, painel, agenda,
    chipTipo, chipStatus, chipNivel, esc, norm, hoje, fmtData, fmtDataNum, fmtDataSemana, fmtRelativo, fmtTempo, plural, somarDias, diasEntre
  };
})();
