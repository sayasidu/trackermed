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
 * `tipo`, valem como 'simulado':
 *   { id, tipo: 'simulado' | 'prova' | 'diagnostico', materia, questoes,
 *     acertos, tempo: 'HH:MM' | '', data: 'YYYY-MM-DD', planoId, planoNome,
 *     conteudoId, conteudoNome, ts,
 *     areas?: [{ nome, questoes, acertos }] }      // só no diagnóstico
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

  const TIPOS = {
    simulado:    { label: 'Simulado',    icon: '📝' },
    prova:       { label: 'Prova',       icon: '🎓' },
    diagnostico: { label: 'Diagnóstico', icon: '🩺' }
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
  function isoDeTs(ts) {
    const d = new Date(Number(ts) || 0);
    if (isNaN(d.getTime()) || !ts) return '';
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
  const tipoDe = s => (s && TIPOS[s.tipo]) ? s.tipo : 'simulado';
  const dataDe = s => (s && s.data) || isoDeTs(s && s.ts);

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
  // Diagnósticos do mais antigo para o mais novo.
  function diagnosticos() {
    return load().filter(s => tipoDe(s) === 'diagnostico').sort((x, y) =>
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
    return `<span class="tms-chip ${esc(tipo)}">${t.icon} ${esc(t.label)}</span>`;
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
.tms-box input[type="text"], .tms-box input[type="number"], .tms-box input[type="date"], .tms-box select { width: 100%; min-width: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); color: var(--text); font: inherit; font-size: 14px; transition: border-color .2s, box-shadow .2s; }
.tms-box input:focus, .tms-box select:focus { outline: none; border-color: var(--cobalt); box-shadow: var(--ring, 0 0 0 3px rgba(194,37,92,.3)); }
.tms-box button:focus-visible { outline: 2px solid var(--cobalt); outline-offset: 2px; }
.tms-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.tms-row3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; }
.tms-hint { font-size: 12px; color: var(--text-mute); margin-top: 6px; line-height: 1.45; }
.tms-seg { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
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
.tms-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--border); }
.tms-cancel { background: transparent; border: 1px solid var(--border); color: var(--text); padding: 10px 18px; font: inherit; font-size: 13px; border-radius: 8px; cursor: pointer; }
.tms-cancel:hover { border-color: var(--text); }
.tms-save { background-image: var(--grad-brand, linear-gradient(120deg, #C2255C, #7C5CFC)); color: #fff; border: 0; padding: 10px 22px; font: inherit; font-size: 13px; font-weight: 600; border-radius: 8px; cursor: pointer; box-shadow: var(--sh-glow, none); transition: transform .2s, box-shadow .2s; }
.tms-save:hover { transform: translateY(-2px); }
@media (max-width: 600px) {
  .tms-backdrop { padding: 10px; align-items: flex-end; }
  .tms-box { padding: 22px 18px 18px; max-height: 94vh; border-radius: 14px 14px 10px 10px; }
  .tms-box h2 { font-size: 22px; }
  .tms-row2 { grid-template-columns: 1fr; gap: 0; }
  .tms-row3 { gap: 8px; }
  .tms-seg button { font-size: 12px; padding: 10px 2px; }
  .tms-area-head { display: none; }
  .tms-area { grid-template-columns: repeat(3, minmax(0, 1fr)) 52px; gap: 6px; padding: 10px; border: 1px solid var(--border); border-radius: 10px; }
  .tms-area .tms-nome { grid-column: 1 / 4; }
  .tms-area .tms-rm { grid-column: 4; grid-row: 1; justify-self: end; }
  .tms-cell > span { display: block; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; font-weight: 600; color: var(--text-mute); margin-bottom: 3px; text-align: center; }
  .tms-area .tms-pct { align-self: end; padding-bottom: 11px; }
  .tms-area-total { grid-template-columns: minmax(0, 1fr) auto auto auto auto; gap: 10px; }
  .tms-area-total span:last-child { display: none; }
  .tms-actions { position: sticky; bottom: -18px; background: var(--surface); margin: 18px -18px -18px; padding: 12px 18px 16px; }
  .tms-actions button { flex: 1; }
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
}`;
  function ensureStyle() {
    if (document.getElementById('tmsStyle')) return;
    const st = document.createElement('style');
    st.id = 'tmsStyle';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  // ---- modal de registro ----------------------------------------------------
  const st = { id: null, rec: null, tipo: 'simulado', travado: false, foco: null, opts: {} };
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
    <div class="tms-field">
      <span class="tms-lbl" id="tmsTipoLbl">Tipo</span>
      <div class="tms-seg" id="tmsSeg" role="radiogroup" aria-labelledby="tmsTipoLbl">
        <button type="button" role="radio" data-tipo="simulado">${TIPOS.simulado.icon} Simulado</button>
        <button type="button" role="radio" data-tipo="prova">${TIPOS.prova.icon} Prova</button>
        <button type="button" role="radio" data-tipo="diagnostico">${TIPOS.diagnostico.icon} Diagnóstico</button>
      </div>
      <div class="tms-hint" id="tmsTipoDica"></div>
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
      <div class="tms-field"><label for="tmsData">Data</label><input type="date" id="tmsData"></div>
    </div>
    <div class="tms-preview" id="tmsPreview" aria-live="polite"></div>
    <div class="tms-erro" id="tmsErro" role="alert"></div>
    <div class="tms-actions">
      <button type="button" class="tms-cancel" data-tms="fechar">Cancelar</button>
      <button type="submit" class="tms-save" id="tmsSalvar">Salvar</button>
    </div>
  </form>
</div>`;
    document.body.appendChild(modal);

    modal.addEventListener('mousedown', e => { modal._alvoDown = e.target; });
    modal.addEventListener('click', e => {
      // Fecha só se o clique começou e terminou no fundo (arrastar texto não fecha).
      if (e.target === modal && modal._alvoDown === modal) { fechar(); return; }
      const b = e.target.closest('[data-tms], [data-tipo], [data-preset]');
      if (!b || !modal.contains(b)) return;
      if (b.dataset.tipo) { if (!b.disabled) setTipo(b.dataset.tipo); }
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
  function mostrarErro(msg, el) {
    const box = $('tmsErro');
    if (!box) return;
    box.textContent = msg || '';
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
    const editando = !!st.id;
    $('tmsTitulo').innerHTML = editando
      ? `Editar <i>${diag ? 'diagnóstico' : tipo === 'prova' ? 'prova' : 'simulado'}</i>`
      : (diag ? 'Simulado <i>diagnóstico</i>' : `Registrar <i>${tipo === 'prova' ? 'prova' : 'simulado'}</i>`);
    $('tmsSub').textContent = diag
      ? 'Seu ponto de partida por área do conhecimento. O percentual e os erros são calculados automaticamente.'
      : 'O percentual, os erros e a classificação são calculados automaticamente.';
    // Nome sugerido para um diagnóstico novo (sem atropelar o que foi digitado).
    const nomeEl = $('tmsNome');
    if (!editando) {
      if (diag && (!nomeEl.value.trim() || nomeEl.dataset.auto === '1')) {
        const n = diagnosticos().length;
        nomeEl.value = n ? `Diagnóstico ${n + 1}` : 'Diagnóstico inicial';
        nomeEl.dataset.auto = '1';
      } else if (!diag && nomeEl.dataset.auto === '1') {
        nomeEl.value = '';
        nomeEl.dataset.auto = '';
      }
    }
    popularSugestoes();
    if (diag) montarPresets();
    atualizar();
  }

  function abrir(opts) {
    opts = opts || {};
    ensureModal();
    const rec = opts.id ? get(opts.id) : null;
    st.id = rec ? rec.id : null;
    st.rec = rec ? Object.assign({}, rec) : null;
    st.opts = opts;
    st.foco = document.activeElement;
    $('tmsForm').reset();
    const nomeEl = $('tmsNome');
    nomeEl.dataset.auto = '';
    nomeEl.oninput = () => { nomeEl.dataset.auto = ''; };
    mostrarErro('');

    const tipo = rec ? tipoDe(rec) : (TIPOS[opts.tipo] ? opts.tipo : 'simulado');
    // Na edição, diagnóstico continua diagnóstico (a tabela por área não tem
    // equivalente nos outros tipos); simulado e prova trocam livremente.
    modal.querySelectorAll('#tmsSeg button').forEach(b => {
      b.disabled = !!rec && ((tipo === 'diagnostico') !== (b.dataset.tipo === 'diagnostico'));
    });

    const foco = focoId();
    const temFoco = foco && planos().some(p => p.id === foco);
    if (rec) {
      nomeEl.value = rec.materia || '';
      popularPlano(rec.planoId, rec.planoNome);
      popularConteudos(rec.planoId, rec.conteudoId || '', rec.conteudoNome || '');
      const r = resumo(rec);
      if (r.q) { $('tmsQ').value = r.q; $('tmsA').value = r.a; $('tmsE').value = r.e; }
      const [h, m] = String(rec.tempo || '').split(':').map(Number);
      if (h) $('tmsH').value = h;
      if (m) $('tmsM').value = m;
      $('tmsData').value = rec.data || hoje();
      montarAreas(tipo === 'diagnostico' ? (rec.areas || []) : null);
    } else {
      popularPlano(temFoco ? foco : '');
      popularConteudos(temFoco ? foco : '', opts.conteudoId || '');
      // Registro novo nasce com a data de hoje — ou com a que a página pedir
      // (o Histórico passa o dia selecionado na semana).
      $('tmsData').value = /^\d{4}-\d{2}-\d{2}$/.test(opts.data || '') ? opts.data : hoje();
      // Diagnóstico novo já nasce com as áreas do anterior, pra comparação casar.
      const ds = diagnosticos().filter(d => Array.isArray(d.areas) && d.areas.length);
      montarAreas(ds.length ? ds[ds.length - 1].areas.map(ar => ({ nome: ar.nome })) : null);
    }
    setTipo(tipo);
    modal.classList.add('open');
    // Leva o foco ao nome — a não ser que a janela já tenha fechado ou que o
    // foco já esteja em algum campo dela (não rouba o que está sendo digitado).
    setTimeout(() => {
      try {
        if (!aberto() || modal.contains(document.activeElement)) return;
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
    if (f && !document.contains(f) && f.dataset && f.dataset.sid) {
      const velho = f;
      f = [...document.querySelectorAll('button[data-sid]')].find(b => b.dataset.sid === velho.dataset.sid && b.dataset.act === velho.dataset.act) || null;
    }
    if (f && f.focus && document.contains(f)) { try { f.focus(); } catch (e) {} }
  }
  const aberto = () => !!(modal && modal.classList.contains('open'));

  function salvar() {
    const tipo = st.tipo;
    const nome = $('tmsNome').value.trim();
    if (!nome) return mostrarErro(tipo === 'diagnostico' ? 'Dê um nome para o diagnóstico.' : 'Informe a matéria ou o nome.', $('tmsNome'));

    const hEl = $('tmsH'), mEl = $('tmsM');
    if (invalido(hEl) || invalido(mEl) || intDe(hEl) > 23 || intDe(mEl) > 59) return mostrarErro('Tempo gasto: use horas de 0 a 23 e minutos de 0 a 59.', hEl);
    const h = intDe(hEl) || 0, m = intDe(mEl) || 0;
    const tempo = (h || m) ? pad2(h) + ':' + pad2(m) : '';
    const data = $('tmsData').value || hoje();

    const planoSel = $('tmsPlano');
    const planoId = planoSel.value || null;
    const planoOpt = planoSel.selectedOptions[0];
    const planoNome = planoId && planoOpt ? (planoOpt.dataset.nome || '') : '';

    let dados;
    if (tipo === 'diagnostico') {
      const r = lerAreas();
      if (r.erro) return mostrarErro(r.erro, r.el);
      dados = { tipo, materia: nome, questoes: r.q, acertos: r.a, areas: r.areas, tempo, data, planoId, planoNome, conteudoId: TODOS, conteudoNome: TODOS_NOME };
    } else {
      const qEl = $('tmsQ'), aEl = $('tmsA');
      if (invalido(qEl) || invalido(aEl) || invalido($('tmsE'))) return mostrarErro('Use números inteiros em questões, acertos e erros.', qEl);
      const q = intDe(qEl), a = intDe(aEl);
      if (isNaN(q) || q < 1) return mostrarErro('Informe a quantidade de questões.', qEl);
      if (isNaN(a)) return mostrarErro('Informe os acertos (ou os erros).', aEl);
      if (a > q) return mostrarErro('Acertos não pode ser maior que o total de questões.', aEl);
      const contSel = $('tmsCont');
      const conteudoId = contSel.value || null;
      const contOpt = contSel.selectedOptions[0];
      const conteudoNome = conteudoId === TODOS ? TODOS_NOME : (conteudoId && contOpt ? (contOpt.dataset.nome || contOpt.textContent) : '');
      dados = { tipo, materia: nome, questoes: q, acertos: a, tempo, data, planoId, planoNome, conteudoId, conteudoNome };
    }

    const list = load();
    let salvo;
    const i = st.id ? list.findIndex(x => x.id === st.id) : -1;
    if (i >= 0) {
      salvo = Object.assign({}, list[i], dados);
      if (tipo !== 'diagnostico') delete salvo.areas;
      list[i] = salvo;
    } else if (st.id && st.rec) {
      // O registro em edição foi apagado em outra aba ou aparelho com esta
      // janela aberta. Ele volta com o mesmo id (e não como um registro novo):
      // se o "Desfazer" de lá também for usado, não ficam duas cópias.
      salvo = Object.assign({}, st.rec, dados);
      if (tipo !== 'diagnostico') delete salvo.areas;
      list.unshift(salvo);
    } else {
      salvo = Object.assign({ id: uid() }, dados, { ts: Date.now() });
      list.unshift(salvo);
    }
    if (!save(list)) return mostrarErro('Não foi possível salvar — o armazenamento do navegador está cheio ou bloqueado.');
    const novo = !st.id;
    const aoSalvar = st.opts && st.opts.aoSalvar;
    fechar();
    const rot = TIPOS[tipo].label;
    toast(`${rot} ${novo ? 'registrad' : 'atualizad'}${tipo === 'prova' ? 'a' : 'o'} ✓`, { tipo: 'ok' });
    if (typeof aoSalvar === 'function') { try { aoSalvar(salvo, novo); } catch (e) {} }
  }

  function toast(msg, opts) {
    if (window.TrackerMedUI && typeof window.TrackerMedUI.toast === 'function') window.TrackerMedUI.toast(msg, opts);
  }
  // Apaga com confirmação e oferece "Desfazer".
  function apagar(id) {
    const s = get(id);
    if (!s) return false;
    const t = TIPOS[tipoDe(s)].label.toLowerCase();
    if (!confirm(`Apagar ${tipoDe(s) === 'prova' ? 'a' : 'o'} ${t} "${s.materia || 'sem nome'}"?`)) return false;
    const removido = remover(id);
    toast(`${TIPOS[tipoDe(s)].label} apagad${tipoDe(s) === 'prova' ? 'a' : 'o'}.`, { acao: { rotulo: 'Desfazer', fn: () => restaurar(removido) } });
    return true;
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
  // 'largo'): resumo, último diagnóstico e os registros mais recentes, com
  // Editar/Excluir. Não guarda nada próprio — lê e grava a chave de sempre —,
  // por isso o que é registrado numa página já está na outra.
  //   TrackerMedSimulados.painel(elementoOuId, { layout: 'coluna' | 'largo', max: 5 })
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
  function desenharPainel(p) {
    const el = p.el;
    const todos = ordenar(load());
    // O resumo conta só simulados e provas; o diagnóstico tem o cartão dele.
    let n = 0, q = 0, a = 0;
    todos.forEach(s => { if (tipoDe(s) !== 'diagnostico') { const r = resumo(s); n++; q += r.q; a += r.a; } });
    // Se o foco estava dentro do painel (botão ou link), volta para o
    // equivalente depois do redesenho — o teclado não é jogado pro topo da página.
    const ativo = document.activeElement;
    let foco = null;
    if (ativo && ativo !== el && el.contains(ativo) && ativo.classList) {
      const d = ativo.dataset || {};
      const item = ativo.closest('.tms-p-item');
      foco = {
        sid: d.sid || '', act: d.act || '', mais: d.p === 'mais',
        link: ativo.classList.contains('tms-p-diag') ? '.tms-p-diag' : (ativo.classList.contains('tms-p-link') ? '.tms-p-link' : ''),
        pos: item ? [...item.parentNode.children].indexOf(item) : -1
      };
    }

    let html = `<div class="tms-painel tms-painel--${p.opts.layout === 'largo' ? 'largo' : 'coluna'}"><div class="tms-p-topo">
<div class="tms-p-resumo" role="group" aria-label="Resumo dos simulados e provas">
  <div><b>${n}</b><span>${plural(n, 'registro', 'registros')}</span></div>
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
    if (!todos.length) {
      html += '<div class="tms-p-vazio">Nenhum simulado ou prova registrado.<br>Clique em <b>+ Registrar</b> pra começar seu histórico.</div>';
    } else {
      const visiveis = todos.slice(0, p.limite);
      const resto = todos.length - visiveis.length;
      html += `<ul class="tms-p-lista" aria-label="Simulados e provas mais recentes">${visiveis.map(itemPainel).join('')}</ul><div class="tms-p-pe">` +
        (resto > 0 ? `<button type="button" class="tms-p-mais" data-p="mais">Mostrar mais ${Math.min(resto, p.opts.max)}</button>` : '') +
        '<a class="tms-p-link" href="simulados.html">Ver tudo em Simulados →</a></div>';
    }
    el.innerHTML = html + '</div>';

    if (foco) {
      let alvo = null;
      if (foco.link) alvo = el.querySelector(foco.link);
      else if (foco.mais) alvo = el.querySelector('.tms-p-mais');
      else if (foco.sid) alvo = [...el.querySelectorAll('button[data-sid]')].find(b => b.dataset.sid === foco.sid && b.dataset.act === foco.act) || null;
      // O registro focado saiu da lista (foi apagado): o foco passa ao vizinho.
      if (!alvo && foco.pos >= 0) {
        const itens = el.querySelectorAll('.tms-p-item');
        const vizinho = itens[Math.min(foco.pos, itens.length - 1)];
        alvo = vizinho ? vizinho.querySelector('button') : null;
      }
      if (!alvo) alvo = el.querySelector('.tms-p-link, .tms-p-diag');
      if (alvo) { try { alvo.focus({ preventScroll: true }); } catch (e) {} }
    }
  }
  function cliquePainel(p, e) {
    const b = e.target.closest ? e.target.closest('button[data-act], button[data-p]') : null;
    if (!b || !p.el.contains(b)) return;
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
    const id = b.dataset.sid;
    // Registro apagado em outra aba ou aparelho com este painel ainda na tela.
    if (!get(id)) { desenharPainel(p); toast('Esse registro não existe mais — a lista foi atualizada.'); return; }
    if (b.dataset.act === 'edit') abrir({ id });
    else if (b.dataset.act === 'del') apagar(id);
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
      p = { el, opts: {}, limite: 0 };
      paineis.push(p);
      el.addEventListener('click', e => cliquePainel(p, e));
    }
    const o = Object.assign({ layout: 'coluna', max: 5 }, opts || {});
    o.max = Math.max(1, Math.round(Number(o.max)) || 5);
    p.opts = o;
    p.limite = o.max;
    ensureStyle();
    onChange(redesenharPaineis);
    desenharPainel(p);
    return { redesenhar: () => desenharPainel(p) };
  }

  if (document.head) ensureStyle();
  else document.addEventListener('DOMContentLoaded', ensureStyle);

  window.TrackerMedSimulados = {
    KEY, TODOS, TODOS_NOME, META, AMOSTRA_MIN, TIPOS, NIVEIS, PLANO_ICON, AREAS_PADRAO,
    load, save, get, remover, restaurar, apagar, ordenar, tipoDe, dataDe, resumo, classificar, nivelDe,
    planos, focoId, conteudosDoPlano, materiasDoPlano, nomePlano, iconePlano, nomeConteudo,
    analisar, diagnosticos, evolucao,
    abrir, fechar, aberto, onChange, painel,
    chipTipo, chipNivel, esc, norm, hoje, fmtData, fmtDataNum, fmtTempo, plural
  };
})();
