/* TrackerMed · sessões de revisão — motor compartilhado.
 *
 * Carregado por revisoes.html e historico.html. É o único lugar que registra,
 * edita e apaga a SESSÃO de uma revisão (o ato de revisar): data, tempo em
 * horas e minutos, o que foi revisado e as atividades feitas (questões,
 * resumos, revisão teórica…). Serve tanto pra revisão feita sem o cronômetro
 * quanto pra corrigir a que o cronômetro contou sozinho.
 *
 * Onde mora cada coisa (nenhuma informação é guardada em duplicidade):
 *   - A revisão é a entrada do feed `historicoEstudos` (a mesma que a página
 *     Revisões lista): filha agendada (scheduled + parentId + revisaoOrdem) ou
 *     revisão única (revConfigured, sem intervalos).
 *   - O TEMPO da sessão vive num bloco só do planejamento
 *     (`trackermed.plan.v1`, ou no snapshot do plano onde ele já está), com
 *     tipo 'revisao' e `revHistId` apontando pra entrada. É desse bloco que
 *     Home, Dashboard, Gráficos e Histórico somam as horas — então registrar
 *     ou editar aqui nunca cria um segundo bloco: o vínculo é procurado antes
 *     (revBlocoId → blocoId → revHistId → parentId+revisaoOrdem).
 *   - Questões feitas na revisão viram UM registro em Simulados
 *     (fromRevisao + revHistId), atualizado no lugar quando a sessão muda. O
 *     registro tem tipo (simulado ou bloco de questões — novo nasce bloco) e o
 *     tempo de resolução (sem ele, vale o tempo da revisão). Os campos são o
 *     componente compartilhado TrackerMedSimulados.campoQuestoes.
 *
 * Campos que a sessão grava na entrada do feed (todos opcionais; entradas
 * antigas continuam valendo):
 *   { concluido: true, minutos, realizadaEm: 'AAAA-MM-DD',
 *     sessaoConteudo, atividades: ['questoes', 'resumo', …], atividadeOutra,
 *     questoes, acertos, percentual, classificacao, classificacaoLabel,
 *     metodoRevisao (legado), revBlocoId, finalizadoEm, editadoEm,
 *     minutosEstimados (o "tempo estimado" de antes do registro),
 *     origemRegistro: 'sessao' (revisão avulsa criada já como feita) }
 *
 * Campos do CONTEÚDO (o estudo concluído que vai pras revisões):
 *   { concluidoEm: 'AAAA-MM-DD' (dia REAL em que o estudo terminou — a base
 *     das revisões), registradoEm (ms: quando foi lançado como concluído),
 *     revConfigured + revConfiguradaEm (ms) + revReconfiguradaEm (ms): a
 *     etapa "revisões configuradas", revOffsets, metodologia, isParent }
 *   configurar(id, intervalos, dataDeConclusao) e rebasear(id, novaData)
 *   recalculam as revisões pendentes a partir da data de conclusão e
 *   preservam as que já têm sessão.
 *
 * API: window.TrackerMedRevisoes — ver o fim do arquivo.
 */
