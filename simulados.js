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
  //   itens: [{ id?, agendadoId?, tipo, questoes, acertos, tempo: 'HH:MM' | '', nome?, finalidade?, detalhe? }]
  //   base:  { data: 'AAAA-MM-DD', materia, discId?, planoId?, conteudoId?, conteudoNome?, topicoId? }
  // `detalhe` null (ou ausente) = a atividade conta para o assunto da sessão:
  // o registro guarda discId/conteudoId/topicoId da sessão e segue ela quando
  // a sessão muda. Com detalhe, ele manda (e dá o nome, se não houver um).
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
    const ids = [], criados = [];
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
      if (!rec) { rec = { id: uid(), ts: agora, origem: 'historico' }; criados.push(rec); novos++; }
      const tipo = (TIPOS[it.tipo] && it.tipo !== 'diagnostico') ? it.tipo : 'simulado';
      const q = Math.max(0, Math.round(Number(it.questoes) || 0));
      const a = Math.min(q, Math.max(0, Math.round(Number(it.acertos) || 0)));
      if ('finalidade' in it) { if (FINALIDADES[it.finalidade]) rec.finalidade = it.finalidade; else delete rec.finalidade; }
      if ('detalhe' in it) { if (it.detalhe && Array.isArray(it.detalhe.materias)) rec.detalhe = it.detalhe; else delete rec.detalhe; }
      const det = rec.detalhe && Array.isArray(rec.detalhe.materias) ? rec.detalhe : null;
      Object.assign(rec, {
        tipo, questoes: q, acertos: a, tempo: tempoOk(it.tempo), data: base.data,
        materia: String(it.nome || '').trim() || (det ? autoNome(det, !det.materias.length) : '') || String(base.materia || '').trim() || TIPOS[tipo].label,
        sessaoBlocoId: blocoId
      });
      delete rec.areas;
      if (!rec.planoId && planoPadrao) { rec.planoId = planoPadrao; rec.planoNome = planoNomePadrao; }
      if (det) {
        const leg = legadoDoDetalhe(det, !det.materias.length);
        rec.conteudoId = leg.conteudoId; rec.conteudoNome = leg.conteudoNome;
      } else {
        // Segue o assunto da sessão (o que a sessão não diz fica como estava).
        if ('discId' in base) { if (base.discId) rec.discId = base.discId; else delete rec.discId; }
        if ('topicoId' in base) { if (base.topicoId) rec.topicoId = base.topicoId; else delete rec.topicoId; }
        if (base.conteudoId) { rec.conteudoId = base.conteudoId; rec.conteudoNome = base.conteudoNome || ''; }
        else if ('detalhe' in it && 'conteudoId' in base) { delete rec.conteudoId; rec.conteudoNome = ''; }
      }
      ids.push(rec.id);
    });
    // Os novos entram no topo na ordem em que foram lançados (a sessão os
    // mostra nessa ordem ao reabrir).
    if (criados.length) list.unshift.apply(list, criados);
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
    const fin = finalidadeDe(s);
    const rot = (opts && opts.nome === false) ? t.label : (s.materia && opts && opts.materia && norm(s.materia) !== norm(opts.materia) ? `${t.label} · ${s.materia}` : t.label);
    const partes = [`${t.icon} ${esc(rot)}${fin ? ` (${esc(FINALIDADES[fin].nome)})` : ''}`];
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

  // ---- assunto: matéria › conteúdo › subtema --------------------------------
  // Um simulado (ou bloco de questões, prova, teste) pode dizer o que caiu nele,
  // em árvore, no campo `detalhe`:
  //   { materias: [{ discId?, nome, questoes?, acertos?,
  //       conteudos: [{ conteudoId?, nome, questoes?, acertos?,
  //         subtemas: [{ topicoId?, nome, questoes?, acertos? }] }] }] }
  // Os ids são os do cadastro de Disciplinas (disciplina › conteúdo › tópico —
  // o "subtema"); o que foi digitado fora do cadastro fica só com o nome (e
  // casa com o cadastro pelo nome, se um dia ele for cadastrado). Os números
  // ficam só onde a aluna digitou: na leitura (`arvore`) cada nível soma os de
  // baixo e, quando sobra um único item sem número, ele herda o resto (simulado
  // de um subtema só herda o total). O total do registro (questoes/acertos)
  // continua sendo o ÚNICO número que Home, Dashboard e painéis somam — o
  // detalhe não entra nessas contas, então nada conta em dobro; as visões por
  // nível (`porAssunto`) somam cada nível separadamente.
  // Registro sem `detalhe` (os antigos e os do Histórico que seguem o assunto
  // da sessão) é lido pelos campos de sempre — discId, matéria, conteudoId,
  // topicoId, a revisão de onde veio — e nada é reescrito.
  const FINALIDADES = {
    fixacao: { label: 'Fixação', icon: '🎯', nome: 'fixação' },
    revisao: { label: 'Revisão', icon: '🔁', nome: 'revisão' }
  };
  // Questões feitas numa revisão são de revisão mesmo sem a marca.
  const finalidadeDe = s => (s && FINALIDADES[s.finalidade]) ? s.finalidade : (s && s.fromRevisao ? 'revisao' : null);
  function chipFinalidade(s) {
    const f = finalidadeDe(s);
    return f ? `<span class="tms-fin" title="Finalidade">${FINALIDADES[f].icon} ${esc(FINALIDADES[f].label)}</span>` : '';
  }
  const HIST_KEY = 'historicoEstudos';
  const contsDe = d => ((d && d.conteudos) || []).filter(c => c && c.id && c.nome);
  const topsDe = c => ((c && c.topicos) || []).filter(t => t && t.id && t.nome);
  // Inteiro >= 0 (número ou texto) ou null.
  function numOk(v) {
    if (v === '' || v == null) return null;
    const n = Number(String(v).replace(',', '.'));
    return (Number.isFinite(n) && n >= 0 && Math.floor(n) === n) ? n : null;
  }
  // O cadastro de Disciplinas de um plano, indexado. Guardado enquanto as
  // chaves de origem não mudam (a lista de simulados chama muitas vezes).
  let catMemo = { raw: null, porPlano: {} };
  function catalogo(planoId) {
    const raw = [lsGet(DISC_KEY), lsGet(SNAP_KEY), lsGet(PLANOS_KEY), focoId()].map(x => x || '').join('\u0001');
    if (raw !== catMemo.raw) catMemo = { raw, porPlano: {} };
    const k = planoId || '';
    if (catMemo.porPlano[k]) return catMemo.porPlano[k];
    const discs = disciplinasDoPlano(planoId || null).filter(d => d && d.nome);
    const p = planoId ? planos().find(x => x.id === planoId) : (focoId() ? planos().find(x => x.id === focoId()) : null);
    const avulsas = ((p && p.materias) || []).filter(m => m && !discs.some(d => norm(d.nome) === norm(m)));
    const cat = { discs, avulsas, discPorId: {}, discPorNome: {}, contPorId: {}, contPorNome: {} };
    discs.forEach(d => {
      if (d.id) cat.discPorId[d.id] = d;
      if (!cat.discPorNome[norm(d.nome)]) cat.discPorNome[norm(d.nome)] = d;
      contsDe(d).forEach(c => {
        cat.contPorId[c.id] = { d, c };
        const kn = norm(c.nome);
        cat.contPorNome[kn] = cat.contPorNome[kn] ? 'varios' : { d, c };
      });
    });
    return (catMemo.porPlano[k] = cat);
  }
  // Disciplina por id ou nome: no plano do registro e, se não achar, no
  // cadastro em uso (uma disciplina criada depois que o plano foi arquivado).
  function acharDisc(cat, discId, nome) {
    const viva = catalogo(null);
    if (discId && (cat.discPorId[discId] || viva.discPorId[discId])) return cat.discPorId[discId] || viva.discPorId[discId];
    const n = norm(nome);
    return n ? (cat.discPorNome[n] || viva.discPorNome[n] || null) : null;
  }
  // "Cardiologia — SCA" (rótulo do Histórico) → { c, t } no cadastro da disciplina.
  function acharConteudoPorTexto(d, texto) {
    const alvo = norm(texto);
    if (!d || !alvo) return null;
    const lista = contsDe(d);
    for (const c of lista) {
      for (const t of topsDe(c)) {
        if (alvo === norm(c.nome + ' — ' + t.nome) || alvo === norm(t.nome)) return { c, t };
      }
      if (alvo === norm(c.nome)) return { c, t: null };
    }
    return null;
  }
  // Entrada do feed (historicoEstudos) de uma revisão — com o conteúdo do pai
  // quando a filha agendada não guarda o dela.
  function feedRevisao(id) {
    const h = jparse(lsGet(HIST_KEY), []);
    if (!Array.isArray(h)) return null;
    const r = h.find(x => x && x.id === id);
    if (!r) return null;
    if ((r.conteudoId || r.conteudo) || !r.parentId) return r;
    const pai = h.find(x => x && x.id === r.parentId);
    return pai ? Object.assign({}, pai, { discId: r.discId || pai.discId, materia: r.materia || pai.materia }) : r;
  }
  // O assunto de um registro sem `detalhe`, lido dos campos de sempre. Devolve
  // um detalhe sem números (o total do registro desce sozinho, pela herança) ou
  // null quando não dá pra saber a matéria (ex.: "Simulado geral", "ENARE").
  function detalheLegado(rec, cat) {
    if (!rec) return null;
    cat = cat || catalogo(rec.planoId);
    let discId = rec.discId || null, matNome = '', conteudoId = null, topicoId = rec.topicoId || null, contTexto = '';
    if (rec.fromRevisao && rec.revHistId) {
      const r = feedRevisao(rec.revHistId);
      if (r) { discId = discId || r.discId || null; matNome = r.materia || ''; conteudoId = r.conteudoId || null; topicoId = topicoId || r.topicoId || null; contTexto = r.conteudo || ''; }
    }
    const cid = String(rec.conteudoId || '');
    if (cid && cid !== TODOS) { if (cid.indexOf('mat:') === 0) matNome = cid.slice(4); else conteudoId = cid; }
    if (!contTexto && cid !== TODOS && rec.conteudoNome) contTexto = rec.conteudoNome;
    let d = acharDisc(cat, discId, '');
    let cc = null, tt = null;
    if (conteudoId) {
      const hit = cat.contPorId[conteudoId] || catalogo(null).contPorId[conteudoId];
      if (hit) { cc = hit.c; if (!d) d = hit.d; }
    }
    if (!d) d = acharDisc(cat, null, matNome || rec.materia);
    let nomeMat = d ? d.nome : '';
    if (!d) {
      const alvo = norm(matNome || rec.materia);
      const av = cat.avulsas.find(m => norm(m) === alvo);
      if (av) nomeMat = av;
      else if (matNome) nomeMat = matNome;
      else {
        // Registro antigo com o nome de um conteúdo no lugar da matéria
        // ("Cardiologia"): casa com o conteúdo, se ele for único no cadastro.
        const hit = cat.contPorNome[alvo];
        if (hit && hit !== 'varios') { d = hit.d; cc = hit.c; nomeMat = d.nome; }
      }
    }
    if (!nomeMat) return null;
    if (!cc && d && contTexto) { const m = acharConteudoPorTexto(d, contTexto); if (m) { cc = m.c; if (m.t && !topicoId) topicoId = m.t.id; } }
    if (cc && topicoId) tt = topsDe(cc).find(t => t.id === topicoId) || null;
    let conteudos = [];
    if (cc) conteudos = [{ conteudoId: cc.id, nome: cc.nome, subtemas: tt ? [{ topicoId: tt.id, nome: tt.nome }] : [] }];
    else if (conteudoId && contTexto) {
      // Conteúdo que saiu do cadastro: fica com o nome guardado.
      const nome = String(contTexto).split(' — ')[0].trim();
      if (nome) conteudos = [{ conteudoId, nome, subtemas: [] }];
    }
    return { materias: [{ discId: d ? d.id : null, nome: nomeMat, conteudos }] };
  }
  // Assinatura do que caiu (ids ou nomes + números): compara o editor com o que
  // um registro antigo já dizia, pra não gravar um detalhe igual ao legado.
  function chaveDetalhe(det) {
    const k = x => (x.discId || x.conteudoId || x.topicoId || norm(x.nome)) + '=' + (numOk(x.questoes) == null ? '' : x.questoes + '/' + x.acertos);
    return JSON.stringify(((det && det.materias) || []).map(m => [k(m), (m.conteudos || []).map(c => [k(c), (c.subtemas || []).map(k)])]));
  }
  // Soma do que foi digitado num detalhe (como o editor mostra no total).
  function somaDetalhe(det, cat) {
    const r = fecharArvore({ tq: null, ta: null, kids: resolverDetalhe(det, cat || catalogo(null)) });
    const com = r.kids.filter(k => k.digitado || k.somado);
    return { q: com.reduce((s, k) => s + k.q, 0), a: com.reduce((s, k) => s + k.a, 0), temNum: com.length > 0 };
  }
  // Árvore de trabalho (nós com tq/ta digitados e kids), já ligada ao cadastro:
  // ids que existem ganham o nome atual; nomes digitados que batem com o
  // cadastro ganham o id.
  function resolverDetalhe(det, cat) {
    const par = (q, a) => { const tq = numOk(q), ta = numOk(a); return (tq != null && ta != null) ? { tq, ta: Math.min(ta, tq) } : { tq: null, ta: null }; };
    const mats = [];
    ((det && det.materias) || []).forEach(m => {
      if (!m) return;
      const d = acharDisc(cat, m.discId, m.nome);
      const nome = (d && d.nome) || String(m.nome || '').trim();
      if (!nome) return;
      const lc = contsDe(d), conts = [];
      (m.conteudos || []).forEach(c => {
        if (!c) return;
        let cc = c.conteudoId ? lc.find(x => x.id === c.conteudoId) : null;
        if (!cc && c.nome) cc = lc.find(x => norm(x.nome) === norm(c.nome)) || null;
        const cn = (cc && cc.nome) || String(c.nome || '').trim();
        if (!cn) return;
        const lt = topsDe(cc), subs = [];
        (c.subtemas || []).forEach(s => {
          if (!s) return;
          let t = s.topicoId ? lt.find(x => x.id === s.topicoId) : null;
          if (!t && s.nome) t = lt.find(x => norm(x.nome) === norm(s.nome)) || null;
          const sn = (t && t.nome) || String(s.nome || '').trim();
          if (sn) subs.push(Object.assign({ nivel: 3, topicoId: t ? t.id : (s.topicoId || null), nome: sn, kids: [] }, par(s.questoes, s.acertos)));
        });
        conts.push(Object.assign({ nivel: 2, conteudoId: cc ? cc.id : (c.conteudoId || null), nome: cn, kids: subs }, par(c.questoes, c.acertos)));
      });
      mats.push(Object.assign({ nivel: 1, discId: d ? d.id : (m.discId || null), nome, kids: conts }, par(m.questoes, m.acertos)));
    });
    return mats;
  }
  // De baixo pra cima: número digitado vale; sem ele, a soma dos filhos com número.
  function calcularNo(n) {
    const kids = n.kids || [];
    kids.forEach(calcularNo);
    const com = kids.filter(k => k.q != null);
    const sq = com.reduce((s, k) => s + k.q, 0), sa = com.reduce((s, k) => s + k.a, 0);
    n.digitado = n.tq != null;
    if (n.digitado) { n.q = n.tq; n.a = n.ta; }
    else if (com.length) { n.q = sq; n.a = sa; }
    else { n.q = null; n.a = null; }
    n.somado = !n.digitado && n.q != null;
    n.inferido = false;
  }
  // De cima pra baixo: o filho único fica com tudo o que é do pai (se a matéria
  // é uma só, as 30 questões são dela, mesmo que só 25 estejam detalhadas); com
  // vários filhos, o único sem número herda o que sobrou.
  function inferirNo(n) {
    const kids = n.kids || [];
    if (n.q != null && kids.length === 1 && !kids[0].digitado && (kids[0].q == null || kids[0].q < n.q)) {
      const k = kids[0], kq = k.q || 0, ka = k.a || 0;
      if (n.q - kq >= 0 && n.a - ka >= 0 && n.a - ka <= n.q - kq) { k.q = n.q; k.a = n.a; k.inferido = true; }
    } else if (n.q != null && kids.length) {
      const sem = kids.filter(k => k.q == null);
      if (sem.length === 1) {
        const com = kids.filter(k => k.q != null);
        const rq = n.q - com.reduce((s, k) => s + k.q, 0), ra = n.a - com.reduce((s, k) => s + k.a, 0);
        if (rq > 0 && ra >= 0 && ra <= rq) { sem[0].q = rq; sem[0].a = ra; sem[0].inferido = true; }
      }
    }
    kids.forEach(k => {
      if (k.q != null) {
        const sq = (k.kids || []).reduce((s, x) => s + (x.q != null ? x.q : 0), 0);
        k.resto = Math.max(0, k.q - sq);
      }
      inferirNo(k);
    });
  }
  function fecharArvore(raiz) {
    calcularNo(raiz);
    inferirNo(raiz);
    const passar = n => { n.pct = n.q > 0 ? Math.round(n.a / n.q * 100) : null; n.e = n.q != null ? n.q - n.a : null; (n.kids || []).forEach(passar); };
    passar(raiz);
    return raiz;
  }
  // A árvore de um registro, com os números de cada nível:
  //   { q, a, e, pct, materias: [{ nivel, discId, nome, q, a, e, pct, digitado,
  //     somado, inferido, resto, kids: [conteúdos → kids: subtemas] }],
  //     explicito, geral, folhas, comNumeros }
  // `q` de um nó é null quando ele caiu mas não tem número (nem herdado).
  function arvore(rec, cat) {
    cat = cat || catalogo(rec && rec.planoId);
    const r = resumo(rec);
    const explicito = !!(rec && rec.detalhe && Array.isArray(rec.detalhe.materias));
    const det = explicito ? rec.detalhe : detalheLegado(rec, cat);
    const mats = det ? resolverDetalhe(det, cat) : [];
    const raiz = fecharArvore({ tq: r.q > 0 ? r.q : null, ta: r.q > 0 ? r.a : null, kids: mats });
    let folhas = 0, ramos = 0;
    const contar = n => { const k = n.kids || []; if (k.length > 1) ramos++; if (!k.length) folhas++; k.forEach(contar); };
    mats.forEach(contar);
    const comNumeros = mats.some(function tem(n) { return n.digitado || (n.kids || []).some(tem); });
    return {
      q: r.q, a: r.a, e: r.e, pct: r.pct, materias: mats, explicito,
      geral: !mats.length && rec && rec.conteudoId === TODOS,
      folhas, ramificada: mats.length > 1 || ramos > 0, comNumeros
    };
  }
  // Nós mais fundos com número (o "onde errei" de um simulado ou do período).
  function pontosDe(nos, caminho, out) {
    out = out || [];
    (nos || []).forEach(n => {
      const cam = (caminho || []).concat([n.nome]);
      const filhosNum = (n.kids || []).filter(k => k.q != null && k.q > 0);
      if (n.q != null && n.q > 0 && !filhosNum.length) out.push(Object.assign({}, n, { caminho: cam, orig: n }));
      pontosDe(n.kids, cam, out);
    });
    return out;
  }
  // Texto curto do assunto: "Clínica Médica › Infectologia › Arboviroses" ou
  // "Clínica Médica · Infectologia, Cardiologia · 5 subtemas".
  function rotuloAssunto(rec, arv) {
    arv = arv || arvore(rec);
    const ms = arv.materias;
    if (!ms.length) return arv.geral ? TODOS_NOME : '';
    if (!arv.ramificada) {
      const partes = [];
      let n = ms[0];
      while (n) { partes.push(n.nome); n = (n.kids || [])[0]; }
      return partes.join(' › ');
    }
    const nConts = ms.reduce((s, m) => s + m.kids.length, 0);
    const nSubs = ms.reduce((s, m) => s + m.kids.reduce((t, c) => t + c.kids.length, 0), 0);
    const partes = [ms.length === 1 ? ms[0].nome : listaNomes(ms.map(m => m.nome))];
    if (ms.length === 1 && nConts && nConts <= 3) partes.push(ms[0].kids.map(c => c.nome).join(', '));
    else if (nConts) partes.push(`${nConts} ${plural(nConts, 'conteúdo', 'conteúdos')}`);
    if (nSubs) partes.push(`${nSubs} ${plural(nSubs, 'subtema', 'subtemas')}`);
    return partes.join(' · ');
  }
  function listaNomes(nomes) {
    if (nomes.length <= 1) return nomes[0] || '';
    if (nomes.length === 2) return nomes[0] + ' e ' + nomes[1];
    return nomes[0] + ', ' + nomes[1] + ' e mais ' + (nomes.length - 2);
  }
  // Nome automático de um registro sem nome: a matéria (ou as matérias).
  function autoNome(det, geral) {
    const ms = ((det && det.materias) || []).map(m => String((m && m.nome) || '').trim()).filter(Boolean);
    if (ms.length) return listaNomes(ms);
    return geral ? 'Simulado geral' : '';
  }
  // conteudoId/conteudoNome de sempre a partir do detalhe: um conteúdo só, ou
  // "Todos os conteúdos" no simulado geral.
  function legadoDoDetalhe(det, geral) {
    if (geral) return { conteudoId: TODOS, conteudoNome: TODOS_NOME };
    const ms = (det && det.materias) || [];
    if (ms.length === 1 && (ms[0].conteudos || []).length === 1) {
      const c = ms[0].conteudos[0];
      return { conteudoId: c.conteudoId || null, conteudoNome: c.nome || '' };
    }
    return { conteudoId: null, conteudoNome: '' };
  }
  const corPct = p => p == null ? '' : p < 50 ? 'low' : p < META ? 'mid' : '';
  // As linhas "Geral → matéria → conteúdo → subtema" de um registro (a lista
  // da página Simulados abre isto). O ponto com mais erros ganha a marca.
  function htmlArvore(rec, arv) {
    arv = arv || arvore(rec);
    const pts = pontosDe(arv.materias).filter(p => p.e > 0);
    const pior = pts.length > 1 ? pts.slice().sort((x, y) => y.e - x.e || x.pct - y.pct)[0] : null;
    const linha = (n, nivel, nome) => {
      const tem = n.q != null && n.q > 0;
      const c = tem ? corPct(n.pct) : '';
      let tag = '';
      if (pior && n === pior.orig) tag = `<span class="tms-tr-tag err">◀ mais erros (${n.e})</span>`;
      else if (!tem) tag = '<span class="tms-tr-tag">caiu, sem números</span>';
      else if (n.inferido) tag = '<span class="tms-tr-tag" title="Calculado: é o que sobra do nível de cima">pelo que sobrou</span>';
      return `<div class="tms-tr n${nivel}"><span class="nm" title="${esc(nome)}">${esc(nome)}</span>` +
        `<span class="qa">${tem ? `${n.a}/${n.q}` : '—'}</span>` +
        `<span class="bar" aria-hidden="true"><i class="${c}" style="width:${tem ? Math.min(100, n.pct) : 0}%"></i></span>` +
        `<span class="p ${c}">${tem ? n.pct + '%' : '—'}</span>${tag || '<span></span>'}</div>`;
    };
    let h = linha({ q: arv.q, a: arv.a, pct: arv.pct, e: arv.e }, 0, 'Geral');
    const desce = (nos, nivel) => nos.forEach(n => {
      h += linha(n, nivel, nivel === 2 ? '📖 ' + n.nome : n.nome);
      desce(n.kids || [], nivel + 1);
    });
    desce(arv.materias, 1);
    const semMat = arv.q - arv.materias.reduce((s, m) => s + (m.q || 0), 0);
    if (arv.materias.some(m => m.q != null) && semMat > 0) h += `<div class="tms-tr-nota">+ ${semMat} ${plural(semMat, 'questão', 'questões')} sem matéria definida.</div>`;
    return `<div class="tms-arv">${h}</div>`;
  }
  // Soma do período por matéria › conteúdo › subtema. Cada nível é somado à
  // parte, a partir dos números daquele nível em cada registro — então um
  // simulado de 40 questões detalhado em 5 subtemas soma 40 na matéria, 40 nos
  // conteúdos e 40 nos subtemas, e nunca 80 em lugar nenhum.
  //   porAssunto(registros) → { q, a, e, pct, n, qSemMateria, materias: [nó],
  //     pontos: [nó com caminho], piores, pequenos, forte }
  //   nó: { chave, nome, nivel, q, a, e, pct, nivel, n (registros com número),
  //         cobertos (sem número), tipos: {simulado: 2, …}, resto, kids }
  function porAssunto(list) {
    const out = { q: 0, a: 0, n: 0, qSemMateria: 0 };
    const raiz = new Map();
    const chaveDe = (n) => n.nivel === 1 ? (n.discId ? 'd:' + n.discId : 'n:' + norm(n.nome))
      : n.nivel === 2 ? (n.conteudoId ? 'c:' + n.conteudoId : 'n:' + norm(n.nome))
      : (n.topicoId ? 't:' + n.topicoId : 'n:' + norm(n.nome));
    const juntar = (mapa, n, rec) => {
      const k = chaveDe(n);
      if (!mapa.has(k)) mapa.set(k, { chave: k, nome: n.nome, nivel: n.nivel, q: 0, a: 0, ids: new Set(), cob: new Set(), tipos: {}, resto: 0, mapa: new Map() });
      const g = mapa.get(k);
      if (n.q != null && n.q > 0) {
        g.q += n.q; g.a += n.a;
        if (!g.ids.has(rec.id)) { g.ids.add(rec.id); const t = tipoDe(rec); g.tipos[t] = (g.tipos[t] || 0) + 1; }
        g.resto += n.resto || 0;
      } else g.cob.add(rec.id);
      (n.kids || []).forEach(k2 => juntar(g.mapa, k2, rec));
    };
    (list || []).forEach(rec => {
      if (!rec || !realizado(rec) || tipoDe(rec) === 'diagnostico') return;
      const arv = arvore(rec);
      if (!(arv.q > 0)) return;
      out.q += arv.q; out.a += arv.a; out.n++;
      out.qSemMateria += Math.max(0, arv.q - arv.materias.reduce((s, m) => s + (m.q || 0), 0));
      arv.materias.forEach(m => juntar(raiz, m, rec));
    });
    const fechar = mapa => [...mapa.values()].map(g => {
      const kids = fechar(g.mapa);
      const tem = g.q > 0;
      const pct = tem ? Math.round(g.a / g.q * 100) : null;
      const nRec = g.ids.size;
      return {
        chave: g.chave, nome: g.nome, nivel: g.nivel, q: g.q, a: g.a, e: g.q - g.a, pct,
        n: nRec, cobertos: [...g.cob].filter(id => !g.ids.has(id)).length, tipos: g.tipos,
        resto: g.resto, nivelLabel: nivelDe(pct), amostraPequena: tem && g.q < AMOSTRA_MIN, kids
      };
    }).sort((x, y) => (x.q > 0 ? 0 : 1) - (y.q > 0 ? 0 : 1) ||
      (x.q > 0 && y.q > 0 ? (x.a / x.q) - (y.a / y.q) : 0) || y.e - x.e || x.nome.localeCompare(y.nome, 'pt-BR'));
    out.materias = fechar(raiz);
    out.e = out.q - out.a;
    out.pct = out.q > 0 ? Math.round(out.a / out.q * 100) : null;
    out.pontos = pontosDe(out.materias).sort((x, y) => (x.a / x.q) - (y.a / y.q) || y.e - x.e);
    out.piores = out.pontos.filter(p => p.q >= AMOSTRA_MIN && p.pct < META);
    out.pequenos = out.pontos.filter(p => p.q < AMOSTRA_MIN && p.pct < META);
    const fortes = out.pontos.filter(p => p.q >= AMOSTRA_MIN).sort((x, y) => (y.a / y.q) - (x.a / x.q) || y.q - x.q);
    out.forte = fortes[0] || null;
    return out;
  }
  // "2 simulados", "1 bloco de questões", "3 registros" (tipos misturados).
  function rotuloTipos(tipos) {
    const ks = Object.keys(tipos || {});
    const n = ks.reduce((s, k) => s + tipos[k], 0);
    if (!n) return '';
    if (ks.length === 1) { const t = TIPOS[ks[0]] || TIPOS.simulado; return `${n} ${n === 1 ? t.nome : t.nomes}`; }
    return `${n} registros`;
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
}.tms-fin { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; padding: 3px 8px; border-radius: 999px; border: 1px solid var(--cobalt); color: var(--cobalt); background: transparent; white-space: nowrap; }
[data-theme="dark"] .tms-fin { border-color: var(--acid); color: var(--acid); }
.tmd-fin { display: flex; gap: 6px; flex-wrap: wrap; }
.tmd-fin button { padding: 7px 14px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface-soft); color: var(--text-soft); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; transition: border-color .15s, background-color .15s, color .15s; }
.tmd-fin button:hover:not(.active) { border-color: var(--cobalt); color: var(--cobalt); }
.tmd-fin button.active { background: var(--cobalt); border-color: var(--cobalt); color: #fff; }
.tmd-fin button:focus-visible { outline: 2px solid var(--cobalt); outline-offset: 2px; }
.tmd-wrap { min-width: 0; }
.tmd-top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
.tmd-top .tms-lbl { margin: 0; }
.tmd-seg { display: inline-flex; border: 1px solid var(--border); border-radius: 999px; overflow: hidden; margin-left: auto; }
.tmd-seg button { padding: 5px 12px; border: 0; background: var(--surface-soft); color: var(--text-soft); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.tmd-seg button.active { background: var(--cobalt); color: #fff; }
.tmd-seg button:focus-visible { outline: 2px solid var(--cobalt); outline-offset: -2px; }
.tmd { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); padding: 6px 12px 10px; min-width: 0; container: tmd / inline-size; }
/* Caixa estreita (atividade do Histórico no celular): o nome ocupa a linha e
   os números vão pra linha de baixo. */
@container tmd (max-width: 400px) {
  .tmd-head, .tmd-row { grid-template-columns: minmax(0, 1fr) 54px 54px 40px 22px; gap: 4px 6px; }
  .tmd-head span:first-child { display: none; }
  .tmd-head span:nth-child(2) { grid-column: 2; }
  .tmd-head span:nth-child(3) { grid-column: 3; }
  .tmd-head span:nth-child(4) { grid-column: 4; }
  .tmd-row > .nm, .tmd-row > .tmd-mat-sel, .tmd-row > .tmd-mat-nome { grid-column: 1 / 5; grid-row: 1; }
  .tmd-row > .tmd-rm { grid-column: 5; grid-row: 1; }
  .tmd-row > .tmd-q { grid-column: 2; grid-row: 2; }
  .tmd-row > .tmd-a { grid-column: 3; grid-row: 2; }
  .tmd-row > .tmd-pct { grid-column: 4; grid-row: 2; }
  .tmd-row.n2 .nm, .tmd-chips.n2 { padding-left: 8px; }
  .tmd-row.n3 .nm, .tmd-chips.n3 { padding-left: 16px; }
  .tmd-row { padding: 6px 0; }
  .tmd.sem-num .tmd-row > .nm, .tmd.sem-num .tmd-row > .tmd-mat-sel, .tmd.sem-num .tmd-row > .tmd-mat-nome { grid-column: 1; }
  .tmd.sem-num .tmd-row > .tmd-rm { grid-column: 2; }
}
.tmd-head, .tmd-row { display: grid; grid-template-columns: minmax(0, 1fr) 64px 64px 46px 26px; gap: 8px; align-items: center; }
.tmd.sem-num .tmd-row { grid-template-columns: minmax(0, 1fr) 26px; }
.tmd-head { font-size: 10px; letter-spacing: .1em; text-transform: uppercase; font-weight: 700; color: var(--text-mute); padding: 6px 0 4px; border-bottom: 1px solid var(--border); margin-bottom: 4px; }
.tmd-head span:nth-child(n+2) { text-align: center; }
.tmd-mat + .tmd-mat { border-top: 1px dashed var(--border); margin-top: 4px; padding-top: 4px; }
.tmd-row { padding: 4px 0; }
.tmd-row .nm { font-size: 13.5px; color: var(--text); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tmd-row.n2 .nm { padding-left: 18px; font-weight: 600; }
.tmd-row.n3 .nm { padding-left: 40px; color: var(--text-soft); }
.tmd-box-in, .tmd .tmd-row select, .tmd .tmd-row input[type="text"] { width: 100%; min-width: 0; padding: 7px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); color: var(--text); font: inherit; font-size: 13.5px; font-weight: 700; }
.tmd .tmd-row input[type="number"] { width: 100%; min-width: 0; padding: 6px 4px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); color: var(--text); font: inherit; font-size: 13.5px; text-align: center; font-variant-numeric: tabular-nums; }
.tmd .tmd-row input.auto { background: transparent; border-style: dashed; }
.tmd .tmd-row input.auto::placeholder { color: var(--text-mute); opacity: 1; }
.tmd .tmd-row input:focus, .tmd .tmd-row select:focus, .tmd-outro:focus { outline: none; border-color: var(--cobalt); box-shadow: var(--ring, 0 0 0 3px rgba(194,37,92,.3)); }
.tmd-row.invalida input[type="number"] { border-color: var(--tms-crit); border-style: solid; }
.tmd-pct { font-size: 13px; font-weight: 700; text-align: right; color: var(--text); font-variant-numeric: tabular-nums; }
.tmd-pct.low { color: var(--tms-crit); }
.tmd-pct.mid { color: var(--tms-warn); }
.tmd-rm { width: 26px; height: 26px; border: 0; background: transparent; color: var(--text-mute); font-size: 17px; line-height: 1; cursor: pointer; border-radius: 6px; }
.tmd-rm:hover { color: var(--tms-crit); background: var(--surface-soft); }
.tmd-chips { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; padding: 2px 0 6px; }
.tmd-chips.n3 { padding-left: 40px; }
.tmd-chips small { font-size: 10.5px; letter-spacing: .08em; text-transform: uppercase; font-weight: 700; color: var(--text-mute); margin-right: 2px; }
.tmd-chip { font: inherit; font-weight: 600; font-size: 11.5px; padding: 4px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface-soft); color: var(--text-soft); cursor: pointer; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tmd-chip:hover:not(.on) { border-color: var(--cobalt); color: var(--cobalt); }
.tmd-chip.on { background: color-mix(in srgb, var(--cobalt) 12%, var(--surface)); border-color: var(--cobalt); color: var(--cobalt); }
.tmd-chip.on::before { content: '✓ '; }
.tmd-chip.add { border-style: dashed; color: var(--cobalt); background: transparent; }
.tmd-chip:focus-visible, .tmd-add:focus-visible, .tmd-rm:focus-visible { outline: 2px solid var(--cobalt); outline-offset: 2px; }
.tmd-outro { width: 190px; max-width: 100%; padding: 4px 10px; border: 1px solid var(--cobalt); border-radius: 999px; background: var(--surface); color: var(--text); font: inherit; font-size: 12px; }
.tmd-add { margin: 6px 0 2px; padding: 7px 12px; border: 1px dashed var(--cobalt); border-radius: 999px; background: transparent; color: var(--cobalt); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
.tmd-add:hover { background: var(--surface-soft); }
.tmd-nota { font-size: 11.5px; color: var(--text-mute); margin-top: 8px; line-height: 1.45; }
.tmd-nota b { color: var(--text-soft); }
.tmd-vazio { display: flex; flex-direction: column; gap: 8px; padding: 8px 0 2px; font-size: 12.5px; color: var(--text-mute); line-height: 1.45; }
.tmd-vazio-bts { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.tmd-vazio-bts .tmd-add { margin: 0; }
[data-theme="dark"] .tmd-chip.on, [data-theme="dark"] .tmd-chip.add, [data-theme="dark"] .tmd-add { color: var(--acid); border-color: var(--acid); }
[data-theme="dark"] .tmd-chip.on { background: color-mix(in srgb, var(--acid) 14%, var(--surface)); }
.tms-box input.tms-auto, .tms-at input.tms-auto { background: transparent; border-style: dashed; color: var(--text-mute); }
.tms-at-fin { display: flex; gap: 6px; flex-wrap: wrap; margin: -2px 0 10px; }
.tms-at-fin button { padding: 5px 11px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface-soft); color: var(--text-soft); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.tms-at-fin button:hover:not(.active) { border-color: var(--cobalt); color: var(--cobalt); }
.tms-at-fin button.active { background: var(--cobalt); border-color: var(--cobalt); color: #fff; }
.tms-at-cov { font-size: 12px; color: var(--text-soft); margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: var(--surface-soft); line-height: 1.5; }
.tms-at-cov:empty { display: none; }
.tms-at-cov b { color: var(--text); font-weight: 600; }
.tms-at-cov button { border: 0; background: none; padding: 0; margin-left: 8px; color: var(--cobalt); font: inherit; font-weight: 700; cursor: pointer; text-decoration: underline; text-decoration-color: transparent; }
.tms-at-cov button:hover { text-decoration-color: currentColor; }
[data-theme="dark"] .tms-at-cov button { color: var(--acid); }
.tms-at-ed { margin-top: 8px; }
.tms-at .tmd-head span:first-child { font-size: 0; }
.tms-at .tmd-head span:first-child::after { content: 'Assunto'; font-size: 10px; }
.tms-at-ed[hidden] { display: none; }
.tms-arv { margin-top: 4px; min-width: 0; }
.tms-tr { display: grid; grid-template-columns: minmax(0, 1.3fr) 64px minmax(60px, 1fr) 48px minmax(0, 150px); gap: 12px; align-items: center; padding: 5px 0; font-size: 13.5px; color: var(--text); }
.tms-tr .nm { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tms-tr.n0 .nm { font-weight: 700; text-transform: uppercase; letter-spacing: .08em; font-size: 11.5px; }
.tms-tr.n1 .nm { font-weight: 700; }
.tms-tr.n2 .nm { padding-left: 18px; font-weight: 600; }
.tms-tr.n3 .nm { padding-left: 40px; color: var(--text-soft); }
.tms-tr.n3 .nm::before { content: '↳ '; color: var(--text-mute); }
.tms-tr .qa { color: var(--text-mute); font-size: 12.5px; text-align: right; font-variant-numeric: tabular-nums; }
.tms-tr .bar { height: 7px; border-radius: 99px; background: var(--surface-soft); overflow: hidden; border: 1px solid var(--border); }
.tms-tr .bar i { display: block; height: 100%; background: linear-gradient(90deg, var(--cobalt), #8B5CF6); }
.tms-tr .bar i.low { background: var(--tms-crit); }
.tms-tr .bar i.mid { background: var(--tms-warn); }
.tms-tr .p { font-weight: 700; text-align: right; font-variant-numeric: tabular-nums; }
.tms-tr .p.low { color: var(--tms-crit); }
.tms-tr .p.mid { color: var(--tms-warn); }
.tms-tr-tag { font-size: 11.5px; color: var(--text-mute); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tms-tr-tag.err { color: var(--tms-crit); font-weight: 700; }
.tms-tr-nota { font-size: 11.5px; color: var(--text-mute); padding-top: 4px; }
@media (max-width: 600px) {
  .tmd { padding: 6px 8px 10px; }
  .tmd-head, .tmd-row { grid-template-columns: minmax(0, 1fr) 50px 50px 38px 24px; gap: 5px; }
  .tmd.sem-num .tmd-row { grid-template-columns: minmax(0, 1fr) 24px; }
  .tmd-head span:first-child { font-size: 0; }
  .tmd-head span:first-child::after { content: 'Assunto'; font-size: 10px; }
  .tmd-head { letter-spacing: .04em; }
  .tmd-head span:nth-child(2), .tmd-head span:nth-child(3) { font-size: 0; }
  .tmd-head span:nth-child(2)::after { content: 'Quest.'; font-size: 10px; }
  .tmd-head span:nth-child(3)::after { content: 'Acert.'; font-size: 10px; }
  .tmd-row.n2 .nm { padding-left: 8px; }
  .tmd-row.n3 .nm { padding-left: 16px; }
  .tmd-chips.n3 { padding-left: 16px; }
  .tmd .tmd-row input[type="number"] { padding: 6px 2px; font-size: 13px; }
  .tmd-pct { font-size: 12px; }
  .tms-tr { grid-template-columns: minmax(0, 1fr) 52px 40px; gap: 8px; }
  .tms-tr .bar, .tms-tr > span:last-child { display: none; }
  .tms-tr.n2 .nm { padding-left: 10px; }
  .tms-tr.n3 .nm { padding-left: 20px; }
}
`;
  function ensureStyle() {
    if (document.getElementById('tmsStyle')) return;
    const st = document.createElement('style');
    st.id = 'tmsStyle';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  // ---- editor "O que caiu e como você foi" ------------------------------------
  // A árvore matéria › conteúdo › subtema de um registro, com questões e acertos
  // opcionais em cada linha. Os conteúdos e subtemas vêm do cadastro de
  // Disciplinas (chips); "+ outro" aceita um nome fora do cadastro, que fica só
  // no registro. Os níveis de cima mostram a soma dos de baixo (tracejada) até
  // a aluna digitar um número neles. Usado pelo modal de registro e pelas
  // atividades do Histórico.
  //   const ed = editorAssunto(elOuId, { planoId: () => id, comGeral, total: () => ({q,a}) | null, aoMudar(somas) })
  //   ed.definir(detalhe | null, { numeros: true, geral: false, cobertura: false })
  //   ed.ler()   → { detalhe | null, geral, somas: { q, a, temNum } } ou { erro, el }
  //   ed.somas() · ed.piores() · ed.resumo() · ed.render() · ed.setCobertura(bool) · ed.vazio()
  let edSeq = 0;
  function editorAssunto(alvo, opts) {
    ensureStyle();
    const host = typeof alvo === 'string' ? document.getElementById(alvo) : alvo;
    if (!host) return null;
    opts = Object.assign({ comToggle: true, comGeral: false, planoId: () => focoId() }, opts || {});
    const pref = 'tmd' + (++edSeq);
    const st = { mats: [], numeros: true, geral: false, cobertura: false, memo: {}, calc: null, abertoOutro: null };
    let seq = 0;
    const nu = () => pref + '-' + (++seq);
    const cat = () => catalogo((opts.planoId && opts.planoId()) || null);
    host.classList.add('tmd-wrap');
    const mostraNum = () => st.numeros && !st.cobertura;

    // ---- estado ↔ detalhe
    const paraEstado = det => ((det && det.materias) || []).filter(m => m && (m.nome || m.discId)).map(m => ({
      u: nu(), discId: m.discId || null, nome: String(m.nome || ''), livre: false, q: strNum(m.questoes), a: strNum(m.acertos),
      kids: (m.conteudos || []).filter(c => c && (c.nome || c.conteudoId)).map(c => ({
        u: nu(), conteudoId: c.conteudoId || null, nome: String(c.nome || ''), q: strNum(c.questoes), a: strNum(c.acertos),
        kids: (c.subtemas || []).filter(s => s && (s.nome || s.topicoId)).map(s => ({ u: nu(), topicoId: s.topicoId || null, nome: String(s.nome || ''), q: strNum(s.questoes), a: strNum(s.acertos), kids: [] }))
      }))
    }));
    function strNum(v) { const n = numOk(v); return n == null ? '' : String(n); }
    // Liga ao cadastro o que já existe (ids e nomes atuais) — um plano trocado
    // ou um conteúdo renomeado aparecem com o nome certo.
    function ligar() {
      const c = cat();
      st.mats.forEach(m => {
        const d = acharDisc(c, m.discId, m.discId ? '' : m.nome);
        if (d) { m.discId = d.id; m.nome = d.nome; }
        const lc = contsDe(d);
        m.kids.forEach(cn => {
          let cc = cn.conteudoId ? lc.find(x => x.id === cn.conteudoId) : null;
          if (!cc && cn.nome) cc = lc.find(x => norm(x.nome) === norm(cn.nome)) || null;
          if (cc) { cn.conteudoId = cc.id; cn.nome = cc.nome; }
          const lt = topsDe(cc);
          cn.kids.forEach(sn => {
            let t = sn.topicoId ? lt.find(x => x.id === sn.topicoId) : null;
            if (!t && sn.nome) t = lt.find(x => norm(x.nome) === norm(sn.nome)) || null;
            if (t) { sn.topicoId = t.id; sn.nome = t.nome; }
          });
        });
      });
    }
    // Acha um nó pelo caminho 'm0', 'm0c1', 'm0c1s2'.
    function no(p) {
      const m = /^m(\d+)(?:c(\d+))?(?:s(\d+))?$/.exec(p || '');
      if (!m) return null;
      const mat = st.mats[+m[1]];
      if (!mat) return null;
      if (m[2] == null) return { node: mat, lista: st.mats, i: +m[1], nivel: 1 };
      const cn = mat.kids[+m[2]];
      if (!cn) return null;
      if (m[3] == null) return { node: cn, lista: mat.kids, i: +m[2], nivel: 2, pai: mat };
      const sn = cn.kids[+m[3]];
      return sn ? { node: sn, lista: cn.kids, i: +m[3], nivel: 3, pai: cn } : null;
    }
    const chaveMemo = (paiU, k) => paiU + '|' + k;

    // ---- desenho
    function rowHTML(nivel, p, rotulo, node) {
      const nome = node.nome || 'matéria';
      const nums = mostraNum()
        ? `<input type="number" class="tmd-q" data-p="${p}" min="0" step="1" inputmode="numeric" value="${esc(node.q)}" aria-label="Questões de ${esc(nome)}">` +
          `<input type="number" class="tmd-a" data-p="${p}" min="0" step="1" inputmode="numeric" value="${esc(node.a)}" aria-label="Acertos de ${esc(nome)}">` +
          `<span class="tmd-pct" data-pct="${p}">—</span>`
        : '';
      return `<div class="tmd-row n${nivel}" data-row="${p}">${rotulo}${nums}<button type="button" class="tmd-rm" data-ed="rm" data-p="${p}" aria-label="Tirar ${esc(nome)}" title="Tirar">×</button></div>`;
    }
    function chipsHTML(lbl, p, itens, cls, oque) {
      const outro = st.abertoOutro === p
        ? `<input type="text" class="tmd-outro" data-p="${p}" maxlength="80" placeholder="Nome do ${oque}" aria-label="Nome do ${oque} (fora do cadastro)">`
        : `<button type="button" class="tmd-chip add" data-ed="outro" data-p="${p}">+ ${itens.length ? 'outro' : oque}</button>`;
      return `<div class="tmd-chips ${cls}"><small>${lbl}</small>` + itens.map(it =>
        `<button type="button" class="tmd-chip${it.on ? ' on' : ''}" data-ed="chip" data-p="${p}" data-k="${esc(it.k)}" aria-pressed="${it.on ? 'true' : 'false'}">${esc(it.nome)}</button>`).join('') + outro + '</div>';
    }
    function matHTML(m, i, c) {
      const p = 'm' + i;
      let campo;
      if (m.livre) {
        campo = `<input type="text" class="tmd-mat-nome" data-p="${p}" value="${esc(m.nome)}" maxlength="80" placeholder="Nome da matéria" aria-label="Nome da matéria">`;
      } else {
        const usados = new Set(st.mats.filter(x => x !== m).map(x => x.discId ? 'd:' + x.discId : 'a:' + norm(x.nome)));
        let ops = '<option value="">— escolha a matéria —</option>';
        let achou = !m.nome;
        c.discs.forEach(d => {
          if (usados.has('d:' + d.id) && d.id !== m.discId) return;
          const on = m.discId === d.id;
          if (on) achou = true;
          ops += `<option value="d:${esc(d.id)}"${on ? ' selected' : ''}>${esc(d.nome)}</option>`;
        });
        c.avulsas.forEach(n => {
          if (usados.has('a:' + norm(n)) && norm(n) !== norm(m.nome)) return;
          const on = !m.discId && norm(m.nome) === norm(n);
          if (on) achou = true;
          ops += `<option value="a:${esc(n)}"${on ? ' selected' : ''}>${esc(n)}</option>`;
        });
        if (!achou) ops += `<option value="x:" selected>${esc(m.nome)}</option>`;
        ops += '<option value="__livre__">✎ Outra (digitar)</option>';
        campo = `<select class="tmd-mat-sel" data-p="${p}" aria-label="Matéria">${ops}</select>`;
      }
      let h = `<div class="tmd-mat">` + rowHTML(1, p, campo, m);
      if (m.nome) {
        const d = m.discId ? acharDisc(c, m.discId, '') : null;
        const lc = contsDe(d);
        const itens = lc.map(x => ({ k: 'c:' + x.id, nome: x.nome, on: m.kids.some(y => y.conteudoId === x.id) }))
          .concat(m.kids.filter(y => !y.conteudoId || !lc.some(x => x.id === y.conteudoId)).map(y => ({ k: 'u:' + y.u, nome: y.nome, on: true })));
        h += chipsHTML('Conteúdos', p, itens, 'n2', 'conteúdo');
        m.kids.forEach((cn, j) => {
          const cp = p + 'c' + j;
          h += rowHTML(2, cp, `<span class="nm" title="${esc(cn.nome)}">📖 ${esc(cn.nome)}</span>`, cn);
          const cc = cn.conteudoId ? lc.find(x => x.id === cn.conteudoId) : null;
          const lt = topsDe(cc);
          const its = lt.map(t => ({ k: 't:' + t.id, nome: t.nome, on: cn.kids.some(s => s.topicoId === t.id) }))
            .concat(cn.kids.filter(s => !s.topicoId || !lt.some(t => t.id === s.topicoId)).map(s => ({ k: 'u:' + s.u, nome: s.nome, on: true })));
          h += chipsHTML('Subtemas', cp, its, 'n3', 'subtema');
          cn.kids.forEach((sn, k) => { h += rowHTML(3, cp + 's' + k, `<span class="nm" title="${esc(sn.nome)}">↳ ${esc(sn.nome)}</span>`, sn); });
        });
      }
      return h + '</div>';
    }
    function render(focoSel) {
      ligar();
      const c = cat();
      const num = mostraNum();
      let h = `<div class="tmd-top"><span class="tms-lbl" id="${pref}-lbl">${st.cobertura ? 'O que vai cair (opcional)' : 'O que caiu e como você foi'}</span>`;
      if (opts.comToggle && !st.cobertura && st.mats.length) {
        h += `<div class="tmd-seg" role="radiogroup" aria-label="Como lançar os números">` +
          `<button type="button" role="radio" data-ed="num" data-v="1" class="${num ? 'active' : ''}" aria-checked="${num}">Por assunto</button>` +
          `<button type="button" role="radio" data-ed="num" data-v="0" class="${num ? '' : 'active'}" aria-checked="${!num}">Só o total</button></div>`;
      }
      h += '</div>';
      h += `<div class="tmd${num ? '' : ' sem-num'}" role="group" aria-labelledby="${pref}-lbl">`;
      if (st.mats.length) {
        if (num) h += '<div class="tmd-head" aria-hidden="true"><span>Matéria › conteúdo › subtema</span><span>Questões</span><span>Acertos</span><span>%</span><span></span></div>';
        st.mats.forEach((m, i) => { h += matHTML(m, i, c); });
        h += '<button type="button" class="tmd-add" data-ed="add-mat">+ outra matéria</button>';
        if (num) h += `<div class="tmd-nota">Os números <b>tracejados</b> são somados sozinhos. Preencha só até onde souber — por exemplo, o total de um conteúdo sem separar os subtemas.</div>`;
      } else {
        h += `<div class="tmd-vazio"><span>${st.geral ? 'Simulado geral: conta só no aproveitamento geral.' : 'Escolha a matéria pra ver o desempenho por matéria, conteúdo e subtema.'}</span>` +
          `<div class="tmd-vazio-bts"><button type="button" class="tmd-add" data-ed="add-mat">+ Escolher a matéria</button>` +
          (opts.comGeral ? `<button type="button" class="tmd-chip${st.geral ? ' on' : ''}" data-ed="geral" aria-pressed="${st.geral}">📚 Simulado geral (vários assuntos)</button>` : '') +
          '</div></div>';
      }
      h += '</div>';
      host.innerHTML = h;
      recalcular();
      if (focoSel) { const el = host.querySelector(focoSel); if (el) { try { el.focus(); } catch (e) {} } }
    }

    // ---- contas
    function arvoreDoEstado() {
      const conv = n => {
        const q = numOk(n.q), a = numOk(n.a);
        return { ref: n, nome: n.nome, tq: (q != null && a != null && a <= q) ? q : null, ta: (q != null && a != null && a <= q) ? a : null, kids: (n.kids || []).map(conv) };
      };
      const t = opts.total ? opts.total() : null;
      const raiz = { tq: t && t.q > 0 ? t.q : null, ta: t && t.q > 0 ? t.a : null, kids: st.mats.filter(m => m.nome).map(conv) };
      return fecharArvore(raiz);
    }
    function somas() {
      const r = st.calc || arvoreDoEstado();
      const com = r.kids.filter(k => k.digitado || k.somado);
      return { q: com.reduce((s, k) => s + k.q, 0), a: com.reduce((s, k) => s + k.a, 0), temNum: mostraNum() && com.length > 0 };
    }
    function recalcular() {
      st.calc = arvoreDoEstado();
      const porRef = new Map();
      const ver = n => { if (n.ref) porRef.set(n.ref, n); (n.kids || []).forEach(ver); };
      ver(st.calc);
      host.querySelectorAll('[data-row]').forEach(row => {
        const x = no(row.dataset.row);
        if (!x) return;
        const n = porRef.get(x.node);
        const qEl = row.querySelector('.tmd-q'), aEl = row.querySelector('.tmd-a'), pEl = row.querySelector('.tmd-pct');
        if (!qEl) return;
        const auto = n && !n.digitado && n.q != null;
        qEl.placeholder = auto ? String(n.q) : '';
        aEl.placeholder = auto ? String(n.a) : '';
        qEl.classList.toggle('auto', !!auto && !String(qEl.value).trim());
        aEl.classList.toggle('auto', !!auto && !String(aEl.value).trim());
        const q = numOk(x.node.q), a = numOk(x.node.a);
        let erro = (q != null && a != null && a > q) || (invalidoTxt(x.node.q) || invalidoTxt(x.node.a));
        if (!erro && n && n.digitado) {
          const sq = (n.kids || []).reduce((s, k) => s + (k.digitado || k.somado ? k.q : 0), 0);
          if (sq > n.q) erro = true;
        }
        row.classList.toggle('invalida', !!erro);
        const pct = n && n.q > 0 ? n.pct : null;
        pEl.textContent = pct == null ? '—' : pct + '%';
        pEl.className = 'tmd-pct ' + corPct(pct);
      });
      if (typeof opts.aoMudar === 'function') { try { opts.aoMudar(somas()); } catch (e) { console.error(e); } }
    }
    const invalidoTxt = v => String(v == null ? '' : v).trim() !== '' && numOk(v) == null;
    // Pontos (nós mais fundos com número) do pior pro melhor — pra prévia.
    function piores() {
      if (!mostraNum()) return [];
      const r = st.calc || arvoreDoEstado();
      return pontosDe(r.kids).filter(p => p.e > 0).sort((x, y) => x.pct - y.pct || y.e - x.e);
    }

    // ---- leitura
    function ler() {
      const num = mostraNum();
      const materias = [];
      for (let i = 0; i < st.mats.length; i++) {
        const m = st.mats[i];
        const p = 'm' + i;
        const nome = String(m.nome || '').trim();
        if (!nome) {
          if (m.kids.length || String(m.q).trim() || String(m.a).trim()) return { erro: 'Escolha a matéria (ou tire a linha com ×).', el: host.querySelector(`[data-p="${p}"].tmd-mat-sel, [data-p="${p}"].tmd-mat-nome`) };
          continue;
        }
        const conf = (n, pp, rotulo) => {
          if (!num) return null;
          const qEl = host.querySelector(`.tmd-q[data-p="${pp}"]`), aEl = host.querySelector(`.tmd-a[data-p="${pp}"]`);
          if (invalidoTxt(n.q) || invalidoTxt(n.a)) return { erro: `Use números inteiros em ${rotulo}.`, el: qEl };
          const q = numOk(n.q), a = numOk(n.a);
          if ((q == null) !== (a == null)) return { erro: `Preencha questões e acertos de ${rotulo} (ou deixe os dois em branco).`, el: q == null ? qEl : aEl };
          if (q != null && a > q) return { erro: `Em ${rotulo}, os acertos passam do total de questões.`, el: aEl };
          if (q != null && q < 1) return { erro: `Em ${rotulo}, use 1 questão ou mais (ou deixe em branco).`, el: qEl };
          return null;
        };
        let e = conf(m, p, nome);
        if (e) return e;
        const conteudos = [];
        for (let j = 0; j < m.kids.length; j++) {
          const cn = m.kids[j], cp = p + 'c' + j;
          e = conf(cn, cp, cn.nome);
          if (e) return e;
          const subtemas = [];
          for (let k = 0; k < cn.kids.length; k++) {
            const sn = cn.kids[k];
            e = conf(sn, cp + 's' + k, sn.nome);
            if (e) return e;
            subtemas.push(nos(sn, 'topicoId', num));
          }
          conteudos.push(Object.assign(nos(cn, 'conteudoId', num), { subtemas }));
        }
        materias.push(Object.assign(nos(m, 'discId', num), { conteudos }));
      }
      // Soma de baixo maior que o número digitado em cima.
      const r = arvoreDoEstado();
      let erroSoma = null;
      const conferir = (n, pai) => {
        if (erroSoma) return;
        if (n.digitado) {
          const com = (n.kids || []).filter(k => k.digitado || k.somado);
          const sq = com.reduce((s, k) => s + k.q, 0), sa = com.reduce((s, k) => s + k.a, 0);
          if (sq > n.q) erroSoma = { erro: `Em ${n.nome}, as questões de baixo somam ${sq}, mais que as ${n.q} digitadas nele. Corrija um dos dois (ou apague o de cima, que ele soma sozinho).`, ref: n.ref };
          else if (sa > n.a || (n.a - sa) > (n.q - sq)) erroSoma = { erro: `Em ${n.nome}, os acertos de baixo não fecham com os digitados nele.`, ref: n.ref };
        }
        (n.kids || []).forEach(k => conferir(k, n));
      };
      if (num) r.kids.forEach(k => conferir(k, r));
      if (erroSoma) {
        const row = [...host.querySelectorAll('[data-row]')].find(rw => { const x = no(rw.dataset.row); return x && x.node === erroSoma.ref; });
        return { erro: erroSoma.erro, el: row ? row.querySelector('.tmd-q') : null };
      }
      return { detalhe: materias.length ? { materias } : null, geral: !materias.length && st.geral, somas: somas(), numeros: num };
    }
    function nos(n, campoId, num) {
      const o = { nome: String(n.nome || '').trim() };
      if (n[campoId]) o[campoId] = n[campoId];
      if (num) { const q = numOk(n.q), a = numOk(n.a); if (q != null && a != null) { o.questoes = q; o.acertos = a; } }
      return o;
    }

    // ---- ações
    function addMateria() {
      st.mats.push({ u: nu(), discId: null, nome: '', livre: false, q: '', a: '', kids: [] });
      st.geral = false;
      render(`.tmd-mat-sel[data-p="m${st.mats.length - 1}"]`);
      mudouEstrutura();
    }
    function tirar(x) {
      if (!x) return;
      st.memo[chaveMemo(x.pai ? x.pai.u : 'raiz', x.node.conteudoId ? 'c:' + x.node.conteudoId : x.node.topicoId ? 't:' + x.node.topicoId : 'n:' + norm(x.node.nome))] = x.node;
      x.lista.splice(x.i, 1);
      render();
      mudouEstrutura();
    }
    function alternarChip(p, k) {
      const x = no(p);
      if (!x) return;
      const pai = x.node;
      const [tipo, id] = [k.slice(0, 1), k.slice(2)];
      if (tipo === 'u') { const i = pai.kids.findIndex(y => y.u === id); if (i >= 0) tirar({ node: pai.kids[i], lista: pai.kids, i, pai }); return; }
      const campo = tipo === 'c' ? 'conteudoId' : 'topicoId';
      const i = pai.kids.findIndex(y => y[campo] === id);
      if (i >= 0) { tirar({ node: pai.kids[i], lista: pai.kids, i, pai }); return; }
      const c = cat();
      let nome = '';
      if (tipo === 'c') { const d = acharDisc(c, pai.discId, ''); const cc = contsDe(d).find(y => y.id === id); nome = cc ? cc.nome : ''; }
      else { const d = acharDisc(c, x.pai.discId, ''); const cc = contsDe(d).find(y => y.id === pai.conteudoId); const t = topsDe(cc).find(y => y.id === id); nome = t ? t.nome : ''; }
      if (!nome) return;
      const guardado = st.memo[chaveMemo(pai.u, k)];
      pai.kids.push(guardado || { u: nu(), [campo]: id, nome, q: '', a: '', kids: [] });
      render(`.tmd-chip[data-p="${p}"][data-k="${CSS_ESC(k)}"]`);
      mudouEstrutura();
    }
    function addOutro(p, texto) {
      const x = no(p);
      st.abertoOutro = null;
      const nome = String(texto || '').trim();
      if (!x || !nome) { render(); return; }
      const pai = x.node;
      if (pai.kids.some(y => norm(y.nome) === norm(nome))) { render(); return; }
      const novo = { u: nu(), nome, q: '', a: '', kids: [] };
      pai.kids.push(novo);
      render(`.tmd-chip.add[data-p="${p}"]`);
      mudouEstrutura();
    }
    const CSS_ESC = s => (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&');
    function mudouEstrutura() { if (typeof opts.aoEstrutura === 'function') { try { opts.aoEstrutura(); } catch (e) {} } }

    host.addEventListener('click', e => {
      const b = e.target.closest('[data-ed]');
      if (!b || !host.contains(b)) return;
      const ed = b.dataset.ed;
      if (ed === 'add-mat') addMateria();
      else if (ed === 'rm') tirar(no(b.dataset.p));
      else if (ed === 'chip') alternarChip(b.dataset.p, b.dataset.k);
      else if (ed === 'outro') { st.abertoOutro = b.dataset.p; render(`.tmd-outro[data-p="${b.dataset.p}"]`); }
      else if (ed === 'num') { st.numeros = b.dataset.v === '1'; render(`[data-ed="num"][data-v="${b.dataset.v}"]`); }
      else if (ed === 'geral') { st.geral = !st.geral; render('[data-ed="geral"]'); mudouEstrutura(); }
    });
    host.addEventListener('change', e => {
      const el = e.target;
      if (el.classList.contains('tmd-mat-sel')) {
        const x = no(el.dataset.p);
        if (!x) return;
        const v = el.value, m = x.node;
        if (v === '__livre__') { m.livre = true; m.discId = null; m.nome = ''; m.kids = []; render(`.tmd-mat-nome[data-p="${el.dataset.p}"]`); return; }
        if (v === 'x:') return;
        const antes = m.discId ? 'd:' + m.discId : 'a:' + norm(m.nome);
        if (v.indexOf('d:') === 0) { const d = acharDisc(cat(), v.slice(2), ''); m.discId = v.slice(2); m.nome = d ? d.nome : ''; }
        else if (v.indexOf('a:') === 0) { m.discId = null; m.nome = v.slice(2); }
        else { m.discId = null; m.nome = ''; }
        const depois = m.discId ? 'd:' + m.discId : 'a:' + norm(m.nome);
        if (antes !== depois) m.kids = [];
        render(`.tmd-mat-sel[data-p="${el.dataset.p}"]`);
        mudouEstrutura();
      } else if (el.classList.contains('tmd-mat-nome')) {
        const x = no(el.dataset.p);
        if (!x) return;
        const nome = el.value.trim();
        const d = acharDisc(cat(), null, nome);
        if (d) { x.node.discId = d.id; x.node.nome = d.nome; x.node.livre = false; }
        else x.node.nome = nome;
        render();
        mudouEstrutura();
      }
    });
    host.addEventListener('input', e => {
      const el = e.target;
      if (el.classList.contains('tmd-q') || el.classList.contains('tmd-a')) {
        const x = no(el.dataset.p);
        if (!x) return;
        x.node[el.classList.contains('tmd-q') ? 'q' : 'a'] = el.value;
        recalcular();
      } else if (el.classList.contains('tmd-mat-nome')) {
        const x = no(el.dataset.p);
        if (x) x.node.nome = el.value;
      }
    });
    host.addEventListener('keydown', e => {
      const el = e.target;
      if (el.classList && el.classList.contains('tmd-outro')) {
        if (e.key === 'Enter') { e.preventDefault(); addOutro(el.dataset.p, el.value); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); st.abertoOutro = null; render(`.tmd-chip.add[data-p="${el.dataset.p}"]`); }
      } else if (el.classList && el.classList.contains('tmd-mat-nome') && e.key === 'Enter') { e.preventDefault(); el.blur(); }
    });
    host.addEventListener('focusout', e => {
      const el = e.target;
      if (el.classList && el.classList.contains('tmd-outro')) {
        // Clicar fora com algo digitado também acrescenta (só depois do clique
        // terminar, pra não engolir o clique num chip).
        const p = el.dataset.p, v = el.value;
        setTimeout(() => { if (st.abertoOutro === p) addOutro(p, v); }, 120);
      }
    });

    function definir(det, o) {
      o = o || {};
      st.mats = paraEstado(det);
      st.numeros = o.numeros !== false;
      st.geral = !!o.geral && !st.mats.length;
      st.cobertura = !!o.cobertura;
      st.memo = {};
      st.abertoOutro = null;
      render();
    }
    function resumoTexto() {
      const r = ler();
      if (r.erro || !r.detalhe) return r.geral ? TODOS_NOME : '';
      return rotuloAssunto({ detalhe: r.detalhe, questoes: 0, acertos: 0 }, arvore({ detalhe: r.detalhe, planoId: opts.planoId && opts.planoId() }));
    }
    return {
      el: host, definir, ler, somas, piores, render, recalcular, resumo: resumoTexto,
      setCobertura: v => { st.cobertura = !!v; render(); },
      setNumeros: v => { st.numeros = !!v; render(); },
      vazio: () => !st.mats.some(m => m.nome) && !st.geral,
      temNumeros: () => mostraNum() && st.mats.some(function tem(n) { return numOk(n.q) != null || (n.kids || []).some(tem); })
    };
  }

  // ---- modal de registro ----------------------------------------------------
  // modo: 'registrar' (resultado de algo já feito) ou 'agendar' (planejar uma
  // data). Concluir um agendamento = abrir o registro dele em 'registrar'.
  const st = { id: null, rec: null, tipo: 'simulado', modo: 'registrar', podeTrocarModo: true, foco: null, opts: {}, fin: null };
  let modal = null, edModal = null;
  const $ = id => document.getElementById(id);

  const ROTULOS = {
    simulado: {
      nome: 'Nome (opcional)', ph: 'ex: ENARE 2024, Simulado de revisão…',
      dica: 'Simulado feito como treino — de um conteúdo, de uma matéria ou de várias.'
    },
    prova: {
      nome: 'Nome (opcional)', ph: 'ex: P1 de Cardiologia, Prova antiga de Pediatria…',
      dica: 'Prova da faculdade, de residência ou antiga, resolvida como treino.'
    },
    teste: {
      nome: 'Nome (opcional)', ph: 'ex: Teste de ECG, Quiz de Farmacologia, Bateria de 20 questões…',
      dica: 'Teste rápido, quiz ou bateria curta de questões, feito como treino.'
    },
    questoes: {
      nome: 'Nome (opcional)', ph: 'ex: Banco de questões de Pediatria, Lista de Nefro…',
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
    <div class="tms-field" id="tmsFinWrap">
      <span class="tms-lbl" id="tmsFinLbl">Finalidade (opcional)</span>
      <div class="tmd-fin" id="tmsFin" role="group" aria-labelledby="tmsFinLbl">
        ${Object.keys(FINALIDADES).map(k => `<button type="button" data-fin="${k}" aria-pressed="false">${FINALIDADES[k].icon} ${FINALIDADES[k].label}</button>`).join('')}
      </div>
    </div>
    <div class="tms-field">
      <label for="tmsNome" id="tmsNomeLbl"></label>
      <input type="text" id="tmsNome" maxlength="120" list="tmsNomes" autocomplete="off">
      <datalist id="tmsNomes"></datalist>
      <div class="tms-hint" id="tmsNomeDica" hidden>Sem nome, aparece com o nome da matéria.</div>
    </div>
    <div class="tms-field" id="tmsVinculo">
      <label for="tmsPlano">Plano de estudos</label>
      <select id="tmsPlano"></select>
    </div>
    <div class="tms-field" id="tmsAssuntoWrap"><div id="tmsAssunto"></div></div>
    <div class="tms-ag-campos" id="tmsAgCampos" hidden>
      <div class="tms-row2">
        <div class="tms-field"><label for="tmsAgData">Data planejada *</label><input type="date" id="tmsAgData"></div>
        <div class="tms-field"><label for="tmsAgHora">Horário (opcional)</label><input type="time" id="tmsAgHora" step="60"></div>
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
        <div class="tms-field"><label for="tmsQ" id="tmsQLbl">Questões *</label><input type="number" id="tmsQ" min="1" step="1" inputmode="numeric" placeholder="ex: 60"></div>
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
      const b = e.target.closest('[data-tms], [data-tipo], [data-preset], [data-modo], [data-fin]');
      if (!b || !modal.contains(b)) return;
      if (b.dataset.fin) setFin(st.fin === b.dataset.fin ? null : b.dataset.fin);
      else if (b.dataset.modo) setModo(b.dataset.modo);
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
    $('tmsPlano').addEventListener('change', () => { if (edModal) edModal.render(); popularSugestoes(); montarPresets(); });
    ['tmsQ', 'tmsA', 'tmsE'].forEach(id => $(id).addEventListener('input', () => {
      // Digitou no total: ele passa a valer como digitado (e não mais a soma
      // do detalhamento). Apagou tudo: volta a somar sozinho.
      const vazio = ['tmsQ', 'tmsA', 'tmsE'].every(k => !String($(k).value).trim());
      $('tmsQ').dataset.manual = vazio ? '' : '1';
      ['tmsQ', 'tmsA', 'tmsE'].forEach(k => $(k).classList.remove('tms-auto'));
      sincronizar($('tmsQ'), $('tmsA'), $('tmsE'), id === 'tmsE' ? 'e' : id === 'tmsQ' ? 'q' : 'a');
      if (edModal && !vazio) edModal.recalcular();
      atualizar();
    }));
    ['tmsQ', 'tmsA', 'tmsE'].forEach(id => $(id).addEventListener('change', () => { if (edModal && !$('tmsQ').dataset.manual) edModal.recalcular(); }));
    edModal = editorAssunto($('tmsAssunto'), {
      planoId: () => $('tmsPlano').value || null,
      comGeral: true,
      total: totalDigitado,
      aoMudar: somasMudaram,
      aoEstrutura: () => { atualizarNomeDica(); atualizar(); }
    });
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

  // Finalidade (Fixação/Revisão): um toque marca, outro desmarca.
  function setFin(f) {
    st.fin = FINALIDADES[f] ? f : null;
    modal.querySelectorAll('#tmsFin [data-fin]').forEach(b => {
      const on = b.dataset.fin === st.fin;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  // O total digitado à mão (o detalhamento usa pra distribuir o que sobra).
  function totalDigitado() {
    if (!$('tmsQ') || $('tmsQ').dataset.manual !== '1') return null;
    const q = intDe($('tmsQ')), a = intDe($('tmsA'));
    return (q > 0 && !isNaN(a) && a <= q) ? { q, a } : null;
  }
  // Com números no detalhamento, o total acompanha a soma (tracejado) até a
  // aluna digitar nele.
  function somasMudaram(s) {
    const qEl = $('tmsQ'), aEl = $('tmsA'), eEl = $('tmsE');
    if (!qEl || st.tipo === 'diagnostico') return;
    const det = !!(s && s.temNum);
    $('tmsQLbl').textContent = det ? 'Questões (total) *' : 'Questões *';
    if (qEl.dataset.manual === '1') { atualizar(); return; }
    if (det) {
      qEl.value = s.q; aEl.value = s.a; eEl.value = s.q - s.a;
      [qEl, aEl, eEl].forEach(el => el.classList.add('tms-auto'));
    } else if (qEl.classList.contains('tms-auto')) {
      [qEl, aEl, eEl].forEach(el => { el.value = ''; el.classList.remove('tms-auto'); });
    }
    atualizar();
  }
  // Sem nome digitado, o registro leva o nome da matéria: a dica diz qual.
  function atualizarNomeDica() {
    const dica = $('tmsNomeDica');
    if (!dica) return;
    if (st.tipo === 'diagnostico') { dica.hidden = true; return; }
    const r = edModal ? edModal.ler() : {};
    const auto = r && !r.erro ? autoNome(r.detalhe, r.geral) : '';
    dica.hidden = false;
    dica.textContent = auto ? `Sem nome, aparece como “${auto}”.` : 'Sem nome, aparece com o nome da matéria.';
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
    const fg = window.TrackerMedFolgas && TrackerMedFolgas.em(d);
    if (fg) box.innerHTML += `<br><strong style="color:var(--tms-warn)">Esse dia é de ${esc(TrackerMedFolgas.nome(fg))}:</strong> o site vai estar fechado. O registro do resultado fica pra depois da volta, ${esc(TrackerMedFolgas.diaCurto(TrackerMedFolgas.retornoDe(fg)))}.`;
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
    let extra = '';
    if (edModal) {
      const s = edModal.somas();
      if (s.temNum && s.q > q) { box.className = 'tms-preview'; box.innerHTML = `<span style="color:var(--tms-crit)">As questões por assunto somam ${s.q}, mais que o total (${q}).</span> Corrija o total — ou apague-o, que ele soma sozinho.`; return; }
      if (s.temNum && (s.a > a || (a - s.a) > (q - s.q))) { box.className = 'tms-preview'; box.innerHTML = '<span style="color:var(--tms-crit)">Os acertos por assunto não fecham com o total.</span> Corrija o total — ou apague-o, que ele soma sozinho.'; return; }
      const pts = edModal.piores();
      if (pts.length > 1) {
        const top = pts.slice(0, 2).map(p => `<span style="color:var(--text);font-weight:600">${esc(p.nome)} (${p.a} de ${p.q}, ${p.pct}%)</span>`);
        extra += ` · mais erros em ${top.join(' e ')}`;
      }
      if (s.temNum && q > s.q) extra += ` · ${q - s.q} ${plural(q - s.q, 'questão', 'questões')} sem assunto definido`;
    }
    box.className = 'tms-preview on';
    box.innerHTML = `Aproveitamento${edModal && edModal.somas().temNum ? ' geral' : ''} <b>${pct}%</b> <span class="tms-tag ${c.key}">${c.label}</span><br>${a} ${plural(a, 'acerto', 'acertos')} · ${q - a} ${plural(q - a, 'erro', 'erros')} em ${q} ${plural(q, 'questão', 'questões')}${extra}`;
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
    $('tmsFinWrap').hidden = diag;
    $('tmsAssuntoWrap').hidden = diag;
    if (diag) {
      // O total do diagnóstico vem das áreas: nada de soma do detalhamento.
      $('tmsQLbl').textContent = 'Questões *';
      ['tmsQ', 'tmsA', 'tmsE'].forEach(k => $(k).classList.remove('tms-auto'));
    }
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
    atualizarNomeDica();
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
    if (edModal) edModal.setCobertura(ag);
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
      // Resultado novo nasce com a data de hoje — ou com a que a página pedir
      // (o Histórico passa o dia selecionado na semana), nunca no futuro.
      $('tmsData').value = (optData && optData <= hj) ? optData : hj;
      // Agendamento novo: a data pedida, se não passou; senão, amanhã.
      $('tmsAgData').value = (optData && optData >= hj) ? optData : somarDias(hj, 1);
      montarAreas(areasBase());
    }
    // Finalidade, o que caiu e o total — digitado à mão ou somado do detalhamento.
    setFin(rec ? rec.finalidade : opts.finalidade);
    const qEl0 = $('tmsQ'), aEl0 = $('tmsA'), eEl0 = $('tmsE');
    const antes = [qEl0.value, aEl0.value, eEl0.value];
    qEl0.dataset.manual = '';
    [qEl0, aEl0, eEl0].forEach(el => el.classList.remove('tms-auto'));
    let det = null, numeros = true, geral = false;
    if (rec && tipo !== 'diagnostico') {
      det = (rec.detalhe && Array.isArray(rec.detalhe.materias)) ? rec.detalhe : detalheLegado(rec);
      geral = rec.conteudoId === TODOS && !(det && det.materias && det.materias.length);
      const arv = arvore(rec);
      // Detalhado sem números por linha (lançado em "Só o total"): reabre assim.
      if (rec.detalhe && !arv.comNumeros && arv.ramificada && resumo(rec).q > 0) numeros = false;
      if (norm(rec.materia) === norm(autoNome(det, geral))) nomeEl.value = '';
    }
    edModal.definir(det, { numeros, geral, cobertura: st.modo === 'agendar' });
    const s0 = edModal.somas();
    if (String(antes[0]).trim() && !(s0.temNum && String(s0.q) === String(antes[0]) && String(s0.a) === String(antes[1]))) {
      // O total que já estava lá vale como digitado (é o do registro, ou as
      // questões previstas de um agendamento).
      qEl0.dataset.manual = '1';
      qEl0.value = antes[0]; aEl0.value = antes[1]; eEl0.value = antes[2];
      [qEl0, aEl0, eEl0].forEach(el => el.classList.remove('tms-auto'));
      edModal.recalcular();
    }
    setTipo(tipo);
    // Lançado pelo registro de estudo do Histórico: é o mesmo registro que a
    // sessão mostra — corrigir aqui corrige lá.
    const vinc = $('tmsVincSessao');
    if (rec && rec.sessaoBlocoId) {
      const t = TIPOS[tipo];
      vinc.hidden = false;
      vinc.innerHTML = `↳ Lançad${t.a} numa sessão de estudo do <a href="historico.html?data=${esc(rec.data || '')}">Histórico</a>${rec.data ? ' (' + esc(fmtDataSemana(rec.data)) + ')' : ''}. É o mesmo registro: corrigir aqui corrige lá. A data segue a sessão — pra mudá-la, use o ✎ dela.`;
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
    let nome = $('tmsNome').value.trim();
    let ed = null;
    if (tipo !== 'diagnostico') {
      ed = edModal.ler();
      if (ed.erro) return mostrarErro(ed.erro, ed.el);
      if (!nome) nome = autoNome(ed.detalhe, ed.geral);
      if (!nome) return mostrarErro('Escolha a matéria do que caiu — ou dê um nome (ex: ENARE 2024).', $('tmsNome'));
    } else if (!nome) return mostrarErro('Dê um nome para o diagnóstico.', $('tmsNome'));

    const planoSel = $('tmsPlano');
    const planoId = planoSel.value || null;
    const planoOpt = planoSel.selectedOptions[0];
    const planoNome = planoId && planoOpt ? (planoOpt.dataset.nome || '') : '';
    let conteudoId = TODOS, conteudoNome = TODOS_NOME, extras = {};
    if (tipo !== 'diagnostico') {
      // O assunto fica no detalhe; conteudoId/conteudoNome seguem preenchidos
      // (um conteúdo só, ou "Todos os conteúdos") pra quem ainda lê só eles.
      const leg = legadoDoDetalhe(ed.detalhe, ed.geral);
      conteudoId = leg.conteudoId; conteudoNome = leg.conteudoNome;
      extras = { detalhe: ed.detalhe || { materias: [] }, finalidade: st.fin || null };
      // Registro antigo editado sem mexer no assunto: segue como estava (sem
      // detalhe novo, com o conteúdo de antes), já que diz a mesma coisa.
      const ant = st.rec;
      if (ant && !ant.detalhe) {
        const leg0 = detalheLegado(ant);
        const igual = ed.geral ? (!leg0 || String(ant.conteudoId || '') === TODOS) && !ed.detalhe
          : !!leg0 && chaveDetalhe(ed.detalhe) === chaveDetalhe(leg0);
        if (igual) { delete extras.detalhe; conteudoId = ant.conteudoId != null ? ant.conteudoId : conteudoId; conteudoNome = ant.conteudoNome != null ? ant.conteudoNome : conteudoNome; }
      }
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
      dados = Object.assign({ tipo, materia: nome, status: 'agendado', questoes: 0, acertos: 0, tempo: '', data: d, planoId, planoNome, conteudoId, conteudoNome, agenda }, extras);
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
        const sm = ed && ed.somas;
        if (sm && sm.temNum) {
          if (sm.q > q) return mostrarErro(`As questões por assunto somam ${sm.q}, mais que o total (${q}). Corrija o total — ou apague-o, que ele soma sozinho.`, qEl);
          if (sm.a > a || (a - sm.a) > (q - sm.q)) return mostrarErro('Os acertos por assunto não fecham com o total. Corrija o total — ou apague-o, que ele soma sozinho.', aEl);
        }
        dados = Object.assign({ tipo, materia: nome, questoes: q, acertos: a, tempo, data, planoId, planoNome, conteudoId, conteudoNome }, extras);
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
      if (r.tipo === 'diagnostico') { delete r.detalhe; delete r.finalidade; }
      if (!r.finalidade) delete r.finalidade;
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
  //   const c = campoQuestoes(elOuId, { multiplo: true, tipoPadrao, agendados: () => lista, aoMudar: fn,
  //                                     detalhar: true, base: () => ({ discId, materia, conteudoId, conteudoNome, topicoId, planoId }) })
  //   c.definir([{ id, tipo, questoes, acertos, tempo, nome, finalidade?, detalhe? }])
  //   c.ler()     → { itens: [{ id, agendadoId, tipo, questoes, acertos, tempo, nome, finalidade?, detalhe? }] }
  //                 ou { itens, erro: 'mensagem', el: campo }
  //   Com `detalhar`, cada atividade ganha a finalidade (Fixação/Revisão) e o
  //   que caiu: sem mexer, conta para o assunto da sessão (`base`, e o `detalhe`
  //   lido é null); "✎ Detalhar" abre o editor de matéria › conteúdo › subtema.
  //   c.atualizarBase() → a sessão mudou de matéria/conteúdo: refaz as linhas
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
      if (opts.detalhar) cobertura(row);
      atualizarLinha(row);
    }
    function atualizarLinha(row) {
      const f = campos(row);
      if (!f.res) return;
      const q = intDe(f.q), a = intDe(f.a);
      const tm = tempoDeCampos(f.h, f.m);
      if (!isNaN(q) && !isNaN(a) && a > q) { f.res.innerHTML = '<span class="err">Os acertos passam do total de questões.</span>'; return; }
      if (!(q > 0) || isNaN(a)) { f.res.textContent = 'Informe as questões e os acertos (ou os erros): o aproveitamento sai sozinho.'; return; }
      const sm = row._ed ? row._ed.somas() : null;
      if (sm && sm.temNum && (sm.q > q || sm.a > a || (a - sm.a) > (q - sm.q))) {
        f.res.innerHTML = `<span class="err">${sm.q > q ? `As questões por assunto somam ${sm.q}, mais que o total (${q}).` : 'Os acertos por assunto não fecham com o total.'} Corrija o total — ou apague-o, que ele soma sozinho.</span>`;
        return;
      }
      const pct = Math.round(a / q * 100), c = classificar(pct);
      const min = tm ? minDeTempo(tm) : 0;
      const ritmo = min > 0 ? ` · ${String(Math.round(min / q * 10) / 10).replace('.', ',')} min por questão` : '';
      const pi = row._ed ? row._ed.piores().slice(0, 2) : [];
      const mais = pi.length ? ` · mais erros em ${pi.map(p => `<b>${esc(p.nome)} (${p.a} de ${p.q})</b>`).join(' e ')}` : '';
      f.res.innerHTML = `Aproveitamento <b>${pct}%</b> <span class="tms-tag ${c.key}">${c.label}</span> · ${a} ${plural(a, 'acerto', 'acertos')} e ${q - a} ${plural(q - a, 'erro', 'erros')}${ritmo}${mais}`;
    }
    // ---- finalidade e "o que caiu" de cada atividade (opts.detalhar)
    const baseSessao = () => { let b = null; try { b = opts.base ? opts.base() : null; } catch (e) {} return b || {}; };
    const planoDaBase = () => baseSessao().planoId || focoId() || null;
    function detBase() {
      const b = baseSessao();
      return detalheLegado({ discId: b.discId || null, materia: b.materia || '', conteudoId: b.conteudoId || null, conteudoNome: b.conteudoNome || '', topicoId: b.topicoId || null, planoId: planoDaBase() });
    }
    function pintarFin(row) {
      row.querySelectorAll('[data-at-fin]').forEach(b => {
        const on = b.dataset.atFin === row._fin;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    // O que a linha diz agora: { detalhe, geral, temNum } (detalhe null = o
    // assunto da sessão) ou { erro, el }.
    function detDaLinha(row) {
      if (row._ed) {
        const r = row._ed.ler();
        if (r.erro) return r;
        const igualBase = !r.geral && (!r.detalhe || chaveDetalhe(r.detalhe) === chaveDetalhe(detBase()));
        return { detalhe: igualBase ? null : r.detalhe, geral: !!r.geral, temNum: !!(r.somas && r.somas.temNum), somas: r.somas };
      }
      return { detalhe: row._det || null, geral: !!row._geral, temNum: !!(row._det && somaDetalhe(row._det).temNum) };
    }
    function cobertura(row) {
      const cov = row.querySelector('.tms-at-cov');
      if (!cov) return;
      const t = TIPOS[row.dataset.tipo] || TIPOS.simulado;
      const voltar = '<button type="button" data-at="voltar">↺ Voltar ao assunto da sessão</button>';
      if (row._ed && row._aberto) {
        cov.innerHTML = `📖 O que caiu ${t.a === 'a' ? 'nesta' : 'neste'} ${esc(t.nome)} — com números em cada linha, o total acima soma sozinho. <button type="button" data-at="recolher">▴ Recolher</button>${voltar}`;
        return;
      }
      const d = detDaLinha(row);
      const plano = planoDaBase();
      if (!d.erro && (d.detalhe || d.geral)) {
        const rot = d.geral ? TODOS_NOME + ' (simulado geral)' : rotuloAssunto({ detalhe: d.detalhe }, arvore({ detalhe: d.detalhe, planoId: plano }));
        cov.innerHTML = `📖 Detalhado: <b>${esc(rot)}</b>.${d.temNum ? ' Questões e acertos acima são a soma.' : ''} <button type="button" data-at="detalhar">✎ Editar detalhamento</button>${voltar}`;
        return;
      }
      if (d.erro) { cov.innerHTML = `📖 O detalhamento tem um erro: ${esc(d.erro)} <button type="button" data-at="detalhar">✎ Corrigir</button>${voltar}`; return; }
      const b = detBase();
      const rot = b ? rotuloAssunto({ detalhe: b }, arvore({ detalhe: b, planoId: plano })) : '';
      cov.innerHTML = rot
        ? `📖 Conta para <b>${esc(rot)}</b> — o assunto da sessão. <button type="button" data-at="detalhar">✎ Detalhar</button>`
        : `📖 Conta para a matéria da sessão. <button type="button" data-at="detalhar">✎ Detalhar</button>`;
    }
    function abrirEditor(row) {
      const box = row.querySelector('.tms-at-ed');
      if (!box) return;
      if (!row._ed) {
        const f = campos(row);
        row._ed = editorAssunto(box, {
          planoId: planoDaBase, comToggle: true, comGeral: true,
          total: () => {
            if (f.q.dataset.manual !== '1') return null;
            const q = intDe(f.q), a = intDe(f.a);
            return (q > 0 && !isNaN(a) && a <= q) ? { q, a } : null;
          },
          aoMudar: s => somasLinha(row, s),
          aoEstrutura: () => { atualizarLinha(row); mudou(); }
        });
        const det = row._det || (row._geral ? null : detBase());
        row._baseChave = row._det || row._geral ? null : chaveDetalhe(det);
        row._ed.definir(det, { numeros: !(row._det && !somaDetalhe(row._det).temNum), geral: row._geral });
      }
      row._aberto = true;
      box.hidden = false;
      cobertura(row);
    }
    // Com números no detalhamento, o total da atividade acompanha a soma
    // (tracejado) até a aluna digitar nele.
    function somasLinha(row, s) {
      const f = campos(row);
      if (f.q.dataset.manual !== '1') {
        if (s && s.temNum) {
          f.q.value = s.q; f.a.value = s.a; f.e.value = s.q - s.a;
          [f.q, f.a, f.e].forEach(el => el.classList.add('tms-auto'));
        } else if (f.q.classList.contains('tms-auto')) {
          [f.q, f.a, f.e].forEach(el => { el.value = ''; el.classList.remove('tms-auto'); });
        }
      }
      atualizarLinha(row);
      mudou();
    }
    function voltarBase(row) {
      const box = row.querySelector('.tms-at-ed');
      row._det = null; row._geral = false; row._ed = null; row._aberto = false; row._baseChave = null;
      if (box) { box.hidden = true; box.innerHTML = ''; }
      const f = campos(row);
      if (f.q.classList.contains('tms-auto')) [f.q, f.a, f.e].forEach(el => { el.value = ''; el.classList.remove('tms-auto'); });
      cobertura(row);
      atualizarLinha(row);
      mudou();
    }
    function atualizarBase() {
      if (!opts.detalhar) return;
      linhas().forEach(row => {
        // Editor aberto ainda igual ao assunto antigo da sessão: troca junto.
        if (row._ed && row._baseChave) {
          const r = row._ed.ler();
          if (!r.erro && !r.geral && chaveDetalhe(r.detalhe) === row._baseChave) {
            const det = detBase();
            row._baseChave = chaveDetalhe(det);
            row._ed.definir(det, { numeros: true });
          }
        }
        cobertura(row);
      });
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
  ${opts.detalhar ? `<div class="tms-at-fin" role="group" aria-label="Finalidade (opcional)">${Object.keys(FINALIDADES).map(k => `<button type="button" data-at-fin="${k}" aria-pressed="false">${FINALIDADES[k].icon} ${esc(FINALIDADES[k].label)}</button>`).join('')}</div>` : ''}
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
  ${opts.detalhar ? '<div class="tms-at-cov"></div><div class="tms-at-ed" hidden></div>' : ''}
  <div class="tms-at-res" aria-live="polite"></div>`;
      listaEl.appendChild(row);
      const f = campos(row);
      const q = Number(it.questoes), a = Number(it.acertos);
      if (q > 0) { f.q.value = q; f.a.value = Math.min(q, Math.max(0, a || 0)); f.e.value = q - Number(f.a.value); }
      const [h, m] = String(it.tempo || '').split(':').map(Number);
      if (h) f.h.value = h;
      if (m) f.m.value = m;
      if (f.nome) f.nome.value = it.nome || '';
      if (opts.detalhar) {
        row._fin = FINALIDADES[it.finalidade] ? it.finalidade : null;
        const det = it.detalhe && Array.isArray(it.detalhe.materias) ? it.detalhe : null;
        row._geral = !!det && !det.materias.length;
        row._det = det && det.materias.length ? det : null;
        row._ed = null;
        // Total que já é a soma do detalhamento: segue tracejado (acompanha a
        // soma); qualquer outro total guardado vale como digitado.
        if (q > 0) {
          const sm = row._det ? somaDetalhe(row._det) : null;
          if (sm && sm.temNum && sm.q === q && sm.a === Number(f.a.value)) [f.q, f.a, f.e].forEach(el => el.classList.add('tms-auto'));
          else f.q.dataset.manual = '1';
        }
        pintarFin(row);
      }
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
        const item = { id: row.dataset.id || null, agendadoId: row.dataset.agendado || null, tipo: row.dataset.tipo, questoes: q, acertos: a, tempo, nome: f.nome ? f.nome.value.trim() : '' };
        if (opts.detalhar) {
          const d = detDaLinha(row);
          if (d.erro) { if (!row._aberto) abrirEditor(row); return { itens, erro: `${d.erro} (no detalhamento ${doTipo})`, el: d.el || f.q }; }
          const sm = d.somas;
          if (sm && sm.temNum) {
            if (sm.q > q) return { itens, erro: `As questões por assunto ${doTipo} somam ${sm.q}, mais que o total (${q}). Corrija o total — ou apague-o, que ele soma sozinho.`, el: f.q };
            if (sm.a > a || (a - sm.a) > (q - sm.q)) return { itens, erro: `Os acertos por assunto ${doTipo} não fecham com o total. Corrija o total — ou apague-o, que ele soma sozinho.`, el: f.a };
          }
          item.finalidade = row._fin || null;
          item.detalhe = d.geral ? { materias: [] } : (d.detalhe || null);
        }
        itens.push(item);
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
        const fin = opts.detalhar && FINALIDADES[row._fin] ? ` de ${FINALIDADES[row._fin].nome}` : '';
        return `${t.icon} ${esc(t.nome)}${fin} ${a}/${q} (${Math.round(a / q * 100)}%)`;
      }).filter(Boolean).join(' · ');
    }

    host.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || !host.contains(b)) return;
      const row = b.closest('.tms-at-item');
      if (b.closest('.tms-at-ed')) return;   // botões do editor de assunto
      if (b.dataset.atTipo && row) { setTipo(row, b.dataset.atTipo); row.dataset.agendado = ''; montarAgenda(row); mudou(); }
      else if (b.dataset.atFin && row) { row._fin = row._fin === b.dataset.atFin ? null : b.dataset.atFin; pintarFin(row); mudou(); }
      else if (b.dataset.at === 'detalhar' && row) { abrirEditor(row); const s = row.querySelector('.tms-at-ed select, .tms-at-ed button'); if (s) { try { s.focus(); } catch (err) {} } }
      else if (b.dataset.at === 'recolher' && row) { row._aberto = false; const box = row.querySelector('.tms-at-ed'); if (box) box.hidden = true; cobertura(row); }
      else if (b.dataset.at === 'voltar' && row) voltarBase(row);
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
      if (el === f.q || el === f.a || el === f.e) {
        sincronizar(f.q, f.a, f.e, el === f.e ? 'e' : el === f.q ? 'q' : 'a');
        if (opts.detalhar) {
          // Digitou no total: vale o digitado. Apagou tudo: volta a somar.
          [f.q, f.a, f.e].forEach(x => x.classList.remove('tms-auto'));
          f.q.dataset.manual = [f.q, f.a, f.e].some(x => String(x.value || '').trim()) ? '1' : '';
          if (!f.q.dataset.manual && row._ed) { row._ed.recalcular(); return; }
          if (row._ed) row._ed.recalcular();
        }
      }
      if (el === f.nome) f.nome.dataset.auto = '';
      if (row._ed && el.closest('.tms-at-ed')) return;   // o editor já avisou (aoMudar)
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
      atualizarAgenda: () => linhas().forEach(montarAgenda),
      atualizarBase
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
      // O que caiu (matéria › conteúdo › subtema), sem repetir o nome.
      const arv = arvore(s);
      let cont = arv.materias.length ? rotuloAssunto(s, arv) : nomeConteudo(s);
      if (cont && norm(cont) === norm(nome)) cont = '';
      if (cont) linha2.push(`${!arv.materias.length && s.conteudoId === TODOS ? '📚' : '📖'} ${esc(cont)}`);
      const fin = finalidadeDe(s);
      if (fin) linha2.unshift(`${FINALIDADES[fin].icon} ${esc(FINALIDADES[fin].label)}`);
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
    FINALIDADES, finalidadeDe, chipFinalidade, arvore, porAssunto, pontosDe, rotuloAssunto, htmlArvore, autoNome, detalheLegado, catalogo, rotuloTipos, corPct,
    abrir, fechar, aberto, onChange, painel, agenda,
    chipTipo, chipStatus, chipNivel, esc, norm, hoje, fmtData, fmtDataNum, fmtDataSemana, fmtRelativo, fmtTempo, plural, somarDias, diasEntre
  };
})();