(function () {
  'use strict';
  if (window.TrackerMedRevisoes) return;

  const HIST_KEY = 'historicoEstudos';
  const PLAN_KEY = 'trackermed.plan.v1';
  const SNAP_KEY = 'trackermed.semestres.v1';
  const FOCO_KEY = 'trackermed.semestreAtivo.v1';
  const PLANOS_KEY = 'trackermed.planos.v1';
  const DISC_KEY = 'trackermed.disciplinas.v1';
  const SIM_KEY = 'trackermed.simulados.v2';
  const EVENTO = 'tmrevisoes';

  // Atividades de uma sessão de revisão. `legado` casa com o método gravado
  // pelo modal "Como você revisou?" do cronômetro (metodoRevisao).
  const ATIVIDADES = [
    { key: 'questoes',   icon: '📝', nome: 'Resolução de questões', curto: 'questões' },
    { key: 'resumo',     icon: '📄', nome: 'Leitura de resumos',    curto: 'resumos', legado: 'leitura' },
    { key: 'teoria',     icon: '📖', nome: 'Revisão teórica',       curto: 'teoria' },
    { key: 'flashcards', icon: '🃏', nome: 'Flashcards',            curto: 'flashcards' },
    { key: 'mapa',       icon: '🧠', nome: 'Mapa mental / esquema', curto: 'mapa mental' },
    { key: 'video',      icon: '🎬', nome: 'Videoaula',             curto: 'videoaula' },
    { key: 'erros',      icon: '✍️', nome: 'Caderno de erros',      curto: 'caderno de erros' },
    { key: 'outro',      icon: '✦',  nome: 'Outra',                 curto: 'outra' }
  ];
  const ATV = {};
  ATIVIDADES.forEach(a => { ATV[a.key] = a; });
  const LEGADO = { questoes: 'questoes', flashcards: 'flashcards', leitura: 'resumo' };

  // Mesmas sequências de revisoes.html (só pra saber se a entrada é uma base
  // com filhas — essa não é uma revisão em si).
  const PRESET_OFFSETS = { 'nenhuma': [], '3-revisoes': [1, 7, 30], '5-revisoes': [1, 3, 7, 14, 30], '4-revisoes': [1, 7, 30, 60], '6-revisoes': [1, 3, 7, 15, 30, 60], 'custom': [] };

  // ---- utilidades ------------------------------------------------------------
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function jparse(s, f) { try { const v = JSON.parse(s); return v == null ? f : v; } catch (e) { return f; } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function nowCuiaba() { return (window.TrackerMedTime && window.TrackerMedTime.now()) || new Date(); }
  function keyOf(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function hoje() { return (window.TrackerMedTime && window.TrackerMedTime.todayKey()) || keyOf(new Date()); }
  function parseISO(s) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
  function brToISO(br) { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(br || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; }
  function isoToBR(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; }
  function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function startOfWeek(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; }
  function weekKey(d) { return keyOf(startOfWeek(d)); }
  // Data (Cuiabá) de um instante em ms.
  function keyDeTs(ts) {
    if (!ts) return '';
    const T = window.TrackerMedTime;
    if (T && T.parts) { const p = T.parts(new Date(ts)); return p.year + '-' + pad2(p.month) + '-' + pad2(p.day); }
    return keyOf(new Date(ts));
  }
  function parseTime(t) { const p = String(t || '').split(':'); const h = +p[0], m = +p[1]; return (isFinite(h) ? h : 0) + (isFinite(m) ? m : 0) / 60; }
  function minToHHMM(m) { m = Math.max(0, Math.min(24 * 60 - 1, Math.round(m))); return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60); }
  function plural(n, s, p) { return n === 1 ? s : p; }
  function fmtMin(min) {
    min = Math.max(0, Math.round(min || 0));
    const h = Math.floor(min / 60), m = min % 60;
    return h > 0 ? `${h}h${pad2(m)}` : `${m}min`;
  }
  const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  function fmtDia(iso) {
    const d = parseISO(iso);
    if (!d) return '';
    if (iso === hoje()) return 'hoje';
    if (iso === keyOf(addDays(parseISO(hoje()), -1))) return 'ontem';
    return `${DIAS[d.getDay()]} ${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`;
  }
  function uid(p) { return (p || 'r') + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7); }
  function getPlannedMin(b) {
    if (b.minutos != null && b.minutos !== '') return parseInt(b.minutos) || 0;
    if (b.ini && b.fim) return Math.max(0, Math.round((parseTime(b.fim) - parseTime(b.ini)) * 60));
    return 0;
  }
  function getStudiedMin(b) {
    if (b.minutosFeitos != null) return parseInt(b.minutosFeitos) || 0;
    return b.feito ? getPlannedMin(b) : 0;
  }
  function classificar(pct) {
    if (pct < 70) return { key: 'refazer', label: 'Refazer' };
    if (pct <= 79) return { key: 'bom', label: 'Bom' };
    if (pct <= 84) return { key: 'muito-bom', label: 'Muito bom' };
    if (pct <= 89) return { key: 'extremamente-bom', label: 'Extremamente bom' };
    return { key: 'excelente', label: 'Excelente' };
  }
  function emitir() { try { window.dispatchEvent(new CustomEvent(EVENTO)); } catch (e) {} }

  // ---- feed de revisões --------------------------------------------------------
  function load() { const v = jparse(lsGet(HIST_KEY), []); return Array.isArray(v) ? v : []; }
  function saveHist(arr) { return lsSet(HIST_KEY, JSON.stringify(arr)); }
  function get(id) { return id ? (load().find(r => r && r.id === id) || null) : null; }
  function offsetsDe(r) {
    if (r && Array.isArray(r.revOffsets)) return r.revOffsets.slice();
    return (r && PRESET_OFFSETS[r.metodologia]) ? PRESET_OFFSETS[r.metodologia].slice() : [];
  }
  // Uma REVISÃO a fazer (e que, feita, tem uma sessão): a filha agendada de uma
  // sequência espaçada ou a revisão única. Base com filhas e estudo aguardando
  // configuração não são revisões em si — a mesma regra de revisoes.html.
  function ehItem(r) {
    return !!(r && r.revisar === true && (r.scheduled || (r.revConfigured && offsetsDe(r).length === 0)));
  }
  function isRevBloco(b) { return !!(b && (b.tipo === 'revisao' || b.revisao)); }
  // Data da revisão no calendário (a agendada, ou a única).
  function dataPrevista(r) { return brToISO(r && r.data) || ''; }

  // ---- blocos: plano em foco (chaves vivas) + planos fora de foco (snapshots) --
  // O bloco da sessão é procurado em todos os planos: se a revisão foi feita
  // quando outro plano estava em foco, o tempo dela continua no plano de lá.
  function carregarStores() {
    const list = [{ loc: 'live', plan: jparse(lsGet(PLAN_KEY), {}) || {} }];
    const foco = lsGet(FOCO_KEY);
    const planos = jparse(lsGet(PLANOS_KEY), []);
    const validos = {};
    (Array.isArray(planos) ? planos : []).forEach(p => { if (p && p.id) validos[p.id] = 1; });
    const snap = jparse(lsGet(SNAP_KEY), {}) || {};
    Object.keys(snap).forEach(pid => {
      if (pid === foco || !validos[pid]) return;
      const s = snap[pid];
      if (!s || !s.plan) return;
      const plan = jparse(s.plan, null);
      if (plan && typeof plan === 'object') list.push({ loc: pid, plan });
    });
    list.forEach(st => { if (typeof st.plan !== 'object' || Array.isArray(st.plan)) st.plan = {}; });
    return { list, snap };
  }
  function salvarStores(stores) {
    let ok = true, snapMudou = false;
    stores.list.forEach(st => {
      if (!st.dirty) return;
      if (st.loc === 'live') ok = lsSet(PLAN_KEY, JSON.stringify(st.plan)) && ok;
      else if (stores.snap[st.loc]) { stores.snap[st.loc].plan = JSON.stringify(st.plan); snapMudou = true; }
      st.dirty = false;
    });
    if (snapMudou) ok = lsSet(SNAP_KEY, JSON.stringify(stores.snap)) && ok;
    return ok;
  }
  function cadaBloco(stores, fn) {
    for (let si = 0; si < stores.list.length; si++) {
      const plan = stores.list[si].plan;
      for (const wk of Object.keys(plan)) {
        const arr = plan[wk];
        if (!Array.isArray(arr)) continue;
        for (let i = 0; i < arr.length; i++) { if (fn(arr[i], si, wk, i) === true) return true; }
      }
    }
    return false;
  }
  // Bloco de revisão ligado à entrada. Só aceita bloco do tipo revisão: uma
  // revisão única que nasceu de um estudo guarda em `blocoId` o bloco DAQUELE
  // estudo — que nunca pode receber o tempo da revisão.
  function acharEm(stores, r) {
    if (!r) return null;
    let achou = null;
    const pega = (b, si, wk, i) => { achou = { si, wk, idx: i, b, loc: stores.list[si].loc }; return true; };
    const ids = [r.revBlocoId, r.blocoId].filter(Boolean);
    for (const id of ids) {
      if (cadaBloco(stores, (b, si, wk, i) => (b && b.id === id && isRevBloco(b)) ? pega(b, si, wk, i) : false)) return achou;
    }
    if (cadaBloco(stores, (b, si, wk, i) => (isRevBloco(b) && b.revHistId === r.id) ? pega(b, si, wk, i) : false)) return achou;
    if (r.parentId && r.revisaoOrdem != null &&
        cadaBloco(stores, (b, si, wk, i) => (isRevBloco(b) && b.parentId === r.parentId && b.revisaoOrdem === r.revisaoOrdem) ? pega(b, si, wk, i) : false)) return achou;
    return null;
  }
  function acharBloco(rOuId) {
    const r = typeof rOuId === 'string' ? get(rOuId) : rOuId;
    const f = acharEm(carregarStores(), r);
    return f ? { loc: f.loc, wk: f.wk, b: f.b } : null;
  }
  function blocoPorId(stores, id) {
    let achou = null;
    cadaBloco(stores, (b, si, wk, i) => { if (b && b.id === id) { achou = { si, wk, idx: i, b, loc: stores.list[si].loc }; return true; } return false; });
    return achou;
  }

  // ---- leitura da sessão ---------------------------------------------------------
  function atividadesDe(r) {
    if (!r) return [];
    if (Array.isArray(r.atividades)) return r.atividades.filter(k => ATV[k]);
    const leg = LEGADO[r.metodoRevisao];
    return leg ? [leg] : [];
  }
  function loadSims() {
    const S = window.TrackerMedSimulados;
    if (S && S.load) return S.load();
    const v = jparse(lsGet(SIM_KEY), []);
    return Array.isArray(v) ? v.filter(s => s && typeof s === 'object') : [];
  }
  function saveSims(list) {
    const S = window.TrackerMedSimulados;
    if (S && S.save) return S.save(list);
    return lsSet(SIM_KEY, JSON.stringify(list));
  }
  function simsDe(revId) { return loadSims().filter(s => s && s.fromRevisao && s.revHistId === revId); }

  // Retrato da sessão de uma revisão, juntando o feed, o bloco e os simulados.
  // `minutos` vem do bloco quando ele existe — é o que as estatísticas somam.
  function sessaoDe(rOuId, stores) {
    const r = typeof rOuId === 'string' ? get(rOuId) : rOuId;
    if (!r) return null;
    const f = acharEm(stores || carregarStores(), r);
    const b = f ? f.b : null;
    const minBloco = b ? getStudiedMin(b) : 0;
    const minutos = b ? minBloco : (r.concluido ? (parseInt(r.minutos) || 0) : 0);
    const data = r.realizadaEm || (b && (b.feito || minBloco > 0) && b.data) || (r.concluido && r.finalizadoEm ? keyDeTs(r.finalizadoEm) : '') || (r.concluido ? dataPrevista(r) : '');
    const sims = simsDe(r.id);
    let questoes = null, acertos = null;
    const S = window.TrackerMedSimulados;
    const tipoQuestoes = sims.length ? ((S && S.tipoDe) ? S.tipoDe(sims[0]) : (sims[0].tipo || 'simulado')) : null;
    if (sims.length) {
      questoes = sims.reduce((s, x) => s + (parseInt(x.questoes) || 0), 0);
      acertos = sims.reduce((s, x) => s + (parseInt(x.acertos) || 0), 0);
    } else if (parseInt(r.questoes) > 0) {
      questoes = parseInt(r.questoes); acertos = parseInt(r.acertos) || 0;
    }
    return {
      feita: !!r.concluido,
      data, minutos,
      oque: r.sessaoConteudo != null ? r.sessaoConteudo : (r.conteudo || ''),
      atividades: atividadesDe(r),
      atividadeOutra: r.atividadeOutra || '',
      questoes, acertos, tipoQuestoes, simulado: sims[0] || null,
      bloco: b ? { id: b.id, loc: f.loc, wk: f.wk, feito: !!b.feito, studied: minBloco } : null,
      // Feita, com tempo, mas sem bloco: o tempo ainda não entra nas estatísticas.
      foraDasContas: !!(r.concluido && !b && (parseInt(r.minutos) || 0) > 0)
    };
  }
  function minutosDe(r, stores) { const s = sessaoDe(r, stores); return s ? s.minutos : 0; }

  function rotuloAtividades(lista, outra, curto) {
    return (lista || []).filter(k => ATV[k]).map(k => {
      const a = ATV[k];
      const nome = k === 'outro' && outra ? outra : (curto ? a.curto : a.nome);
      return `${a.icon} ${nome}`;
    });
  }
  // Linha-resumo da sessão (HTML já escapado) pra listas das páginas.
  function resumoHTML(rOuId, opts) {
    opts = opts || {};
    const r = typeof rOuId === 'string' ? get(rOuId) : rOuId;
    const s = sessaoDe(r, opts.stores);
    if (!s) return '';
    const partes = [];
    if (s.feita && s.data && opts.data !== false) partes.push(`✓ revisada ${s.data === hoje() || s.data === keyOf(addDays(parseISO(hoje()), -1)) ? '' : 'em '}${esc(fmtDia(s.data))}`);
    if (s.minutos > 0 && opts.tempo !== false) partes.push(`⏱ ${esc(fmtMin(s.minutos))}`);
    const atv = rotuloAtividades(s.atividades, s.atividadeOutra, true).map(esc);
    if (s.questoes > 0) {
      const pct = Math.round(s.acertos / s.questoes * 100);
      const i = s.atividades.indexOf('questoes');
      const ico = s.tipoQuestoes === 'questoes' ? '✅' : '📝';
      const txt = `${ico} ${s.acertos}/${s.questoes} questões (${pct}%)`;
      if (i >= 0) atv[i] = txt; else atv.unshift(txt);
    }
    partes.push(...atv);
    if (s.oque && r && s.oque.trim() !== (r.conteudo || '').trim()) partes.push(`“${esc(s.oque)}”`);
    return partes.join(' · ');
  }

  // ---- gravação ------------------------------------------------------------------
  function horarioEstimado(dataKey, minutos) {
    const slot = Math.max(5, minutos);
    let iniMin, fimMin;
    if (dataKey === hoje()) {
      const n = nowCuiaba();
      fimMin = n.getHours() * 60 + n.getMinutes();
      iniMin = Math.max(0, fimMin - slot);
    } else {
      iniMin = 19 * 60;
      fimMin = Math.min(24 * 60 - 1, iniMin + slot);
    }
    return { ini: minToHHMM(iniMin), fim: minToHHMM(fimMin) };
  }
  function moverPraSemana(stores, f, novo, dataKey) {
    const st = stores.list[f.si];
    const arr = st.plan[f.wk];
    const wkNovo = weekKey(parseISO(dataKey));
    if (wkNovo !== f.wk) {
      arr.splice(f.idx, 1);
      if (!Array.isArray(st.plan[wkNovo])) st.plan[wkNovo] = [];
      st.plan[wkNovo].push(novo);
    } else arr[f.idx] = novo;
    st.dirty = true;
  }
  // Grava (no lugar) o único registro de simulado ligado à revisão. Com
  // questões, atualiza o que existe (juntando duplicados antigos num só) ou
  // cria um; sem questões, remove o que havia — nada de registro fantasma.
  // extra: { tipo: 'simulado' | 'questoes', tempo: 'HH:MM' } — o tipo escolhido
  // e o tempo de resolução. Sem tempo, vale o tempo da revisão; sem tipo, o
  // registro mantém o dele (um novo nasce como bloco de questões).
  function gravarSimulado(r, questoes, acertos, minutos, dataKey, extra) {
    extra = extra || {};
    const list = loadSims();
    const idxs = [];
    list.forEach((s, i) => { if (s && s.fromRevisao && s.revHistId === r.id) idxs.push(i); });
    if (!(questoes > 0) && !idxs.length) return true;
    const h = Math.floor(minutos / 60), m = minutos % 60;
    if (questoes > 0) {
      const alvo = idxs.length ? list[idxs[0]] : { id: uid('sm'), fromRevisao: true, revHistId: r.id, ts: Date.now() };
      const tempo = /^\d{2}:\d{2}$/.test(extra.tempo || '') ? extra.tempo : pad2(h) + ':' + pad2(m);
      Object.assign(alvo, { materia: alvo.materia || r.materia || 'Revisão', questoes, acertos, tempo, data: dataKey });
      if (extra.tipo === 'simulado' || extra.tipo === 'questoes') alvo.tipo = extra.tipo;
      else if (!idxs.length) alvo.tipo = 'questoes';
      if (!idxs.length) list.unshift(alvo);
      for (let k = idxs.length - 1; k >= 1; k--) list.splice(idxs[k], 1);
    } else {
      for (let k = idxs.length - 1; k >= 0; k--) list.splice(idxs[k], 1);
    }
    return saveSims(list);
  }
  function metodoLegado(atv) {
    if (atv.indexOf('questoes') >= 0) return 'questoes';
    if (atv.indexOf('flashcards') >= 0) return 'flashcards';
    if (atv.indexOf('resumo') >= 0) return 'leitura';
    return null;
  }

  // Registra ou corrige a sessão de uma revisão.
  //   d = { revId? | blocoId? | novo?: { discId, materia, conteudo },
  //         data: 'AAAA-MM-DD', minutos, oque, atividades: [], atividadeOutra,
  //         questoes?, acertos? }
  // Devolve { ok: true, id } ou { ok: false, erro, campo }.
  function salvar(d) {
    d = d || {};
    const dataKey = d.data;
    const dt = parseISO(dataKey);
    if (!dt) return { ok: false, erro: 'Informe a data da revisão.', campo: 'data' };
    if (dataKey > hoje()) return { ok: false, erro: 'A data da revisão não pode estar no futuro — registre só o que já foi feito.', campo: 'data' };
    const minutos = Math.round(Number(d.minutos) || 0);
    if (!(minutos >= 1)) return { ok: false, erro: 'Informe o tempo dedicado à revisão (horas e/ou minutos).', campo: 'tempo' };
    if (minutos > 24 * 60) return { ok: false, erro: 'O tempo de uma sessão não pode passar de 24 horas.', campo: 'tempo' };
    const atividades = (Array.isArray(d.atividades) ? d.atividades : []).filter((k, i, a) => ATV[k] && a.indexOf(k) === i);
    const outra = atividades.indexOf('outro') >= 0 ? String(d.atividadeOutra || '').trim().slice(0, 80) : '';
    let questoes = parseInt(d.questoes), acertos = parseInt(d.acertos);
    if (atividades.indexOf('questoes') < 0) { questoes = NaN; acertos = NaN; }
    if (!isNaN(questoes) || !isNaN(acertos)) {
      if (!(questoes > 0)) return { ok: false, erro: 'Informe quantas questões você fez (ou deixe os dois campos em branco).', campo: 'questoes' };
      if (isNaN(acertos)) return { ok: false, erro: 'Informe quantas questões você acertou (ou deixe os dois campos em branco).', campo: 'acertos' };
      if (acertos < 0 || acertos > questoes) return { ok: false, erro: 'Os acertos precisam ficar entre 0 e o total de questões.', campo: 'acertos' };
    } else { questoes = 0; acertos = 0; }
    const tipoQ = (d.tipoQuestoes === 'simulado' || d.tipoQuestoes === 'questoes') ? d.tipoQuestoes : null;
    const tempoQ = /^\d{2}:\d{2}$/.test(d.tempoQuestoes || '') ? d.tempoQuestoes : '';
    if (questoes > 0 && tempoQ) {
      const [th, tm] = tempoQ.split(':').map(Number);
      if (th * 60 + tm > minutos) return { ok: false, erro: 'O tempo de resolução das questões passa do tempo dedicado à revisão. Ajuste um dos dois.', campo: 'tempo' };
    }

    const hist = load();
    const stores = carregarStores();
    let r = d.revId ? hist.find(x => x && x.id === d.revId) : null;
    if (d.revId && !r) return { ok: false, erro: 'Essa revisão não existe mais (foi apagada em outra aba?). Feche e abra de novo.' };
    let blocoAdotado = null;
    if (!r && d.blocoId) {
      // Bloco de revisão sem entrada no feed (dado antigo): cria a entrada e liga.
      blocoAdotado = blocoPorId(stores, d.blocoId);
      if (!blocoAdotado || !isRevBloco(blocoAdotado.b)) return { ok: false, erro: 'Essa sessão não existe mais. Feche e abra de novo.' };
      const b = blocoAdotado.b;
      r = hist.find(x => x && x.id === b.revHistId) || null;
      if (!r) {
        const disc = b.discId ? (jparse(lsGet(DISC_KEY), []) || []).find(x => x && x.id === b.discId) : null;
        r = { id: uid('r'), data: isoToBR(b.data || dataKey), materia: (disc && disc.nome) || b.matNome || 'Revisão', conteudo: b.conteudo || '',
              minutos: 0, concluido: false, revisar: true, manual: true, discId: b.discId || null,
              metodologia: 'nenhuma', revOffsets: [], isParent: false, revConfigured: true, revBlocoId: b.id };
        hist.push(r);
      }
    }
    if (!r) {
      const n = d.novo || {};
      const materia = String(n.materia || '').trim();
      const conteudo = String(n.conteudo || '').trim();
      if (!materia) return { ok: false, erro: 'Escolha a matéria da revisão.', campo: 'materia' };
      if (!conteudo) return { ok: false, erro: 'Informe o conteúdo ou tópico revisado.', campo: 'conteudo' };
      r = { id: uid('r'), data: isoToBR(dataKey), materia, conteudo, minutos: 0, concluido: false, revisar: true, manual: true,
            discId: n.discId || null, metodologia: 'nenhuma', revOffsets: [], isParent: false, revConfigured: true, origemRegistro: 'sessao' };
      hist.push(r);
    }
    if (!ehItem(r)) return { ok: false, erro: 'Esse item é um conteúdo-base, não uma revisão: configure as revisões dele (⚙ / ✎) e registre a sessão em cada uma.' };

    // ---- entrada do feed ----
    if (!r.concluido && r.minutosEstimados == null && (parseInt(r.minutos) || 0) > 0) r.minutosEstimados = parseInt(r.minutos) || 0;
    r.concluido = true;
    r.revisar = true;
    r.minutos = minutos;
    r.realizadaEm = dataKey;
    r.sessaoConteudo = String(d.oque == null ? (r.conteudo || '') : d.oque).trim().slice(0, 300);
    r.atividades = atividades;
    if (outra) r.atividadeOutra = outra; else delete r.atividadeOutra;
    const met = metodoLegado(atividades);
    if (met) r.metodoRevisao = met; else delete r.metodoRevisao;
    if (questoes > 0) {
      const pct = Math.round(acertos / questoes * 100), c = classificar(pct);
      Object.assign(r, { questoes, acertos, percentual: pct, classificacao: c.key, classificacaoLabel: c.label });
    } else { ['questoes', 'acertos', 'percentual', 'classificacao', 'classificacaoLabel'].forEach(k => { delete r[k]; }); }
    if (!r.finalizadoEm) r.finalizadoEm = Date.now();
    r.editadoEm = Date.now();
    r.registroManual = true;
    if (r.origemRegistro === 'sessao') r.data = isoToBR(dataKey);

    // ---- bloco (o tempo que entra nas estatísticas) ----
    const f = blocoAdotado || acharEm(stores, r);
    let blocoId;
    if (f) {
      const b = f.b;
      const novo = Object.assign({}, b, { feito: true, minutosFeitos: minutos, data: dataKey, dia: dt.getDay(), revHistId: r.id });
      if (b.registroRev) {
        novo.minutos = minutos;   // bloco nascido do registro: reservado = feito
        if (b.horaEstimada || blocoDataDe(f) !== dataKey) { Object.assign(novo, horarioEstimado(dataKey, minutos)); novo.horaEstimada = true; }
        else novo.fim = minToHHMM(parseTime(b.ini) * 60 + Math.max(5, minutos));
      } else if (b.minutos == null || b.minutos === '') {
        novo.minutos = getPlannedMin(b) || minutos;   // congela o que estava reservado
      }
      if (!novo.conteudo && r.conteudo) novo.conteudo = r.conteudo;
      moverPraSemana(stores, f, novo, dataKey);
      blocoId = b.id;
    } else {
      const st = stores.list[0];
      blocoId = uid('b-rev');
      const h = horarioEstimado(dataKey, minutos);
      const novo = {
        id: blocoId, tipo: 'revisao', revisao: true,
        discId: r.discId || null, matNome: r.materia || 'Revisão', conteudo: r.conteudo || '',
        dia: dt.getDay(), ini: h.ini, fim: h.fim, horaEstimada: true,
        feito: true, minutos, minutosFeitos: minutos, extra: true, data: dataKey,
        revHistId: r.id, registroRev: true, criadoEm: new Date().toISOString()
      };
      ['parentId', 'revisaoOrdem', 'revisaoTotal', 'revisaoOffset'].forEach(k => { if (r[k] != null) novo[k] = r[k]; });
      const wk = weekKey(dt);
      if (!Array.isArray(st.plan[wk])) st.plan[wk] = [];
      st.plan[wk].push(novo);
      st.dirty = true;
    }
    r.revBlocoId = blocoId;
    if (r.scheduled || !r.blocoId) r.blocoId = blocoId;

    if (!saveHist(hist) || !salvarStores(stores)) return { ok: false, erro: 'Não deu pra salvar — o armazenamento do navegador está cheio ou bloqueado.' };
    if (!gravarSimulado(r, questoes, acertos, minutos, dataKey, { tipo: tipoQ, tempo: tempoQ })) {
      emitir();
      return { ok: true, id: r.id, aviso: 'A revisão foi salva, mas o registro das questões em Simulados não pôde ser gravado.' };
    }
    emitir();
    return { ok: true, id: r.id };
  }
  function blocoDataDe(f) {
    const b = f.b;
    if (b.data) return b.data;
    const mon = parseISO(f.wk);
    if (!mon || b.dia == null) return '';
    return keyOf(addDays(mon, b.dia === 0 ? 6 : b.dia - 1));
  }

  // Apaga só a SESSÃO (a revisão volta a "a revisar", sem tempo): o bloco
  // agendado volta pro dia previsto sem tempo feito; o bloco que só existia por
  // causa do registro sai. Revisão avulsa criada já como feita sai inteira.
  function apagarSessao(revId) {
    const hist = load();
    const r = hist.find(x => x && x.id === revId);
    if (!r) return { ok: false };
    const stores = carregarStores();
    const f = acharEm(stores, r);
    let removido = null;
    if (f) {
      const st = stores.list[f.si];
      if (f.b.registroRev && !r.scheduled) {
        st.plan[f.wk].splice(f.idx, 1);
        st.dirty = true;
        removido = f.b.id;
      } else {
        const novo = Object.assign({}, f.b, { feito: false });
        delete novo.minutosFeitos;
        const prev = dataPrevista(r);
        if (r.scheduled && prev && parseISO(prev)) { novo.data = prev; novo.dia = parseISO(prev).getDay(); moverPraSemana(stores, f, novo, prev); }
        else { st.plan[f.wk][f.idx] = novo; st.dirty = true; }
      }
    }
    let lista = hist;
    if (r.origemRegistro === 'sessao') lista = hist.filter(x => x !== r);
    else {
      r.concluido = false;
      r.minutos = r.minutosEstimados || 0;
      ['realizadaEm', 'sessaoConteudo', 'atividades', 'atividadeOutra', 'questoes', 'acertos', 'percentual', 'classificacao', 'classificacaoLabel',
       'metodoRevisao', 'finalizadoEm', 'editadoEm', 'registroManual', 'minutosEstimados'].forEach(k => { delete r[k]; });
      if (removido) { if (r.revBlocoId === removido) delete r.revBlocoId; if (r.blocoId === removido) delete r.blocoId; }
    }
    saveHist(lista);
    salvarStores(stores);
    gravarSimulado(r, 0, 0, 0, '');
    emitir();
    return { ok: true, apagouEntrada: r.origemRegistro === 'sessao' };
  }

  // Blocos de REVISÃO ligados a uma entrada (pra quem apaga a revisão inteira).
  // Nunca devolve bloco de estudo, mesmo que a entrada aponte pra ele.
  function removerBlocosDe(ids) {
    const set = new Set(ids || []);
    if (!set.size) return;
    const hist = load().filter(r => r && set.has(r.id));
    const stores = carregarStores();
    const alvos = new Set();
    hist.forEach(r => { const f = acharEm(stores, r); if (f) alvos.add(f.b.id); });
    cadaBloco(stores, b => { if (isRevBloco(b) && set.has(b.revHistId)) alvos.add(b.id); return false; });
    if (!alvos.size) return;
    stores.list.forEach(st => {
      Object.keys(st.plan).forEach(wk => {
        const arr = st.plan[wk];
        if (!Array.isArray(arr)) return;
        const fica = arr.filter(b => !(b && alvos.has(b.id) && isRevBloco(b)));
        if (fica.length !== arr.length) { st.plan[wk] = fica; st.dirty = true; }
      });
    });
    salvarStores(stores);
    // As questões dessas revisões saem junto.
    const sims = loadSims();
    const restam = sims.filter(s => !(s && s.fromRevisao && set.has(s.revHistId)));
    if (restam.length !== sims.length) saveSims(restam);
  }

  // Revisões já feitas com tempo informado (registro manual antigo da página
  // Revisões) mas sem bloco: o tempo nunca entrou nas estatísticas. Cria o
  // bloco uma vez, com id derivado da entrada — rodar de novo (ou em outro
  // aparelho) não duplica. Só entra quem tem `finalizadoEm` (tempo realizado,
  // não estimativa).
  function reconciliar() {
    const hist = load();
    if (!hist.length) return false;
    const stores = carregarStores();
    let mudou = false;
    hist.forEach(r => {
      if (!ehItem(r) || !r.concluido || !r.finalizadoEm) return;
      const min = parseInt(r.minutos) || 0;
      if (min <= 0 || acharEm(stores, r)) return;
      const id = 'b-rev-' + r.id;
      const ja = blocoPorId(stores, id);
      if (ja) { r.revBlocoId = id; mudou = true; return; }
      const dataKey = r.realizadaEm || keyDeTs(r.finalizadoEm) || dataPrevista(r) || hoje();
      const dt = parseISO(dataKey);
      if (!dt) return;
      const h = { ini: '19:00', fim: minToHHMM(19 * 60 + Math.max(5, min)) };
      const novo = {
        id, tipo: 'revisao', revisao: true, discId: r.discId || null, matNome: r.materia || 'Revisão', conteudo: r.conteudo || '',
        dia: dt.getDay(), ini: h.ini, fim: h.fim, horaEstimada: true, feito: true, minutos: min, minutosFeitos: min,
        extra: true, data: dataKey, revHistId: r.id, registroRev: true
      };
      const wk = weekKey(dt);
      const st = stores.list[0];
      if (!Array.isArray(st.plan[wk])) st.plan[wk] = [];
      st.plan[wk].push(novo);
      st.dirty = true;
      r.revBlocoId = id;
      if (!r.blocoId) r.blocoId = id;
      if (!r.realizadaEm) r.realizadaEm = dataKey;
      mudou = true;
    });
    if (!mudou) return false;
    saveHist(hist);
    salvarStores(stores);
    return true;
  }

  // Números das revisões. O tempo soma os blocos de revisão de todos os planos
  // — exatamente o que Home, Dashboard e Gráficos contam.
  function resumo() {
    const stores = carregarStores();
    const hj = hoje();
    const seg = keyOf(startOfWeek(parseISO(hj)));
    const dom = keyOf(addDays(parseISO(seg), 6));
    const out = { minTotal: 0, minSemana: 0, minHoje: 0, sessoes: 0, feitas: 0, pendentes: 0, atrasadas: 0, deHoje: 0 };
    cadaBloco(stores, (b, si, wk) => {
      if (!isRevBloco(b)) return false;
      const m = getStudiedMin(b);
      if (m <= 0) return false;
      const dk = blocoDataDe({ b, wk });
      out.minTotal += m; out.sessoes++;
      if (dk >= seg && dk <= dom) out.minSemana += m;
      if (dk === hj) out.minHoje += m;
      return false;
    });
    load().forEach(r => {
      if (!ehItem(r)) return;
      if (r.concluido) { out.feitas++; return; }
      out.pendentes++;
      const dp = dataPrevista(r);
      if (dp && dp < hj) out.atrasadas++;
      else if (dp === hj) out.deHoje++;
    });
    return out;
  }
  function pendentes() {
    return load().filter(r => ehItem(r) && !r.concluido)
      .sort((a, b) => (dataPrevista(a) || '9999').localeCompare(dataPrevista(b) || '9999'));
  }

  // ---- conteúdo: data de conclusão e configuração das revisões ----------------
  // Um CONTEÚDO (o estudo concluído que vai pro cronograma de revisões) passa
  // por três etapas, cada uma com a sua marca:
  //   1. estudo concluído — `concluidoEm`, a data REAL em que terminou (não a do
  //      dia em que foi lançado no site; esse fica em `registradoEm`);
  //   2. revisões configuradas — `revConfigured` + `revConfiguradaEm`;
  //   3. as revisões em si, cada uma feita (ou não) no seu dia.
  // Configurar (etapa 2) nunca marca revisão nenhuma como feita.
  const REV_INI = '21:00', REV_FIM = '21:30';
  function rotuloOffset(d) { return d === 1 ? '24h' : d + 'd'; }
  function rotuloOffsets(offs) { return (offs && offs.length) ? offs.map(rotuloOffset).join(' · ') : 'revisão única'; }
  function presetKey(offsets) {
    const s = offsets.join(',');
    for (const k of Object.keys(PRESET_OFFSETS)) {
      if (k !== 'custom' && PRESET_OFFSETS[k].slice().sort((a, b) => a - b).join(',') === s) return k;
    }
    return offsets.length ? 'custom' : 'nenhuma';
  }
  function limparOffsets(offsets) {
    return (Array.isArray(offsets) ? offsets : []).map(n => parseInt(n)).filter(n => n >= 1 && n <= 3650)
      .filter((n, i, a) => a.indexOf(n) === i).sort((a, b) => a - b);
  }
  // Intervalo (em dias) de uma revisão agendada: o rótulo gravado nela ('24h',
  // '7d'…) ou, em dado antigo sem rótulo, o da sequência do conteúdo pela ordem.
  function offsetDeFilha(f, offsAntigos) {
    const lbl = String(f.revisaoOffset || '').trim();
    if (/^24\s*h$/i.test(lbl)) return 1;
    const m = /^(\d+)\s*d$/i.exec(lbl);
    if (m) return +m[1];
    const o = offsAntigos[(parseInt(f.revisaoOrdem) || 0) - 1];
    return o != null ? o : null;
  }
  // Data de conclusão do conteúdo (a base das revisões). Entrada antiga não tem
  // `concluidoEm`: vale a data dela no feed, que sempre foi o dia do estudo.
  function concluidoEmDe(r) { return (r && (r.concluidoEm || brToISO(r.data))) || ''; }
  function filhasDe(parentId, hist) { return (hist || load()).filter(x => x && x.scheduled && x.parentId === parentId); }
  // Um conteúdo — não uma revisão agendada, nem uma revisão avulsa lançada já
  // feita. É o que tem a etapa de configuração.
  function ehConteudo(r) { return !!(r && r.revisar === true && !r.scheduled && r.origemRegistro !== 'sessao'); }
  function configurada(r) { return !!(r && (r.revConfigured || offsetsDe(r).length > 0)); }

  // Retrato das três etapas de um conteúdo, pra desenhar a trilha na tela.
  function etapas(rOuId, hist) {
    const r = typeof rOuId === 'string' ? get(rOuId) : rOuId;
    if (!ehConteudo(r)) return null;
    const hj = hoje();
    const offs = offsetsDe(r);
    const conf = configurada(r);
    const unica = conf && !offs.length;
    const filhas = unica ? [] : filhasDe(r.id, hist).slice().sort((a, b) => (a.revisaoOrdem || 0) - (b.revisaoOrdem || 0));
    const lista = conf ? (unica ? [r] : filhas) : [];
    const pend = lista.filter(x => !x.concluido).sort((a, b) => (dataPrevista(a) || '9999').localeCompare(dataPrevista(b) || '9999'));
    const concl = concluidoEmDe(r);
    const regKey = r.registradoEm ? keyDeTs(r.registradoEm) : '';
    const prox = pend.find(x => dataPrevista(x) && dataPrevista(x) >= hj);
    return {
      concluidoEm: concl,
      registradoEm: regKey,
      // Lançado depois do dia em que o estudo terminou (registro retroativo).
      retroativo: !!(regKey && concl && regKey > concl),
      configurada: conf,
      configuradaEm: r.revConfiguradaEm ? keyDeTs(r.revConfiguradaEm) : '',
      unica,
      offsets: offs,
      total: lista.length,
      feitas: lista.length - pend.length,
      pendentes: pend.length,
      atrasadas: pend.filter(x => dataPrevista(x) && dataPrevista(x) < hj).length,
      // Próxima ainda por vir (hoje ou depois); as atrasadas vão na contagem.
      proxima: prox ? dataPrevista(prox) : ''
    };
  }
  // Contagem pra filtros e avisos: conteúdos com a configuração por fazer e os
  // já configurados.
  function resumoConteudos(hist) {
    const h = hist || load();
    const out = { aConfigurar: 0, configurados: 0 };
    h.forEach(r => { if (ehConteudo(r)) { if (configurada(r)) out.configurados++; else out.aConfigurar++; } });
    return out;
  }
  // Datas que cada intervalo daria a partir da data de conclusão (pra prévia).
  // Revisão que cairia numa folga vai pra depois da volta, e as seguintes andam
  // junto (folgas.js; `folga` = o dia em que ela cairia).
  function previsao(offsets, baseIso) {
    const base = parseISO(baseIso);
    if (!base) return [];
    const hj = hoje(), F = window.TrackerMedFolgas;
    let andou = 0;
    return limparOffsets(offsets).map(d => {
      const cairia = keyOf(addDays(base, d));
      let iso = cairia;
      if (F && F.diaAberto && cairia >= hj) {
        iso = F.diaAberto(keyOf(addDays(base, d + andou)));
        andou = Math.max(andou, Math.round((parseISO(iso) - parseISO(cairia)) / 864e5));
      }
      return { off: d, rotulo: rotuloOffset(d), data: iso, passou: iso < hj, hoje: iso === hj, folga: iso !== cairia ? cairia : '' };
    });
  }

  // Configura (ou reconfigura) as revisões espaçadas de um conteúdo, contando
  // os intervalos a partir da DATA DE CONCLUSÃO (`baseIso`) — nunca do dia em
  // que o registro foi feito ou editado. Marca a etapa de configuração como
  // feita e deixa todas as revisões novas pendentes.
  //
  // Revisões que já têm sessão (feitas, ou com tempo contado pelo cronômetro)
  // ficam como estão — data, tempo e atividades — e ocupam o lugar do
  // intervalo delas; só as pendentes sem tempo são apagadas e geradas de novo.
  // Lê e grava em todos os planos (o bloco pode estar num plano fora de foco).
  //   → { ok, total, novas, mantidas, atrasadas, proxima } | { ok: false, erro }
  // Disciplina das revisões: a do conteúdo; sem ela (registros antigos não
  // guardavam), a disciplina do plano com o mesmo nome exato (sem acento/caixa).
  function discIdDoPai(pai) {
    if (pai && pai.discId) return pai.discId;
    const AG = window.TrackerMedAgenda;
    return (pai && AG && AG.discIdPorNome) ? (AG.discIdPorNome(pai.materia) || null) : null;
  }
  function configurar(parentId, offsets, baseIso) {
    const base = parseISO(baseIso);
    if (!base) return { ok: false, erro: 'Informe a data em que você concluiu o conteúdo.' };
    if (baseIso > hoje()) return { ok: false, erro: 'A data de conclusão não pode estar no futuro — as revisões contam a partir do dia em que o estudo terminou.' };
    offsets = limparOffsets(offsets);
    const hist = load();
    const pai = hist.find(x => x && x.id === parentId && !x.scheduled);
    if (!pai) return { ok: false, erro: 'Esse conteúdo não existe mais (foi apagado em outra aba?). Recarregue a página.' };
    const offsAntigos = offsetsDe(pai).slice().sort((a, b) => a - b);
    const stores = carregarStores();
    const filhas = filhasDe(parentId, hist);

    // Separa o que fica (tem sessão) do que é refeito (pendente, sem tempo).
    const mantidas = [], descartadas = [];
    filhas.forEach(f => {
      const achado = acharEm(stores, f);
      const min = achado ? getStudiedMin(achado.b) : 0;
      if (f.concluido || min > 0) mantidas.push({ f, off: offsetDeFilha(f, offsAntigos), blocoId: achado ? achado.b.id : null });
      else descartadas.push({ f, blocoId: achado ? achado.b.id : null });
    });
    const blocosMantidos = new Set(mantidas.map(x => x.blocoId).filter(Boolean));
    const idsDesc = new Set(descartadas.map(x => x.f.id));
    const blocosDesc = new Set(descartadas.map(x => x.blocoId).filter(id => id && !blocosMantidos.has(id)));
    cadaBloco(stores, b => {
      if (isRevBloco(b) && idsDesc.has(b.revHistId) && !blocosMantidos.has(b.id)) blocosDesc.add(b.id);
      return false;
    });
    stores.list.forEach(st => {
      Object.keys(st.plan).forEach(wk => {
        const arr = st.plan[wk];
        if (!Array.isArray(arr)) return;
        const fica = arr.filter(b => !(b && blocosDesc.has(b.id) && isRevBloco(b)));
        if (fica.length !== arr.length) { st.plan[wk] = fica; st.dirty = true; }
      });
    });
    const novoHist = hist.filter(x => !(x && idsDesc.has(x.id)));

    // Intervalos que ainda não têm revisão com sessão viram revisões novas.
    const cobertos = new Set(mantidas.map(x => x.off).filter(o => o != null));
    const novas = offsets.filter(d => !cobertos.has(d)).map(d => ({ off: d, nova: true }));
    const todas = mantidas.concat(novas).sort((a, b) => {
      const da = a.off == null ? Infinity : a.off, db = b.off == null ? Infinity : b.off;
      return da - db;
    });
    const total = todas.length;
    const offsFinais = limparOffsets(todas.map(x => x.off).filter(o => o != null));
    const mkey = presetKey(offsFinais);
    const idsUsados = new Set(novoHist.map(x => x && x.id).filter(Boolean));
    const live = stores.list[0];
    const hj = hoje();
    let atrasadas = 0, proxima = '';
    todas.forEach((x, i) => {
      const ordem = i + 1;
      if (!x.nova) {
        // Mantida: só a numeração muda (o bloco acompanha, pelo vínculo).
        Object.assign(x.f, { revisaoOrdem: ordem, revisaoTotal: total, metodologia: mkey });
        if (x.blocoId) {
          const fb = blocoPorId(stores, x.blocoId);
          if (fb) { Object.assign(fb.b, { revisaoOrdem: ordem, revisaoTotal: total, revHistId: x.f.id }); stores.list[fb.si].dirty = true; }
        }
        return;
      }
      const alvo = addDays(base, x.off);
      const alvoIso = keyOf(alvo);
      let id = parentId + '-r' + ordem;
      if (idsUsados.has(id)) id = id + '-' + Math.random().toString(36).slice(2, 6);
      idsUsados.add(id);
      const blocoId = uid('b-rev');
      const lbl = rotuloOffset(x.off);
      const discId = discIdDoPai(pai);
      novoHist.push({
        id, data: isoToBR(alvoIso), materia: pai.materia, conteudo: pai.conteudo || '', minutos: 0, concluido: false,
        revisar: true, scheduled: true, parentId, revisaoOrdem: ordem, revisaoTotal: total, revisaoOffset: lbl,
        metodologia: mkey, discId, blocoId
      });
      const wk = weekKey(alvo);
      if (!Array.isArray(live.plan[wk])) live.plan[wk] = [];
      live.plan[wk].push({
        id: blocoId, tipo: 'revisao', discId, matNome: pai.materia, conteudo: pai.conteudo || '',
        dia: alvo.getDay(), ini: REV_INI, fim: REV_FIM, feito: false, data: alvoIso, revisao: true,
        revisaoOrdem: ordem, revisaoTotal: total, revisaoOffset: lbl, parentId, revHistId: id, auto: false
      });
      live.dirty = true;
      if (alvoIso < hj) atrasadas++;
      else if (!proxima || alvoIso < proxima) proxima = alvoIso;
    });

    // O conteúdo: data de conclusão (a base) e a etapa de configuração feita.
    const p = novoHist.find(x => x && x.id === parentId);
    const agora = Date.now();
    p.revisar = true;
    p.revOffsets = offsFinais;
    p.metodologia = mkey;
    p.isParent = offsFinais.length > 0;
    if (p.revConfigured || p.revConfiguradaEm) p.revReconfiguradaEm = agora;
    p.revConfigured = true;
    if (!p.revConfiguradaEm) p.revConfiguradaEm = agora;
    p.concluidoEm = baseIso;
    p.data = isoToBR(baseIso);

    if (!saveHist(novoHist) || !salvarStores(stores)) return { ok: false, erro: 'Não deu pra salvar — o armazenamento do navegador está cheio ou bloqueado.' };
    // Revisão nova que caiu num dia de folga marcada vai pra depois da volta.
    const F = window.TrackerMedFolgas;
    if (F && F.varrer && F.varrer() > 0) {
      proxima = filhasDe(parentId).filter(x => !x.concluido).map(dataPrevista).filter(k => k >= hj).sort()[0] || '';
    }
    emitir();
    return { ok: true, total, novas: novas.length, mantidas: mantidas.length, atrasadas, proxima };
  }
  // A data de conclusão mudou (o estudo foi corrigido depois): refaz as
  // revisões pendentes a partir da nova data, com os mesmos intervalos.
  // Conteúdo ainda não configurado só troca a data — a configuração continua
  // por fazer.
  function rebasear(parentId, baseIso) {
    const hist = load();
    const pai = hist.find(x => x && x.id === parentId && !x.scheduled);
    if (!pai) return { ok: false, erro: 'Esse conteúdo não existe mais.' };
    if (!parseISO(baseIso)) return { ok: false, erro: 'Data inválida.' };
    if (!configurada(pai)) {
      pai.concluidoEm = baseIso;
      pai.data = isoToBR(baseIso);
      if (!saveHist(hist)) return { ok: false, erro: 'Não deu pra salvar — o armazenamento do navegador está cheio ou bloqueado.' };
      emitir();
      return { ok: true, configurada: false, total: 0, novas: 0, mantidas: 0, atrasadas: 0, proxima: '' };
    }
    return Object.assign(configurar(parentId, offsetsDe(pai), baseIso), { configurada: true });
  }

  // ---- estilo do modal ------------------------------------------------------------
  const CSS = `
.trv-backdrop { position: fixed; inset: 0; z-index: 330; display: none; align-items: center; justify-content: center; padding: 20px; background: rgba(43,15,38,.55); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }
[data-theme="dark"] .trv-backdrop { background: rgba(0,0,0,.65); }
.trv-backdrop.open { display: flex; }
.trv-box { position: relative; width: 600px; max-width: 100%; max-height: 92vh; overflow-y: auto; padding: 28px 30px 22px; background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 14px; box-shadow: var(--sh-3, 0 20px 60px rgba(0,0,0,.3)); }
@media (prefers-reduced-motion: no-preference) { .trv-backdrop.open .trv-box { animation: trvIn .26s cubic-bezier(.22,.61,.36,1) both; } @keyframes trvIn { from { opacity: 0; transform: translateY(12px) scale(.98); } to { opacity: 1; transform: none; } } }
.trv-box h2 { font-family: 'Fraunces', serif; font-size: 26px; font-weight: 500; letter-spacing: -.02em; padding-right: 32px; color: var(--text); }
.trv-box h2 i { color: var(--cobalt); font-style: italic; }
.trv-sub { font-size: 13px; color: var(--text-mute); margin: 6px 0 16px; line-height: 1.45; }
.trv-x { position: absolute; right: 16px; top: 14px; width: 34px; height: 34px; border: 0; background: transparent; color: var(--text-mute); font-size: 24px; line-height: 1; cursor: pointer; border-radius: 8px; }
.trv-x:hover { color: var(--text); background: var(--surface-soft); }
.trv-field { margin-bottom: 14px; min-width: 0; }
.trv-field > label, .trv-lbl { display: block; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; font-weight: 600; color: var(--text-mute); margin-bottom: 6px; }
.trv-box input[type="text"], .trv-box input[type="number"], .trv-box input[type="date"], .trv-box select, .trv-box textarea { width: 100%; min-width: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); color: var(--text); font: inherit; font-size: 14px; transition: border-color .2s, box-shadow .2s; }
.trv-box textarea { resize: vertical; min-height: 58px; line-height: 1.4; }
.trv-box input:focus, .trv-box select:focus, .trv-box textarea:focus { outline: none; border-color: var(--cobalt); box-shadow: var(--ring, 0 0 0 3px rgba(194,37,92,.3)); }
.trv-box .trv-invalido { border-color: var(--rose) !important; }
.trv-box button:focus-visible, .trv-ativ input:focus-visible + span { outline: 2px solid var(--cobalt); outline-offset: 2px; }
.trv-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.trv-hint { font-size: 12px; color: var(--text-mute); margin-top: 6px; line-height: 1.45; }
.trv-info { margin: 0 0 14px; padding: 12px 14px; border-radius: 10px; background: var(--surface-soft); border: 1px solid var(--border); font-size: 13px; color: var(--text-soft); line-height: 1.5; }
.trv-info b { color: var(--text); font-weight: 600; }
.trv-info .trv-tag { display: inline-block; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; font-weight: 700; padding: 2px 7px; border-radius: 4px; border: 1px solid #FB8C00; color: #B26A00; margin-left: 6px; vertical-align: 1px; }
[data-theme="dark"] .trv-info .trv-tag { color: #FFB74D; }
.trv-tempo { display: flex; align-items: center; gap: 6px; }
.trv-tempo input { text-align: center; font-variant-numeric: tabular-nums; }
.trv-tempo span { font-size: 12px; color: var(--text-mute); flex: none; }
.trv-chips { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.trv-chips button { background: var(--surface-soft); border: 1px solid var(--border); border-radius: 999px; padding: 5px 11px; font: inherit; font-size: 12px; font-weight: 600; color: var(--text-soft); cursor: pointer; }
.trv-chips button:hover { border-color: var(--cobalt); color: var(--cobalt); }
.trv-chips button.active { background: var(--cobalt); border-color: var(--cobalt); color: #fff; }
.trv-ativs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.trv-ativ { position: relative; display: block; cursor: pointer; }
.trv-ativ input { position: absolute; left: 10px; top: 50%; opacity: 0; width: 1px; height: 1px; margin: 0; pointer-events: none; }
.trv-ativ span { display: flex; align-items: center; gap: 8px; padding: 9px 11px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); font-size: 13px; font-weight: 600; color: var(--text-soft); transition: border-color .15s, background-color .15s, color .15s; }
.trv-ativ span::after { content: ''; margin-left: auto; width: 16px; height: 16px; border-radius: 4px; border: 1.5px solid var(--border); flex: none; }
.trv-ativ:hover span { border-color: var(--cobalt); }
.trv-ativ input:checked + span { border-color: var(--cobalt); color: var(--text); box-shadow: inset 0 0 0 1px var(--cobalt); }
.trv-ativ input:checked + span::after { background: var(--cobalt); border-color: var(--cobalt); box-shadow: inset 0 0 0 3px var(--surface-soft); }
.trv-outra { margin-top: 8px; }
.trv-q { margin-top: 10px; padding: 12px 14px 2px; border: 1px dashed var(--border); border-radius: 10px; }
.trv-preview { margin: 4px 0 0; padding: 13px 16px; background: var(--surface-soft); border-left: 3px solid var(--border); border-radius: 0 8px 8px 0; font-size: 13px; color: var(--text-mute); line-height: 1.55; }
.trv-preview.on { border-left-color: var(--cobalt); }
.trv-preview b { font-family: 'Fraunces', serif; font-size: 19px; font-weight: 500; color: var(--text); letter-spacing: -.01em; }
.trv-erro { display: none; margin-top: 10px; padding: 10px 14px; border-radius: 8px; border: 1px solid var(--rose); background: var(--surface-soft); color: var(--text); font-size: 13px; }
.trv-erro.on { display: block; }
.trv-actions { display: flex; align-items: center; gap: 10px; margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--border); flex-wrap: wrap; }
.trv-actions .trv-sp { flex: 1; }
.trv-btn { border: 1px solid var(--border); background: transparent; color: var(--text); padding: 10px 18px; font: inherit; font-size: 13px; border-radius: 8px; cursor: pointer; }
.trv-btn:hover { border-color: var(--text); }
.trv-btn.trv-save { background-image: var(--grad-brand, linear-gradient(135deg,#C2255C,#8E44AD)); background-color: var(--cobalt); color: #fff; border: none; font-weight: 600; padding: 10px 22px; box-shadow: var(--sh-glow, none); }
.trv-btn.trv-save:hover { filter: brightness(1.05); }
.trv-btn.trv-del { color: var(--rose); border-color: transparent; padding-left: 4px; padding-right: 4px; }
.trv-btn.trv-del:hover { text-decoration: underline; border-color: transparent; }
@media (max-width: 560px) {
  .trv-box { padding: 22px 18px 18px; }
  .trv-row2 { grid-template-columns: 1fr; gap: 0; }
  .trv-ativs { grid-template-columns: 1fr; }
  .trv-actions .trv-sp { display: none; }
  .trv-actions .trv-btn { flex: 1; }
  .trv-actions .trv-del { flex-basis: 100%; order: 3; }
}`;
  function ensureStyle() {
    if (document.getElementById('trvStyle')) return;
    const st = document.createElement('style');
    st.id = 'trvStyle';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  // ---- modal --------------------------------------------------------------------
  let modal = null;
  let qCtl = null;   // campo de questões (TrackerMedSimulados.campoQuestoes)
  // ctx: { modo: 'novo' | 'registrar' | 'editar', revId, blocoId, adotar, opts }
  let ctx = null;
  const $ = id => document.getElementById(id);
  const TEMPOS = [15, 30, 45, 60, 90, 120];

  function ensureModal() {
    ensureStyle();
    if (modal) return;
    modal = document.createElement('div');
    modal.className = 'trv-backdrop';
    modal.id = 'trvModal';
    modal.innerHTML = `
<div class="trv-box" role="dialog" aria-modal="true" aria-labelledby="trvTitulo">
  <button type="button" class="trv-x" data-trv="fechar" aria-label="Fechar">×</button>
  <h2 id="trvTitulo">Registrar <i>revisão</i></h2>
  <div class="trv-sub" id="trvSub"></div>
  <form id="trvForm" novalidate>
    <div class="trv-field" id="trvAlvoWrap">
      <label for="trvAlvo">Qual revisão?</label>
      <select id="trvAlvo"></select>
      <div class="trv-hint">Revisou algo que já estava na lista? Escolha aqui — ela é marcada como feita, sem registro duplicado.</div>
    </div>
    <div id="trvNovoWrap">
      <div class="trv-row2">
        <div class="trv-field"><label for="trvDisc">Matéria</label><select id="trvDisc"></select></div>
        <div class="trv-field" id="trvDiscOutraWrap"><label for="trvDiscOutra">Nome da matéria</label><input type="text" id="trvDiscOutra" maxlength="80" placeholder="ex: Inglês, Programação…"></div>
      </div>
      <div class="trv-field"><label for="trvConteudo">Conteúdo / tópico</label><input type="text" id="trvConteudo" maxlength="160" placeholder="ex: insuficiência cardíaca — tratamento"></div>
    </div>
    <div class="trv-info" id="trvInfo"></div>
    <div class="trv-row2">
      <div class="trv-field">
        <label for="trvData">Data da revisão</label>
        <input type="date" id="trvData">
        <div class="trv-chips" id="trvDataChips"></div>
      </div>
      <div class="trv-field">
        <label for="trvH">Tempo dedicado</label>
        <div class="trv-tempo">
          <input type="number" id="trvH" min="0" max="24" step="1" inputmode="numeric" placeholder="0" aria-label="Horas"><span>h</span>
          <input type="number" id="trvM" min="0" max="59" step="1" inputmode="numeric" placeholder="0" aria-label="Minutos"><span>min</span>
        </div>
        <div class="trv-chips" id="trvTempoChips">${TEMPOS.map(m => `<button type="button" data-min="${m}">${fmtMin(m)}</button>`).join('')}</div>
      </div>
    </div>
    <div class="trv-field">
      <label for="trvOque">O que você estudou ou revisou</label>
      <textarea id="trvOque" maxlength="300" rows="2" placeholder="ex: fisiopatologia e classificação NYHA; faltou o tratamento"></textarea>
    </div>
    <div class="trv-field">
      <span class="trv-lbl" id="trvAtivLbl">Atividades realizadas</span>
      <div class="trv-ativs" role="group" aria-labelledby="trvAtivLbl">${ATIVIDADES.map(a => `<label class="trv-ativ"><input type="checkbox" value="${a.key}"><span>${a.icon} ${esc(a.nome)}</span></label>`).join('')}</div>
      <input type="text" class="trv-outra" id="trvOutra" maxlength="80" placeholder="Qual atividade? (ex: discussão em grupo, aula de revisão…)" style="display:none">
      <div class="trv-q" id="trvQWrap" style="display:none">
        <div class="trv-hint trv-q-dica">Foi um simulado ou um bloco de questões? Informe os números (opcional): eles vão sozinhos pra Simulados (ou pra aba Questões) e pras estatísticas.</div>
        <div id="trvQHost"></div>
        <div class="trv-row2" id="trvQLegado">
          <div class="trv-field"><label for="trvQ">Questões feitas (opcional)</label><input type="number" id="trvQ" min="1" step="1" inputmode="numeric" placeholder="ex: 30"></div>
          <div class="trv-field"><label for="trvA">Acertos</label><input type="number" id="trvA" min="0" step="1" inputmode="numeric" placeholder="ex: 24"></div>
        </div>
      </div>
    </div>
    <div class="trv-preview" id="trvPreview"></div>
    <div class="trv-erro" id="trvErro" role="alert"></div>
    <div class="trv-actions">
      <button type="button" class="trv-btn trv-del" id="trvDel" data-trv="apagar">Apagar sessão</button>
      <span class="trv-sp"></span>
      <button type="button" class="trv-btn" data-trv="fechar">Cancelar</button>
      <button type="submit" class="trv-btn trv-save" id="trvSalvar">Salvar revisão</button>
    </div>
  </form>
</div>`;
    document.body.appendChild(modal);
    // Campos de questões: o componente compartilhado de simulados.js (tipo,
    // questões, acertos, erros e tempo de resolução). Sem ele (cache antigo),
    // ficam os dois campos de antes.
    const S = window.TrackerMedSimulados;
    qCtl = (S && S.campoQuestoes) ? S.campoQuestoes('trvQHost', { multiplo: false, tipoPadrao: 'questoes', aoMudar: () => atualizar() }) : null;
    $('trvQLegado').style.display = qCtl ? 'none' : '';
    if (!qCtl) $('trvQHost').style.display = 'none';
    modal.addEventListener('click', e => {
      if (e.target === modal) { fechar(); return; }
      const t = e.target.closest('[data-trv]');
      if (t) {
        const a = t.getAttribute('data-trv');
        if (a === 'fechar') fechar();
        else if (a === 'apagar') apagarDoModal();
        return;
      }
      const chipT = e.target.closest('#trvTempoChips button');
      if (chipT) { setTempo(parseInt(chipT.dataset.min)); return; }
      const chipD = e.target.closest('#trvDataChips button');
      if (chipD) { $('trvData').value = chipD.dataset.data; atualizar(); }
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && aberto()) { e.preventDefault(); fechar(); } });
    $('trvForm').addEventListener('submit', e => { e.preventDefault(); salvarDoModal(); });
    $('trvForm').addEventListener('input', e => {
      if (e.target && e.target.id === 'trvOque') e.target.dataset.auto = '';
      atualizar();
    });
    $('trvForm').addEventListener('change', e => {
      if (e.target && e.target.id === 'trvAlvo') trocarAlvo(e.target.value);
      else if (e.target && e.target.id === 'trvDisc') $('trvDiscOutraWrap').style.display = e.target.value === '__outra__' ? '' : 'none';
      atualizar();
    });
  }
  function aberto() { return !!(modal && modal.classList.contains('open')); }
  function fechar() {
    if (!modal) return;
    modal.classList.remove('open');
    const cb = ctx && ctx.opts && ctx.opts.onClose;
    ctx = null;
    if (typeof cb === 'function') { try { cb(); } catch (e) { console.error(e); } }
  }
  function setTempo(min) {
    min = Math.max(0, Math.round(min || 0));
    $('trvH').value = min >= 60 ? Math.floor(min / 60) : (min > 0 ? 0 : '');
    $('trvM').value = min > 0 ? min % 60 : '';
    atualizar();
  }
  function lerTempo() {
    const h = parseInt($('trvH').value), m = parseInt($('trvM').value);
    return (isNaN(h) ? 0 : Math.max(0, h)) * 60 + (isNaN(m) ? 0 : Math.max(0, m));
  }
  function lerAtividades() { return Array.from(modal.querySelectorAll('.trv-ativs input:checked')).map(i => i.value); }
  function marcarAtividades(lista) { modal.querySelectorAll('.trv-ativs input').forEach(i => { i.checked = lista.indexOf(i.value) >= 0; }); }
  function erro(msg, campoId) {
    const el = $('trvErro');
    modal.querySelectorAll('.trv-invalido').forEach(x => x.classList.remove('trv-invalido'));
    if (!msg) { el.classList.remove('on'); el.textContent = ''; return; }
    el.textContent = msg;
    el.classList.add('on');
    const c = campoId && $(campoId);
    if (c) { c.classList.add('trv-invalido'); try { c.focus(); } catch (e) {} }
  }
  function discsEmCurso() { return (jparse(lsGet(DISC_KEY), []) || []).filter(d => d && (d.status === 'em-curso' || !d.status)); }
  function rotuloItem(r) {
    const ord = r.revisaoOrdem ? `rev ${r.revisaoOrdem}/${r.revisaoTotal || '?'}${r.revisaoOffset ? ' · ' + r.revisaoOffset : ''}` : 'revisão única';
    const dp = dataPrevista(r);
    return { ord, dp, quando: dp ? (dp < hoje() ? `atrasada · ${fmtDia(dp)}` : fmtDia(dp)) : '' };
  }
  function montarInfo(r) {
    const ri = rotuloItem(r);
    const s = sessaoDe(r);
    const linhas = [`<b>${esc(r.materia || 'Revisão')}</b>${r.conteudo ? ' — ' + esc(r.conteudo) : ''}<span class="trv-tag">↻ ${esc(ri.ord)}</span>`];
    if (ri.dp) linhas.push(`${r.scheduled ? 'Agendada pra' : 'Prevista pra'} ${esc(fmtDia(ri.dp))}${ri.dp < hoje() && !r.concluido ? ' — já passou' : ''}.`);
    if (s && s.bloco && !s.feita && s.bloco.studied > 0) linhas.push(`O cronômetro já contou <b>${esc(fmtMin(s.bloco.studied))}</b> nessa revisão.`);
    if (s && s.foraDasContas) linhas.push('Esse tempo ainda <b>não entra</b> no tempo total: salve pra ele passar a contar.');
    $('trvInfo').innerHTML = linhas.join('<br>');
  }
  function montarChipsData(r) {
    const hj = hoje(), ontem = keyOf(addDays(parseISO(hj), -1));
    const opts = [{ data: hj, txt: 'Hoje' }, { data: ontem, txt: 'Ontem' }];
    const dp = r ? dataPrevista(r) : '';
    if (dp && dp < ontem) opts.push({ data: dp, txt: `Dia agendado (${fmtDia(dp)})` });
    $('trvDataChips').innerHTML = opts.map(o => `<button type="button" data-data="${o.data}">${esc(o.txt)}</button>`).join('');
  }
  function montarAlvos(selId) {
    const pend = pendentes();
    const hj = hoje();
    const linha = r => { const ri = rotuloItem(r); return `<option value="${esc(r.id)}"${r.id === selId ? ' selected' : ''}>${esc(r.materia || 'Revisão')}${r.conteudo ? ' — ' + esc(r.conteudo.slice(0, 60)) : ''} · ${esc(ri.ord)}${ri.quando ? ' · ' + esc(ri.quando) : ''}</option>`; };
    const ate = pend.filter(r => (dataPrevista(r) || hj) <= hj);
    const prox = pend.filter(r => (dataPrevista(r) || hj) > hj);
    let html = `<option value=""${selId ? '' : ' selected'}>＋ Nova revisão avulsa (fora da lista)</option>`;
    if (ate.length) html += `<optgroup label="Atrasadas e de hoje">${ate.map(linha).join('')}</optgroup>`;
    if (prox.length) html += `<optgroup label="Próximas">${prox.map(linha).join('')}</optgroup>`;
    $('trvAlvo').innerHTML = html;
    $('trvAlvoWrap').style.display = pend.length ? '' : 'none';
  }
  function trocarAlvo(revId) {
    if (!ctx) return;
    const r = revId ? get(revId) : null;
    ctx.revId = r ? r.id : null;
    $('trvNovoWrap').style.display = r ? 'none' : '';
    $('trvInfo').style.display = r ? '' : 'none';
    if (r) {
      montarInfo(r);
      if (!$('trvOque').value.trim() || $('trvOque').dataset.auto === '1') { $('trvOque').value = r.conteudo || ''; $('trvOque').dataset.auto = '1'; }
      const s = sessaoDe(r);
      if (!lerTempo()) { const pre = (s && s.bloco && s.bloco.studied) || parseInt(r.minutos) || 0; if (pre > 0) setTempo(pre); }
    }
    montarChipsData(r);
    atualizar();
  }

  // Abre o formulário.
  //   { revId }            registrar (pendente) ou editar (já feita) a sessão
  //   { blocoId }          idem, a partir do bloco do Histórico
  //   { novo: true, data, discId, minutos }   revisão feita fora da lista
  //   opções: data, minutos (pré-preenchem), onSave(res), onClose()
  function abrir(opts) {
    opts = opts || {};
    if (!document.body) return;
    ensureModal();
    reconciliar();
    let r = opts.revId ? get(opts.revId) : null;
    let adotar = null;
    if (!r && opts.blocoId) {
      const stores = carregarStores();
      const f = blocoPorId(stores, opts.blocoId);
      if (f && isRevBloco(f.b)) {
        r = f.b.revHistId ? get(f.b.revHistId) : null;
        if (!r) adotar = f.b;
      }
    }
    if (opts.revId && !r) { alert('Essa revisão não existe mais (foi apagada em outra aba?).'); return; }
    if (r && !ehItem(r)) { alert('Esse item é o conteúdo-base: configure as revisões dele e registre a sessão em cada revisão.'); return; }
    const s = r ? sessaoDe(r) : null;
    const modo = r ? (r.concluido ? 'editar' : 'registrar') : (adotar ? ((adotar.feito || getStudiedMin(adotar) > 0) ? 'editar' : 'registrar') : 'novo');
    ctx = { modo, revId: r ? r.id : null, blocoId: adotar ? adotar.id : null, opts };
    erro('');
    $('trvTitulo').innerHTML = modo === 'editar' ? 'Editar <i>revisão</i>' : 'Registrar <i>revisão</i>';
    $('trvSub').textContent = modo === 'editar'
      ? 'Corrija data, tempo, o que revisou ou as atividades. O tempo total e as estatísticas são recalculados — nada é contado duas vezes.'
      : (modo === 'registrar'
        ? 'Revisou sem o cronômetro? Informe quando, quanto tempo e como foi — a revisão fica marcada como feita e o tempo entra no total de estudo.'
        : 'Pra revisão feita sem o cronômetro: informe matéria, data, tempo, o que revisou e as atividades. O tempo entra no total de estudo e nas estatísticas.');
    // alvo / matéria
    $('trvAlvoWrap').style.display = 'none';
    $('trvNovoWrap').style.display = modo === 'novo' ? '' : 'none';
    $('trvInfo').style.display = modo === 'novo' ? 'none' : '';
    if (modo === 'novo') {
      montarAlvos(null);
      const discs = discsEmCurso();
      $('trvDisc').innerHTML = discs.map(d => `<option value="${esc(d.id)}">${esc(d.nome || 'Sem nome')}</option>`).join('') + '<option value="__outra__">+ Outra matéria…</option>';
      if (opts.discId && discs.some(d => d.id === opts.discId)) $('trvDisc').value = opts.discId;
      else if (opts.materia) $('trvDisc').value = '__outra__';
      $('trvDiscOutraWrap').style.display = $('trvDisc').value === '__outra__' ? '' : 'none';
      $('trvDiscOutra').value = $('trvDisc').value === '__outra__' ? (opts.materia || '') : '';
      $('trvConteudo').value = opts.conteudo || '';
    } else if (r) montarInfo(r);
    else if (adotar) $('trvInfo').innerHTML = `<b>${esc(adotar.matNome || 'Revisão')}</b>${adotar.conteudo ? ' — ' + esc(adotar.conteudo) : ''}`;
    // data
    const hj = hoje();
    let data = opts.data || '';
    if (modo === 'editar') data = (s && s.data) || (adotar && adotar.data) || data || hj;
    if (!data || data > hj) data = hj;
    $('trvData').value = data;
    $('trvData').max = hj;
    montarChipsData(r);
    // tempo
    let min = 0;
    if (modo === 'editar') min = s ? s.minutos : (adotar ? getStudiedMin(adotar) : 0);
    else if (opts.minutos > 0) min = opts.minutos;
    else if (s && s.bloco && s.bloco.studied > 0) min = s.bloco.studied;
    else if (r && parseInt(r.minutos) > 0) min = parseInt(r.minutos);
    $('trvH').value = ''; $('trvM').value = '';
    if (min > 0) setTempo(min);
    // conteúdo da sessão e atividades
    $('trvOque').value = s ? s.oque : ((adotar && adotar.conteudo) || '');
    $('trvOque').dataset.auto = (s && r && s.oque === (r.conteudo || '')) || !s ? '1' : '';
    marcarAtividades(s ? s.atividades : []);
    $('trvOutra').value = s ? s.atividadeOutra : '';
    $('trvQ').value = s && s.questoes > 0 ? s.questoes : '';
    $('trvA').value = s && s.questoes > 0 ? s.acertos : '';
    if (qCtl) qCtl.definir(s && s.questoes > 0 ? [{ tipo: s.tipoQuestoes || 'questoes', questoes: s.questoes, acertos: s.acertos, tempo: s.simulado ? s.simulado.tempo : '' }] : []);
    $('trvDel').style.display = modo === 'editar' && r ? '' : 'none';
    $('trvSalvar').textContent = modo === 'editar' ? 'Salvar alterações' : 'Salvar revisão';
    atualizar();
    modal.classList.add('open');
    setTimeout(() => {
      const foco = modo === 'novo' ? ($('trvAlvoWrap').style.display === 'none' ? $('trvDisc') : $('trvAlvo')) : (min > 0 ? $('trvOque') : $('trvH'));
      try { foco.focus(); } catch (e) {}
    }, 60);
  }

  function atualizar() {
    if (!ctx || !modal) return;
    const atv = lerAtividades();
    $('trvOutra').style.display = atv.indexOf('outro') >= 0 ? '' : 'none';
    $('trvQWrap').style.display = atv.indexOf('questoes') >= 0 ? '' : 'none';
    const min = lerTempo();
    modal.querySelectorAll('#trvTempoChips button').forEach(b => b.classList.toggle('active', parseInt(b.dataset.min) === min));
    const data = $('trvData').value;
    modal.querySelectorAll('#trvDataChips button').forEach(b => b.classList.toggle('active', b.dataset.data === data));
    const partes = [];
    if (data) partes.push(esc(data > hoje() ? 'data no futuro' : fmtDia(data)));
    if (min > 0) partes.push(`<b>${esc(fmtMin(min))}</b>`);
    const rot = rotuloAtividades(atv, $('trvOutra').value.trim(), true);
    let q = parseInt($('trvQ').value), a = parseInt($('trvA').value), ico = '📝', nomeQ = 'questões';
    if (qCtl) {
      const l = qCtl.ler(), it = l.itens && l.itens[0];
      q = it ? it.questoes : NaN; a = it ? it.acertos : NaN;
      if (it && it.tipo === 'questoes') { ico = '✅'; nomeQ = 'questões (bloco)'; }
      else if (it) nomeQ = 'questões (simulado)';
    }
    if (atv.indexOf('questoes') >= 0 && q > 0 && !isNaN(a) && a >= 0 && a <= q) {
      const pct = Math.round(a / q * 100);
      rot[atv.indexOf('questoes')] = `${ico} ${a}/${q} ${nomeQ} · ${pct}% (${classificar(pct).label})`;
    }
    if (rot.length) partes.push(rot.map(esc).join(', '));
    const ok = !!data && data <= hoje() && min > 0;
    const box = $('trvPreview');
    box.classList.toggle('on', ok);
    box.innerHTML = ok
      ? partes.join(' · ') + '<br><span style="font-size:12px">Entra no tempo total de estudo, nas estatísticas e aparece no Histórico e nas Revisões.</span>'
      : 'Informe a data e o tempo dedicado (horas e/ou minutos).';
  }

  function salvarDoModal() {
    if (!ctx) return;
    const atv = lerAtividades();
    const d = {
      data: $('trvData').value, minutos: lerTempo(), oque: $('trvOque').value,
      atividades: atv, atividadeOutra: $('trvOutra').value,
      questoes: $('trvQ').value, acertos: $('trvA').value
    };
    if (qCtl) {
      d.questoes = ''; d.acertos = '';
      if (atv.indexOf('questoes') >= 0) {
        const l = qCtl.ler();
        if (l.erro) { erro(l.erro); if (l.el) { try { l.el.focus(); } catch (e) {} } return; }
        const it = l.itens[0];
        if (it) Object.assign(d, { questoes: it.questoes, acertos: it.acertos, tipoQuestoes: it.tipo, tempoQuestoes: it.tempo });
      }
    }
    if (ctx.revId) d.revId = ctx.revId;
    else if (ctx.blocoId) d.blocoId = ctx.blocoId;
    else {
      const sel = $('trvDisc').value;
      let materia = '', discId = null;
      if (sel === '__outra__') materia = $('trvDiscOutra').value.trim();
      else { const disc = discsEmCurso().find(x => x.id === sel); if (disc) { materia = disc.nome; discId = disc.id; } }
      d.novo = { materia, discId, conteudo: $('trvConteudo').value };
    }
    const res = salvar(d);
    if (!res.ok) {
      const campo = { data: 'trvData', tempo: 'trvH', questoes: 'trvQ', acertos: 'trvA', conteudo: 'trvConteudo',
        materia: $('trvDisc').value === '__outra__' ? 'trvDiscOutra' : 'trvDisc' }[res.campo];
      erro(res.erro, campo);
      return;
    }
    const opts = ctx.opts || {};
    const eraEdicao = ctx.modo === 'editar';
    const min = d.minutos;
    ctx.opts = Object.assign({}, opts, { onClose: null });
    fechar();
    const UI = window.TrackerMedUI;
    const msg = res.aviso || (eraEdicao ? `Revisão atualizada · ${fmtMin(min)}` : `Revisão registrada · ${fmtMin(min)} no tempo total`);
    if (UI && UI.toast) UI.toast(msg, res.aviso ? { tipo: 'erro' } : undefined); else if (res.aviso) alert(res.aviso);
    if (typeof opts.onSave === 'function') { try { opts.onSave(res); } catch (e) { console.error(e); } }
    if (typeof opts.onClose === 'function') { try { opts.onClose(); } catch (e) { console.error(e); } }
  }
  function apagarDoModal() {
    if (!ctx || !ctx.revId) return;
    const r = get(ctx.revId);
    if (!r) { fechar(); return; }
    const s = sessaoDe(r);
    const avulsa = r.origemRegistro === 'sessao';
    const msg = avulsa
      ? `Apagar esta revisão${s && s.minutos ? ` (${fmtMin(s.minutos)})` : ''}?\n\nEla foi registrada direto como feita, então sai da lista inteira — e o tempo sai do total de estudo.`
      : `Apagar o registro desta sessão${s && s.minutos ? ` (${fmtMin(s.minutos)})` : ''}?\n\nA revisão continua na lista, de volta a "a revisar"; o tempo, as atividades e as questões dela saem do total e das estatísticas.`;
    if (!confirm(msg)) return;
    const opts = ctx.opts || {};
    apagarSessao(r.id);
    ctx.opts = Object.assign({}, opts, { onClose: null });
    fechar();
    const UI = window.TrackerMedUI;
    if (UI && UI.toast) UI.toast(avulsa ? 'Revisão apagada' : 'Sessão apagada — a revisão voltou pra "a revisar"');
    if (typeof opts.onSave === 'function') { try { opts.onSave({ ok: true, id: r.id, apagada: true }); } catch (e) { console.error(e); } }
    if (typeof opts.onClose === 'function') { try { opts.onClose(); } catch (e) { console.error(e); } }
  }

  // Quem desenha listas escuta as mudanças: as desta aba (evento próprio), as
  // de outra aba (storage) e as que chegam da nuvem (tmsync).
  function onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    const chaves = [HIST_KEY, PLAN_KEY, SNAP_KEY, FOCO_KEY, PLANOS_KEY, SIM_KEY];
    const st = e => { if (!e || e.key === null || chaves.indexOf(e.key) >= 0) fn(); };
    const sy = e => { if (e && e.detail && e.detail.applied) fn(); };
    window.addEventListener(EVENTO, fn);
    window.addEventListener('storage', st);
    window.addEventListener('tmsync', sy);
    return () => { window.removeEventListener(EVENTO, fn); window.removeEventListener('storage', st); window.removeEventListener('tmsync', sy); };
  }

  if (document.head) ensureStyle(); else document.addEventListener('DOMContentLoaded', ensureStyle);

  window.TrackerMedRevisoes = {
    HIST_KEY, EVENTO, ATIVIDADES,
    load, get, ehItem, isRevBloco, dataPrevista, pendentes, contexto: carregarStores,
    acharBloco, sessaoDe, minutosDe, resumoHTML, rotuloAtividades, atividadesDe,
    salvar, apagarSessao, removerBlocosDe, gravarSimulado, simsDe, reconciliar, resumo,
    configurar, rebasear, etapas, previsao, resumoConteudos, ehConteudo, configurada, concluidoEmDe,
    offsetsDe, rotuloOffset, rotuloOffsets, PRESETS: PRESET_OFFSETS,
    abrir, fechar, aberto, onChange, emitir,
    fmtMin, fmtDia, classificar, hoje
  };
})();
