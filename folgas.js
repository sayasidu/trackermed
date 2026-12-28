/* TrackerMed · folgas e férias
 *
 * O aluno marca no Planejamento os dias em que não vai estudar. Duas coisas
 * acontecem:
 *
 *  1. Tudo o que estava por fazer nesses dias é ADIADO e reorganizado a partir
 *     da data de retorno (motor, na primeira metade deste arquivo):
 *       · sessões de estudo e simulados agendados → primeiro horário livre
 *         depois da volta, sem passar das horas de estudo de cada dia
 *         (disponibilidade do plano);
 *       · revisões → na mesma ordem, até MAX_REV adiadas por dia; as seguintes
 *         do mesmo conteúdo andam junto, pra manter o intervalo;
 *       · tarefas escritas à mão → dia da volta;
 *       · provas (data das disciplinas) nunca mudam: a prévia só avisa.
 *     O que já foi registrado nesses dias fica onde está.
 *
 *  2. Nesses dias o site fica FECHADO (tela, na segunda metade): uma plaquinha
 *     cobre todas as páginas, inclusive o app do celular. É só visual: dados,
 *     sincronização e cópias seguem funcionando por baixo.
 *
 * Chave `trackermed.folgas.v1` (sincronizada registro a registro, como as
 * outras listas): [{ id, ini, fim, tipo: 'folga'|'ferias', criadoEm, aplicadaEm,
 * manter: [ids de simulados com data fixa], movidos: [...] }].
 *
 * `movidos` é o que a folga mudou, campo a campo (`a` = antes, `d` = depois):
 * é com ele que cancelar ou mudar a data devolve cada coisa ao lugar. Mudar a
 * data é sempre "devolver tudo e adiar de novo" com as datas novas. O que o
 * aluno mexeu depois (outro dia, outro horário, já estudado) não é tocado.
 * Folga que já acabou não precisa mais dele: é apagado, e o registro fica (é o
 * que segura a sequência de dias e as metas da semana).
 *
 * Carregado no <head> de todas as páginas SEM defer, inclusive app.html, pra
 * que a plaquinha apareça antes do conteúdo. As etapas de sessão usam o motor
 * de theme.js (TrackerMedAgenda), procurado só na hora de usar.
 */
(function () {
  'use strict';
  if (window.TrackerMedFolgas) return;

  const KEY = 'trackermed.folgas.v1';
  const PLAN = 'trackermed.plan.v1', DISC = 'trackermed.disciplinas.v1', FEED = 'historicoEstudos';
  const SIMS = 'trackermed.simulados.v2', TARS = 'trackermed.tarefas.v1', SNAP = 'trackermed.semestres.v1';
  const DISP = 'planejamento.disponibilidade', ROTINA = 'trackermed.planner.rotina.v1';
  const PLANOS = 'trackermed.planos.v1', FOCO = 'trackermed.semestreAtivo.v1';
  const TZ = 'America/Cuiaba';
  const MAX_REV = 3;          // revisões adiadas por dia, no máximo
  const MAX_DIAS = 180;       // tamanho máximo de um período
  const MIN_SEM_META = 60;    // sessão sem meta de tempo: quanto ela pesa ao espalhar
  const HORIZONTE = 400;      // dias procurados pra encaixar uma sessão
  const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
  const DISP_SUG = { seg: 4, ter: 4, qua: 4, qui: 4, sex: 4, sab: 3, dom: 2 };   // = plannerstudy.html

  // ---- utilidades -----------------------------------------------------------
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function jparse(s, f) { try { const v = JSON.parse(s); return v == null ? f : v; } catch (e) { return f; } }
  function lista(k) { const v = jparse(lsGet(k), []); return Array.isArray(v) ? v : []; }
  function objeto(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function p2(n) { return String(n).padStart(2, '0'); }
  function iso(k) { return /^\d{4}-\d{2}-\d{2}$/.test(k || '') && !isNaN(data(k)) && chave(data(k)) === k; }
  function data(k) { const a = String(k).split('-'); return new Date(+a[0], a[1] - 1, +a[2], 12); }
  function chave(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function mais(k, n) { const d = data(k); d.setDate(d.getDate() + n); return chave(d); }
  function dif(a, b) { return Math.round((data(b) - data(a)) / 864e5); }
  function semana(k) { return mais(k, -((data(k).getDay() + 6) % 7)); }
  function br(k) { const a = k.split('-'); return a[2] + '/' + a[1] + '/' + a[0]; }
  function deBr(s) { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s || ''); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; }
  function min(t) { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? +m[1] * 60 + +m[2] : NaN; }
  function hhmm(m) { m = Math.max(0, Math.min(1439, Math.round(m))); return p2(Math.floor(m / 60)) + ':' + p2(m % 60); }
  function uid(p) { return p + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6); }
  // Hoje e agora em Cuiabá, sem depender de theme.js (que no app vem depois).
  function agora() {
    try {
      const p = {};
      new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
      return { dia: p.year + '-' + p.month + '-' + p.day, min: +p.hour * 60 + +p.minute };
    } catch (e) { const d = new Date(); return { dia: chave(d), min: d.getHours() * 60 + d.getMinutes() }; }
  }
  function hoje() { return agora().dia; }

  // ---- consulta (usada por todas as páginas) ----------------------------------
  let memo = { raw: null, l: [] };
  function folgas() {
    const raw = lsGet(KEY);
    if (raw !== memo.raw) {
      const l = jparse(raw, []);
      memo = { raw, l: (Array.isArray(l) ? l : []).filter(f => f && f.id && iso(f.ini) && iso(f.fim) && f.fim >= f.ini).sort((a, b) => a.ini.localeCompare(b.ini)) };
    }
    return memo.l;
  }
  function em(k) { return folgas().find(f => f.ini <= k && k <= f.fim) || null; }
  // Primeiro dia aberto a partir de k (o próprio, se não é folga).
  function diaAberto(k) { for (let i = 0; i < 2000 && em(k); i++) k = mais(k, 1); return k; }
  function retornoDe(f) { return diaAberto(mais(f.fim, 1)); }
  function dias(f) { return dif(f.ini, f.fim) + 1; }
  function tipoDe(f) { return f && f.tipo === 'folga' ? 'folga' : 'ferias'; }
  function nome(f) { return tipoDe(f) === 'folga' ? 'folga' : 'férias'; }
  function icone(f) { return tipoDe(f) === 'folga' ? '☀️' : '🌴'; }
  // Quanto da semana sobra pra estudar (0 a 1), pelas horas de cada dia: é o que
  // a meta semanal vale numa semana com folga.
  function fator(wk, disp) {
    return fatorEntre(wk, mais(wk, 6), disp);
  }
  function fatorEntre(ini, fim, disp) {
    const l = folgas();
    if (!l.some(f => f.ini <= fim && f.fim >= ini)) return 1;
    const h = horasDia(disp === undefined ? jparse(lsGet(DISP), {}) : disp);
    let tot = 0, livre = 0;
    for (let k = ini, i = 0; k <= fim && i < 800; k = mais(k, 1), i++) {
      const v = h[WD[data(k).getDay()]];
      tot += v; if (!em(k)) livre += v;
    }
    return tot > 0 ? livre / tot : 1;
  }
  // Sequência de dias com estudo: folga sem estudo não soma e não quebra.
  function sequencia(temEstudo, desde) {
    let n = 0;
    for (let i = 0, k = desde || hoje(); i < 1500; i++, k = mais(k, -1)) {
      if (temEstudo(k)) n++;
      else if (i > 0 && !em(k)) break;
    }
    return n;
  }
  // Quantos dias de folga (sem estudo) há entre duas datas.
  function diasDeFolga(ini, fim, temEstudo) {
    let n = 0;
    for (let i = 0, k = ini; k <= fim && i < 800; k = mais(k, 1), i++) if (em(k) && !(temEstudo && temEstudo(k))) n++;
    return n;
  }
  const SEM = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const SEMC = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  function dm(k) { return k.slice(8) + '/' + k.slice(5, 7); }
  function diaCurto(k) { return SEMC[data(k).getDay()] + ' ' + dm(k); }
  function diaLongo(k) { return SEM[data(k).getDay()] + ', ' + dm(k); }
  function periodo(f) { return f.ini === f.fim ? diaCurto(f.ini) : diaCurto(f.ini) + ' a ' + diaCurto(f.fim); }
  // Pra quem tenta marcar algo num dia de folga: avisa e devolve true.
  function recusar(k) {
    const f = em(k);
    if (!f || f.fim < hoje()) return false;
    alert(`${diaCurto(k)} é dia de ${tipoDe(f) === 'folga' ? 'folga' : 'férias'}: o site fica fechado. Escolha uma data a partir de ${diaCurto(retornoDe(f))}, ou mude a ${tipoDe(f) === 'folga' ? 'folga' : 'data das férias'} no Planejamento.`);
    return true;
  }

  // ---- blocos do planejamento (mesmas regras de theme.js) ---------------------
  function ehRev(b) { return !!(b && (b.tipo === 'revisao' || b.revisao)); }
  function ehEtapa(b) { return !!(b && (b.etapaDe || b.dividida)); }
  function naFaixa(b) { return !!(b && b.semHorario && b.horaEstimada); }
  function dataBloco(wk, b) { return b.data || (b.dia == null ? null : mais(wk, b.dia === 0 ? 6 : b.dia - 1)); }
  function relogio(b) { const a = min(b.ini), z = min(b.fim); return a >= 0 && z > a ? z - a : 0; }
  function planejado(b) {
    const m = parseInt(b.minutos, 10);
    if (m > 0 || (m === 0 && ehEtapa(b))) return m;
    return b.semHorario ? 0 : relogio(b);
  }
  function estudado(b) {
    if (b.minutosFeitos != null && b.minutosFeitos !== '') return Math.max(0, Math.round(Number(b.minutosFeitos) || 0));
    return b.feito ? planejado(b) : 0;
  }
  function horasDia(disp) {
    const d = objeto(disp), h = {};
    let algum = false;
    WD.forEach(k => { h[k] = Math.max(0, parseFloat(d[k]) || 0); if (h[k] > 0) algum = true; });
    return algum ? h : Object.assign({}, DISP_SUG);
  }
  // Horários da rotina fixa por dia da semana (almoço, jantar, academia): o
  // formato e os padrões são os de plannerstudy.html (rotinaNorm/rotinaSlots).
  function rotinaPorDia(rot) {
    const r = objeto(rot), out = {};
    WD.forEach(k => { out[k] = []; });
    [['almoco', '12:00', '13:00', WD], ['jantar', '19:00', '20:00', WD], ['academia', '', '', []]].forEach(([k, i, f, ds]) => {
      const x = r[k] && typeof r[k] === 'object' ? r[k] : { modo: 'unico', inicio: i, fim: f, dias: ds };
      WD.forEach(wd => {
        const s = x.modo === 'porDia' ? objeto(objeto(x.porDia)[wd]) : (Array.isArray(x.dias) && x.dias.indexOf(wd) >= 0 ? x : {});
        const a = min(s.inicio), z = min(s.fim);
        if (z > a) out[wd].push([a, z]);
      });
    });
    return out;
  }

  // ---- estado em memória --------------------------------------------------------
  // Tudo o que a folga pode mexer, lido uma vez. O motor muda estes objetos e só
  // `gravar` toca no localStorage: a prévia é o mesmo cálculo, sem gravar.
  function lerEstado() {
    const planos = {}, foco = lsGet(FOCO) || null, snap = objeto(jparse(lsGet(SNAP), {}));
    lista(PLANOS).forEach(p => { if (p && p.id) planos[p.id] = p; });
    const encerrado = p => !!(p && (p.concluido || p.status === 'fechado'));
    const loja = (id, vivo, ler) => ({
      k: id || '-', id, vivo, info: planos[id] || null, encerrado: encerrado(planos[id]),
      plan: objeto(ler(PLAN, 'plan')), discs: [].concat(ler(DISC, 'disciplinas') || []).filter(d => d && d.id),
      horas: horasDia(ler(DISP, 'disp')), rotina: rotinaPorDia(ler(ROTINA, 'rotina'))
    });
    const lojas = [loja(foco, true, k => jparse(lsGet(k), null))];
    Object.keys(snap).forEach(pid => {
      if (pid === foco || !planos[pid] || !snap[pid] || !snap[pid].plan) return;
      lojas.push(loja(pid, false, (k, a) => jparse(snap[pid][a], null)));
    });
    return { lojas, snap, feed: lista(FEED), sims: lista(SIMS), tars: lista(TARS), folgas: JSON.parse(JSON.stringify(folgas())) };
  }
  function cadaBloco(plan, fn) {
    Object.keys(plan).forEach(wk => { if (Array.isArray(plan[wk])) plan[wk].slice().forEach(b => { if (b && b.id) fn(b, wk); }); });
  }
  function achar(plan, id) {
    for (const wk of Object.keys(plan)) {
      const i = Array.isArray(plan[wk]) ? plan[wk].findIndex(b => b && b.id === id) : -1;
      if (i >= 0) return { wk, i, b: plan[wk][i] };
    }
    return null;
  }
  // Troca o bloco `id` por `novo`, na semana da data dele (ou some com ele).
  function trocar(plan, id, novo, wk) {
    const f = achar(plan, id);
    wk = novo ? (novo.data ? semana(novo.data) : wk || (f && f.wk)) : null;
    if (f && f.wk === wk) { plan[wk][f.i] = novo; return; }
    if (f) plan[f.wk].splice(f.i, 1);
    if (!novo) return;
    if (!Array.isArray(plan[wk])) plan[wk] = [];
    plan[wk].push(novo);
  }

  // Grava o que mudou. Se faltar espaço no meio, volta tudo como estava.
  function gravar(est) {
    const out = [];
    const por = (k, v) => { const s = JSON.stringify(v), a = lsGet(k); if (s !== a && !(a == null && (s === '[]' || s === '{}'))) out.push([k, s, a]); };
    let snapMudou = false;
    est.lojas.forEach(l => {
      if (l.vivo) { por(PLAN, l.plan); return; }
      const s = JSON.stringify(l.plan);
      if (s !== est.snap[l.id].plan) { est.snap[l.id] = Object.assign({}, est.snap[l.id], { plan: s }); snapMudou = true; }
    });
    if (snapMudou) por(SNAP, est.snap);
    por(FEED, est.feed); por(SIMS, est.sims); por(TARS, est.tars);
    // O que a folga mudou só serve enquanto ela não acabou.
    const hj = hoje();
    est.folgas.forEach(f => { if (f.fim < hj) delete f.movidos; });
    por(KEY, est.folgas);
    let n = 0;
    try { for (; n < out.length; n++) localStorage.setItem(out[n][0], out[n][1]); }
    catch (e) {
      for (let i = Math.min(n, out.length - 1); i >= 0; i--) {
        try { if (out[i][2] == null) localStorage.removeItem(out[i][0]); else localStorage.setItem(out[i][0], out[i][2]); } catch (e2) {}
      }
      return false;
    }
    if (out.length) ['tmagenda', 'tmtarefas', 'tmrevisoes', 'tmfolgas'].concat(out.some(x => x[0] === SIMS) ? ['tmsimulados'] : []).forEach(ev => { try { window.dispatchEvent(new CustomEvent(ev)); } catch (e) {} });
    return true;
  }

  // ---- retrato de antes/depois ----------------------------------------------------
  function retrato(est) {
    const m = new Map();
    est.lojas.forEach(l => cadaBloco(l.plan, (b, wk) => m.set('b|' + l.k + '|' + b.id, { r: b, wk })));
    [['f', est.feed], ['s', est.sims], ['t', est.tars]].forEach(([t, arr]) => arr.forEach(r => { if (r && r.id) m.set(t + '||' + r.id, { r }); }));
    return m;
  }
  function congelar(est) { const m = retrato(est); m.forEach(x => { x.j = JSON.stringify(x.r); }); return m; }
  // [{ t, p, id, w, a, x, d, n, g, m }] — a/x: valores de antes (x = campos que
  // não existiam); d: de depois; y: campos que sumiram; n: registro novo;
  // g: grupo (volta tudo do grupo ou nada); m: minutos estudados na hora.
  function comparar(foto, est, grupos) {
    const out = [];
    retrato(est).forEach((x, k) => {
      const v = foto.get(k), [t, p, ...resto] = k.split('|'), id = resto.join('|');
      const j = JSON.stringify(x.r);
      if (v && v.j === j && v.wk === x.wk) return;
      const g = grupos[id] || (t === 'b' ? 'b' + (x.r.revHistId || x.r.etapaDe || x.r.transferidoDe || id) : t + id);
      const m = { t, id, g: t === 'f' || (t === 'b' && x.r.revHistId) ? 'r' + (x.r.revHistId || id) : g, d: {} };
      if (p) m.p = p;
      if (x.wk && t === 'b' && estudado(x.r) > 0) m.m = estudado(x.r);
      if (!v) { m.n = 1; if (x.r.data) m.d.data = x.r.data; out.push(m); return; }
      const antes = JSON.parse(v.j), depois = JSON.parse(j);
      if (x.wk) m.w = v.wk;
      m.a = {};
      Object.keys(Object.assign({}, antes, depois)).forEach(c => {
        const a = JSON.stringify(antes[c]), d = JSON.stringify(depois[c]);
        if (a === d) return;
        if (c in antes) m.a[c] = antes[c]; else (m.x = m.x || []).push(c);
        if (c in depois) m.d[c] = depois[c]; else (m.y = m.y || []).push(c);
      });
      out.push(m);
    });
    return out;
  }

  // Devolve ao lugar o que a folga adiou. Só o que ainda está como ela deixou:
  // sessão já estudada, arrastada ou reagendada depois fica como está.
  function desfazer(est, f) {
    const lotes = {};
    (f.movidos || []).forEach(m => { (lotes[m.l || 0] = lotes[m.l || 0] || []).push(m); });
    Object.keys(lotes).map(Number).sort((a, b) => b - a).forEach(l => {
      const grupos = {};
      lotes[l].forEach(m => { (grupos[m.g] = grupos[m.g] || []).push(m); });
      const atual = retrato(est);
      const pega = m => { const x = atual.get(m.t + '|' + (m.p || '') + '|' + m.id); return x ? x.r : null; };
      const intacto = m => {
        const r = pega(m);
        if (!r) return false;
        if (Object.keys(m.d).some(c => JSON.stringify(r[c]) !== JSON.stringify(m.d[c]))) return false;
        if ((m.y || []).some(c => c in r)) return false;
        if (m.t === 'b') return estudado(r) === (m.m || 0) && (!r.feito || 'feito' in m.d || !!m.m);
        if (m.t === 'f') return !r.concluido;
        if (m.t === 's') return r.status === 'agendado';
        return !r.feito;
      };
      Object.keys(grupos).forEach(g => {
        if (!grupos[g].every(intacto)) return;
        grupos[g].forEach(m => {
          const r = pega(m), loja = m.t === 'b' ? est.lojas.find(x => x.k === m.p) : null;
          if (m.n) { trocar(loja.plan, m.id, null); return; }
          const novo = Object.assign({}, r, m.a);
          (m.x || []).forEach(c => { delete novo[c]; });
          if (loja) { trocar(loja.plan, m.id, novo, m.w); return; }
          const arr = m.t === 'f' ? est.feed : m.t === 's' ? est.sims : est.tars;
          arr[arr.findIndex(y => y && y.id === m.id)] = novo;
        });
      });
    });
    f.movidos = [];
  }

  // ---- o adiamento -------------------------------------------------------------
  // Tira do período tudo o que está por fazer e põe a partir do retorno. Muda
  // `est` e devolve o resumo pra prévia. `soInteiras`: deixa quieta a sessão que
  // já tem estudo (ver `varrer`).
  function adiar(est, f, soInteiras) {
    const AG = window.TrackerMedAgenda, ag = agora(), hj = ag.dia;
    const dentro = k => !!k && k >= f.ini && k <= f.fim;
    const fechado = k => dentro(k) || est.folgas.some(o => o.id !== f.id && o.ini <= k && k <= o.fim);
    const aberto = k => { for (let i = 0; i < 2000 && fechado(k); i++) k = mais(k, 1); return k; };
    let ret = mais(f.fim, 1);
    if (ret < hj) ret = hj;
    ret = aberto(ret);
    const foto = congelar(est), grupos = {};
    const manter = f.manter || (f.manter = est.sims.filter(s => s && s.tipo === 'prova').map(s => s.id));
    const res = { manter, ini: f.ini, fim: f.fim, retorno: ret, dias: dias(f), sessoes: [], simulados: [], revisoes: [], seguintes: [], tarefas: [], provas: [], depoisDaProva: [] };

    // 1. O que precisa sair do período ------------------------------------------
    const itens = [], saem = {}, sessoes = {};
    est.lojas.forEach(l => {
      if (l.encerrado) return;
      const nomeDisc = b => { const d = l.discs.find(x => x.id === b.discId); return (d && d.nome) || b.matNome || 'Estudo'; };
      const ie = AG && AG.indice ? AG.indice(l.plan) : null;
      cadaBloco(l.plan, (b, wk) => {
        if (b.tipo !== 'estudo' || b.extra) return;
        const s = ie ? AG.sessaoIE(b.id, ie) : null;
        // Sessão começada que ainda tem tempo sem horário marcado: esse resto
        // também vai pra depois da volta.
        if (s && s.id === b.id && !sessoes[l.k + '|' + b.id]) {
          sessoes[l.k + '|' + b.id] = { l, id: s.id, feitoMin: s.feitoMin };
          if (!soInteiras && dentro(s.data) && !s.fechada && s.feitoMin > 0 && s.semHorarioMin > 0)
            itens.push({ t: 'resto', l, id: s.id, de: s.data, ini: s.ini || '08:00', dur: s.semHorarioMin, peso: s.semHorarioMin, disc: b.discId, nome: nomeDisc(b), sub: s.conteudo || b.conteudo || '', ordem: 1 });
        }
        if (b.feito || b.transferidoPara || b.semEtapa) return;
        const de = dataBloco(wk, b);
        if (!dentro(de)) return;
        const fez = estudado(b), plano = planejado(b), falta = plano - fez;
        if (fez > 0 && (soInteiras || falta <= 5)) return;  // começada e praticamente cumprida
        const sem = naFaixa(b);
        itens.push({
          t: fez > 0 ? 'parte' : 'sessao', l, id: b.id, de, ini: b.ini || '08:00', disc: b.discId, sem,
          dur: fez > 0 ? falta : (sem ? 0 : (relogio(b) || plano || 60)), peso: fez > 0 ? falta : (plano || MIN_SEM_META),
          etapa: s ? s.id : null, comecada: !!(s && s.feitoMin > 0), nome: nomeDisc(b), sub: b.conteudo || '', ordem: 0,
          inicio: !!b.inicio && !fez && !s
        });
        if (!fez) saem[l.k + '|' + b.id] = 1;
      });
    });
    const horaSim = s => { const h = (s.agenda || {}).hora; return min(h) >= 0 ? h : ''; };
    const durSim = s => { const g = s.agenda || {}; return min(g.tempo) > 0 ? min(g.tempo) : Math.min(300, Math.max(60, (parseInt(g.questoes, 10) || 0) * 3)); };
    const dataSim = s => (s.agenda && iso(s.agenda.data)) ? s.agenda.data : s.data;
    const lojaSim = s => est.lojas.find(l => l.id && l.id === s.planoId) || est.lojas[0];
    est.sims.forEach(s => {
      if (!s || s.status !== 'agendado' || !dentro(dataSim(s))) return;
      const q = parseInt((s.agenda || {}).questoes, 10) || 0;
      const it = { t: 'simulado', l: lojaSim(s), id: s.id, tipo: s.tipo || 'simulado', de: dataSim(s), ini: horaSim(s) || '08:00', sem: !horaSim(s), dur: durSim(s), peso: durSim(s), nome: s.materia || 'Simulado', sub: q ? q + (q === 1 ? ' questão' : ' questões') : '', ordem: 0 };
      if (manter.indexOf(s.id) >= 0) { it.fica = true; res.simulados.push(it); return; }
      itens.push(it); saem['s|' + s.id] = 1;
    });
    itens.sort((a, b) => a.de.localeCompare(b.de) || (min(a.ini) - min(b.ini)) || (a.ordem - b.ordem));

    // 2. O que já ocupa os dias depois da volta ------------------------------------
    // Tempo de estudo por plano e dia; horário do relógio é um só pra todos.
    const uso = {}, ocup = {};
    const usar = (l, k, m) => { uso[l.k + '|' + k] = (uso[l.k + '|' + k] || 0) + m; };
    const ocupar = (k, a, z) => { if (z > a) (ocup[k] = ocup[k] || []).push([a, z]); };
    est.lojas.forEach(l => cadaBloco(l.plan, (b, wk) => {
      const k = dataBloco(wk, b);
      if (!k || k < ret || saem[l.k + '|' + b.id] || b.semEtapa || (l.encerrado && !estudado(b))) return;
      if (b.tipo === 'estudo') usar(l, k, !b.feito && b.transferidoPara ? estudado(b) : Math.max(planejado(b), estudado(b)));
      if (!naFaixa(b)) ocupar(k, min(b.ini), min(b.fim));
    }));
    est.sims.forEach(s => {
      if (!s || s.status !== 'agendado' || saem['s|' + s.id]) return;
      const k = dataSim(s);
      if (!k || k < ret) return;
      usar(lojaSim(s), k, durSim(s));
      if (horaSim(s)) ocupar(k, min(horaSim(s)), min(horaSim(s)) + durSim(s));
    });
    const livre = (k, a, d) => {
      const wd = WD[data(k).getDay()], bate = o => a < o[1] && a + d > o[0];
      if (a + d > 1439 || (ocup[k] || []).some(bate)) return false;
      return !est.lojas.some(l => !l.encerrado && ((l.vivo && l.rotina[wd].some(bate)) ||
        l.discs.some(x => (x.status === 'em-curso' || !x.status) && (x.aulas || []).some(au => au && au.dia === wd && bate([min(au.inicio), min(au.fim)])))));
    };
    // Horário num dia: o mesmo de antes, se estiver livre; senão o primeiro.
    const horario = (k, pref, d) => {
      const piso = k === hj ? Math.ceil(ag.min / 30) * 30 : 0;
      if (pref >= piso && livre(k, pref, d)) return pref;
      for (let m = Math.max(480, piso); m + d <= 1320; m += 30) if (livre(k, m, d)) return m;
      return null;
    };
    const vaga = it => {
      const l = it.l, disc = it.disc ? l.discs.find(x => x.id === it.disc) : null;
      let fixos = disc && Array.isArray(disc.diasFixos) && disc.diasFixos.length ? disc.diasFixos.map(Number) : null;
      const cap = wd => (fixos && fixos.indexOf(wd) < 0 ? 0 : l.horas[WD[wd]] * 60);
      if (fixos && ![0, 1, 2, 3, 4, 5, 6].some(cap)) fixos = null;     // dias fixos sem hora nenhuma
      const maior = Math.max.apply(null, [0, 1, 2, 3, 4, 5, 6].map(cap));
      const desde = it.apos > ret ? it.apos : ret;
      for (let i = 0, k = desde; i < HORIZONTE; i++, k = mais(k, 1)) {
        if (fechado(k)) continue;
        const c = cap(data(k).getDay()), u = uso[l.k + '|' + k] || 0;
        // Sessão maior que qualquer dia: vai no primeiro dia ainda vazio.
        if (!(c > 0) || !(u + it.peso <= c || (it.peso > maior && !u))) continue;
        const a = it.sem ? 0 : horario(k, min(it.ini), it.dur);
        if (a == null) continue;
        return { k, a };
      }
      return { k: aberto(desde), a: it.sem ? 0 : (min(it.ini) || 480) };
    };

    // 3. Sessões e simulados, na ordem em que estavam --------------------------------
    const tocadas = {};
    // Início agendado de um assunto (inicios.js): os da mesma matéria seguem na
    // ordem que a aluna definiu, cada um no seu dia. { plano|matéria: último posto }
    const ultimo = {}, fila = it => it.l.k + '|' + it.disc;
    const por = it => {
      const u = it.inicio ? ultimo[fila(it)] : null;
      if (u) it.apos = it.de > u.de ? mais(u.para, 1) : u.para;
      const v = vaga(it), k = v.k, ini = hhmm(v.a), fim = hhmm(v.a + it.dur), plan = it.l.plan;
      usar(it.l, k, it.peso);
      if (!it.sem) ocupar(k, v.a, v.a + it.dur);
      Object.assign(it, { para: k, hora: it.sem ? '' : ini });
      if (it.inicio) ultimo[fila(it)] = it;
      if (it.t === 'simulado') {
        const i = est.sims.findIndex(s => s && s.id === it.id), s = est.sims[i];
        const g = Object.assign({}, s.agenda, { data: k });
        if (!it.sem) g.hora = ini;
        g.eventos = (Array.isArray(g.eventos) ? g.eventos.slice() : []).concat([{ em: Date.now(), acao: 'reagendado', de: it.de, para: k }]);
        est.sims[i] = Object.assign({}, s, { data: k, agenda: g, adiadoDe: s.adiadoDe || it.de });
        res.simulados.push(it);
        return;
      }
      res.sessoes.push(it);
      const marca = b => { b.adiadoDe = b.adiadoDe || it.de; b.auto = false; };
      if (it.t === 'resto') {
        const nova = AG.novaEtapa(plan, it.id, { data: k, ini, fim });
        if (nova) { marca(nova); tocadas[it.l.k + '|' + it.id] = it; grupos[nova.id] = 'b' + it.id; }
        return;
      }
      const x = achar(plan, it.id), b = x.b;
      if (it.t === 'parte') {
        if (it.etapa) {
          // Etapa parada no meio: fecha com o que foi feito, e o resto vira outra.
          b.feito = true; b.minutosFeitos = estudado(b);
          const nova = AG.novaEtapa(plan, it.etapa, { data: k, ini, fim, mods: b.modalidadesPrev, outra: b.modalidadePrevOutra });
          if (nova) { marca(nova); if (b.materialId) nova.materialId = b.materialId; tocadas[it.l.k + '|' + it.etapa] = it; grupos[nova.id] = 'b' + it.etapa; }
          return;
        }
        // Sessão comum começada: a mesma transferência do "→ hoje". O que foi
        // estudado fica no dia; uma nova, com o que faltava, vai pra depois.
        const nova = { id: uid('b'), tipo: 'estudo', discId: b.discId || null, matNome: b.matNome || null, conteudo: b.conteudo || '', conteudoId: b.conteudoId || null, topicoId: b.topicoId || null,
          dia: data(k).getDay(), data: k, ini, fim, feito: false, auto: false, transferidoDe: b.id, transferidoDeData: it.de, adiadoDe: b.adiadoDe || it.de };
        if (b.materialId) nova.materialId = b.materialId;
        if (it.sem) Object.assign(nova, { semHorario: true, horaEstimada: true, ini: '00:00', fim: '00:00', minutos: it.dur });
        trocar(plan, b.id, Object.assign({}, b, { transferidoPara: semana(k) + '#' + data(k).getDay(), transferidoEm: new Date().toISOString() }), x.wk);
        trocar(plan, nova.id, nova);
        grupos[nova.id] = 'b' + b.id;
        return;
      }
      if (it.etapa) grupos[it.id] = 'b' + it.etapa;
      if (b.dividida && it.comecada) {
        // Etapa 1 por fazer numa sessão que já tem outra feita: o plano fica no
        // dia dela e a etapa muda sozinha.
        const nova = AG.moverEtapa(plan, b.id, k, ini, fim);
        if (nova) { marca(nova); grupos[nova.id] = 'b' + it.etapa; it.id = nova.id; }
        return;
      }
      const novo = Object.assign({}, b, { data: k, dia: data(k).getDay() });
      if (!it.sem) { novo.ini = ini; novo.fim = fim; }
      marca(novo);
      if (!b.dividida) delete novo.previsto;
      trocar(plan, b.id, novo);
      if (it.etapa) tocadas[it.l.k + '|' + it.etapa] = tocadas[it.l.k + '|' + it.etapa] || it;
    };
    itens.forEach(por);
    // O início que estava marcado pra depois da folga, mas ficaria antes de um que
    // foi adiado, anda também.
    est.lojas.forEach(l => {
      if (l.encerrado || !Object.keys(ultimo).some(k => ultimo[k].l === l)) return;
      const postos = {}, seguem = [];
      itens.forEach(it => { postos[it.id] = 1; });
      cadaBloco(l.plan, (b, wk) => {
        const de = dataBloco(wk, b), disc = l.discs.find(x => x.id === b.discId);
        if (b.tipo !== 'estudo' || !b.inicio || b.extra || b.feito || b.transferidoPara || ehEtapa(b) || estudado(b) || postos[b.id] || de < ret || !ultimo[l.k + '|' + b.discId]) return;
        seguem.push({ t: 'sessao', l, id: b.id, de, ini: b.ini || '08:00', disc: b.discId, sem: naFaixa(b), dur: naFaixa(b) ? 0 : (relogio(b) || planejado(b) || 60), peso: planejado(b) || MIN_SEM_META,
          etapa: null, comecada: false, nome: (disc && disc.nome) || 'Estudo', sub: b.conteudo || '', ordem: 0, inicio: true });
      });
      seguem.sort((a, b) => a.de.localeCompare(b.de) || (min(a.ini) - min(b.ini))).forEach(it => {
        if (it.de > ultimo[fila(it)].para) return;
        usar(l, it.de, -it.peso);
        itens.push(it);
        por(it);
      });
    });
    // Sessão dividida que ainda não começou: o plano dela (o dia em que conta nos
    // afazeres) acompanha a primeira etapa.
    Object.keys(tocadas).forEach(t => {
      const s = sessoes[t], x = s && achar(s.l.plan, s.id);
      if (!x) return;
      const r = x.b;
      if (!s.feitoMin && r.previsto && dentro(r.previsto.data)) {
        const primeira = AG.sessaoIE(s.id, AG.indice(s.l.plan)).etapas[0];
        const dur = min(r.previsto.fim) - min(r.previsto.ini);
        const p = Object.assign({}, r.previsto, { data: primeira.data });
        if (primeira.ini && dur > 0) { p.ini = primeira.ini; p.fim = hhmm(min(primeira.ini) + dur); }
        const novo = Object.assign({}, r, { previsto: p });
        if (r.semEtapa) Object.assign(novo, { data: p.data, dia: data(p.data).getDay(), ini: p.ini || r.ini, fim: p.ini || r.fim });
        trocar(s.l.plan, r.id, novo, x.wk);
      }
      if (s.feitoMin) AG.ajustarSessao(s.l.plan, s.id);
      grupos[s.id] = 'b' + s.id;
    });

    // 4. Revisões, na ordem das datas ---------------------------------------------
    const blocoDe = {}, usado = {};
    est.lojas.forEach(l => cadaBloco(l.plan, b => {
      if (!ehRev(b)) return;
      const x = { l, id: b.id };
      blocoDe['i' + b.id] = blocoDe['i' + b.id] || x;
      if (b.revHistId) blocoDe['h' + b.revHistId] = blocoDe['h' + b.revHistId] || x;
      if (b.parentId && b.revisaoOrdem != null) blocoDe['p' + b.parentId + '|' + b.revisaoOrdem] = blocoDe['p' + b.parentId + '|' + b.revisaoOrdem] || x;
    }));
    const revs = [], noFeed = {}, cheio = {};
    est.feed.forEach((r, i) => {
      if (!r || !r.id) return;
      noFeed[r.id] = 1;
      const unica = r.revConfigured && !r.scheduled && !(r.revOffsets || []).length;
      const x = blocoDe['i' + r.revBlocoId] || blocoDe['i' + r.blocoId] || blocoDe['h' + r.id] || (r.parentId ? blocoDe['p' + r.parentId + '|' + r.revisaoOrdem] : null);
      if (x && r.scheduled) usado[x.id] = 1;
      if (r.revisar !== true || r.concluido || !(r.scheduled || unica)) return;
      const de = deBr(r.data);
      if (!de) return;
      if (x) usado[x.id] = 1;
      if (de >= ret && r.adiadoDe && !dentro(de)) cheio[de] = (cheio[de] || 0) + 1;
      revs.push({ t: 'revisao', i, id: r.id, bloco: x || null, unica, pai: r.parentId || r.id, de, nome: r.materia || 'Revisão', sub: r.conteudo || '', n: i });
    });
    // Bloco de revisão pendente sem entrada no feed (dado antigo).
    est.lojas.forEach(l => cadaBloco(l.plan, (b, wk) => {
      if (l.encerrado || !ehRev(b) || usado[b.id] || b.extra || b.registroRev || b.fromTimer || b.feito || estudado(b) || (b.revHistId && noFeed[b.revHistId])) return;
      const de = dataBloco(wk, b);
      if (de) revs.push({ t: 'revisao', id: b.id, bloco: { l, id: b.id }, pai: b.parentId || b.id, de, nome: b.matNome || 'Revisão', sub: b.conteudo || '', n: 1e6 });
    }));
    revs.sort((a, b) => a.de.localeCompare(b.de) || a.n - b.n);
    const andou = {}, ultima = {};
    revs.forEach(r => {
      const d = andou[r.pai] || 0;
      if (dentro(r.de)) {
        let k = mais(r.de, d);
        if (k < ret) k = ret;
        if (ultima[r.pai] && k <= ultima[r.pai]) k = mais(ultima[r.pai], 1);
        k = aberto(k);
        while ((cheio[k] || 0) >= MAX_REV) k = aberto(mais(k, 1));
        cheio[k] = (cheio[k] || 0) + 1;
        r.para = k; res.revisoes.push(r);
      } else if (d > 0 && r.de > f.fim) {
        let k = aberto(mais(r.de, d));
        if (ultima[r.pai] && k <= ultima[r.pai]) k = aberto(mais(ultima[r.pai], 1));
        r.para = k; r.seguinte = true; res.seguintes.push(r);
      } else return;
      andou[r.pai] = dif(r.de, r.para); ultima[r.pai] = r.para;
      if (r.i != null) {
        const x = est.feed[r.i], novo = Object.assign({}, x, { data: br(r.para) });
        if (r.unica && !x.concluidoEm) novo.concluidoEm = r.de;     // a data do estudo não muda
        if (!r.seguinte) novo.adiadoDe = x.adiadoDe || r.de;
        est.feed[r.i] = novo;
      }
      const f0 = r.bloco && achar(r.bloco.l.plan, r.bloco.id);
      if (!f0) return;
      grupos[f0.b.id] = 'r' + r.id;
      if (estudado(f0.b) > 0 || f0.b.feito) return;                // tempo já contado fica no dia dele
      const d0 = relogio(f0.b) || 30, pref = min(f0.b.ini) >= 0 ? min(f0.b.ini) : 1260;
      const h = [pref, 1260, 1290, 1320, 1350, 1380, 1230, 1200, 1110, 1080].find(m => livre(r.para, m, d0));
      const a = h == null ? pref : h;
      ocupar(r.para, a, a + d0);
      r.hora = hhmm(a);
      const novo = Object.assign({}, f0.b, { data: r.para, dia: data(r.para).getDay(), ini: hhmm(a), fim: hhmm(a + d0) });
      if (!r.seguinte) novo.adiadoDe = f0.b.adiadoDe || r.de;
      trocar(r.bloco.l.plan, f0.b.id, novo);
    });

    // 5. Tarefas escritas à mão ------------------------------------------------------
    const novaData = {};
    est.lojas.forEach(l => cadaBloco(l.plan, (b, wk) => { novaData[b.id] = dataBloco(wk, b); }));
    const mudou = {};
    itens.concat(res.revisoes, res.seguintes).forEach(it => { const id = it.bloco ? it.bloco.id : it.id; mudou[id] = it.para; if (it.etapa) mudou[it.etapa] = mudou[it.etapa] || it.para; });
    let ordem = est.tars.reduce((m, t) => (t && t.data === ret ? Math.max(m, t.ordem || 0) : m), 0);
    est.tars.map((t, i) => ({ t, i })).filter(x => x.t && x.t.data && !x.t.feito && !x.t.dispensada)
      .sort((a, b) => String(a.t.data).localeCompare(String(b.t.data)) || (a.t.ordem || 0) - (b.t.ordem || 0))
      .forEach(({ t, i }) => {
        const v = t.vinculo && t.vinculo.junto ? t.vinculo.blocoId : null;
        const k = v && mudou[v] ? mudou[v] : (dentro(t.data) ? ret : null);
        if (!k || k === t.data) return;
        est.tars[i] = Object.assign({}, t, { data: k, movidaDe: t.movidaDe || t.data });
        if (k === ret) est.tars[i].ordem = ++ordem;
        res.tarefas.push({ t: 'tarefa', id: t.id, de: t.data, para: k, nome: t.texto || '' });
      });

    // 6. Avisos: prova no meio da folga, e o que passou da data da prova -----------
    est.lojas.forEach(l => {
      if (l.encerrado) return;
      l.discs.forEach(d => (d.provas || []).forEach(p => { if (p && dentro(p.data)) res.provas.push({ nome: (p.nome ? p.nome + ' · ' : '') + (d.nome || 'Prova'), data: p.data }); }));
      const alvo = l.info && (l.info.dataProva || l.info.dataAlvo);
      if (!iso(alvo)) return;
      if (dentro(alvo)) res.provas.push({ nome: l.info.nome || 'Prova', data: alvo });
      const n = itens.filter(it => it.l === l && it.de <= alvo && it.para > alvo).length;
      if (n) res.depoisDaProva.push({ nome: l.info.nome || 'prova', data: alvo, n });
    });
    res.provas.sort((a, b) => a.data.localeCompare(b.data));
    res.simulados.sort((a, b) => a.de.localeCompare(b.de));

    const lote = (f.movidos || []).reduce((m, x) => Math.max(m, x.l || 0), 0) + 1;
    f.movidos = (f.movidos || []).concat(comparar(foto, est, grupos).map(m => Object.assign(m, { l: lote })));
    return res;
  }

  // ---- marcar, mudar, cancelar ----------------------------------------------------
  function validar(est, o) {
    const hj = hoje(), antiga = o.id ? est.folgas.find(f => f.id === o.id) : null;
    if (o.id && !antiga) return 'Essa folga não existe mais (foi apagada em outra aba ou aparelho?). Recarregue a página.';
    if (!iso(o.ini) || !iso(o.fim)) return 'Escolha o primeiro e o último dia.';
    if (o.ini < hj && !(antiga && antiga.ini === o.ini)) return 'O primeiro dia já passou. Escolha hoje ou uma data futura.';
    if (o.fim < o.ini) return 'O último dia precisa ser igual ou depois do primeiro.';
    if (o.ini > mais(hj, 730)) return 'Essa data está longe demais. Confira o ano.';
    if (dif(o.ini, o.fim) + 1 > MAX_DIAS) return `O período pode ter no máximo ${MAX_DIAS} dias. Confira as datas.`;
    const outra = est.folgas.find(f => f.id !== o.id && f.ini <= o.fim && f.fim >= o.ini);
    if (outra) return `Você já tem ${nome(outra)} nesse período (${periodo(outra)}). Escolha datas que não se cruzem.`;
    return '';
  }
  // Aplica uma mudança na lista: desfaz as folgas adiadas depois (da mais nova
  // pra mais antiga) até chegar nela, muda, e adia de novo na mesma ordem. Assim
  // o resultado é o mesmo de ter marcado tudo já com as datas certas.
  function refazer(est, id, mudar) {
    const hj = hoje();
    const pilha = est.folgas.filter(f => f.fim >= hj || f.id === id).sort((a, b) => (a.aplicadaEm || 0) - (b.aplicadaEm || 0));
    const pos = pilha.findIndex(f => f.id === id), refaz = pilha.slice(pos);
    refaz.slice().reverse().forEach(f => desfazer(est, f));
    const fica = mudar(pilha[pos]);
    if (!fica) est.folgas = est.folgas.filter(f => f.id !== id);
    let res = null;
    refaz.forEach(f => { if (f.id === id && !fica) return; const r = adiar(est, f); if (f.id === id) res = r; });
    return res;
  }
  function preparar(o) {
    const est = lerEstado(), erro = validar(est, o);
    if (erro) return { ok: false, erro };
    const f = { ini: o.ini, fim: o.fim, tipo: o.ini === o.fim && o.tipo !== 'ferias' ? 'folga' : 'ferias' };
    let res;
    if (o.id) res = refazer(est, o.id, a => { Object.assign(a, f, { mudadaEm: Date.now() }); if (o.manter) a.manter = o.manter.slice(); return a; });
    else {
      const nova = Object.assign({ id: uid('fg'), criadoEm: Date.now(), aplicadaEm: Date.now() }, f, o.manter ? { manter: o.manter.slice() } : {});
      est.folgas.push(nova);
      o.novoId = nova.id;
      res = adiar(est, nova);
    }
    return { ok: true, est, res };
  }
  const SEM_ESPACO = 'Não deu pra salvar: o armazenamento do navegador está cheio ou bloqueado. Nada mudou.';
  function copiar() { try { const C = window.TrackerMedCopias; return C && C.salvarEsperando ? C.salvarEsperando('antes-folga', 2000) : Promise.resolve(); } catch (e) { return Promise.resolve(); } }
  // Só calcula: { ok, erro, res } — `res` é o resumo de `adiar`.
  function simular(o) { const p = preparar(Object.assign({}, o)); return p.ok ? { ok: true, res: p.res } : p; }
  // Grava: { ok, erro, res, id, copia } — `copia` é a promessa da cópia de segurança.
  function salvar(o) {
    o = Object.assign({}, o);
    const p = preparar(o);
    if (!p.ok) return p;
    const copia = copiar();                    // a foto é tirada agora, antes de gravar
    if (!gravar(p.est)) return { ok: false, erro: SEM_ESPACO };
    // Marcou hoje: fecha na hora, mesmo com a janela de marcar ainda aberta.
    if (em(hoje())) travar(em(hoje())); else conferir();
    return { ok: true, res: p.res, id: o.id || o.novoId, copia };
  }
  // Cancelar uma folga que ainda não começou (ou que começa hoje): tudo volta.
  function cancelar(id) {
    const est = lerEstado(), f = est.folgas.find(x => x.id === id);
    if (!f) return { ok: false, erro: 'Essa folga não existe mais. Recarregue a página.' };
    if (f.ini < hoje()) return { ok: false, erro: 'Essa folga já começou. Use “Mudar a data de retorno”.' };
    refazer(est, id, () => null);
    const copia = copiar();
    if (!gravar(est)) return { ok: false, erro: SEM_ESPACO };
    conferir();
    return { ok: true, copia };
  }
  // Ids dos simulados agendados pra um período.
  function noPeriodo(ini, fim) {
    return lista(SIMS).filter(s => s && s.status === 'agendado' && s.data >= ini && s.data <= fim).map(s => s.id);
  }
  // Mudar o dia da volta: hoje, antes ou depois do que estava marcado.
  function mudarRetorno(id, volta) {
    const f = folgas().find(x => x.id === id), hj = hoje();
    if (!f) return { ok: false, erro: 'Essa folga não existe mais. Recarregue a página.' };
    if (!iso(volta)) return { ok: false, erro: 'Escolha a data de retorno.' };
    if (volta < hj) return { ok: false, erro: 'Essa data já passou. Escolha hoje ou uma data futura.' };
    if (volta <= f.ini) return cancelar(id);
    // Simulado que está num desses dias ficou lá de propósito: continua.
    const manter = (f.manter || []).concat(noPeriodo(f.ini, f.fim)).filter((x, i, a) => a.indexOf(x) === i);
    const fim = mais(volta, -1);
    return salvar({ id, ini: f.ini, fim, tipo: fim === f.ini ? 'folga' : 'ferias', manter });
  }
  // Rede de segurança: o que apareceu depois num dia de folga (revisões
  // configuradas hoje que cairiam lá, algo vindo de um aparelho com o site
  // antigo) também vai pra depois da volta. Não faz nada se não há o que mover.
  // Provas e simulados marcados de propósito nesses dias ficam.
  function varrer(o) {
    o = o || {};
    const hj = hoje(), alvo = folgas().filter(f => f.fim >= mais(hj, -3) && (!o.calma || Date.now() - Math.max(f.criadoEm || 0, f.mudadaEm || 0) > 6e5));
    if (!alvo.length) return 0;
    const est = lerEstado();
    let n = 0;
    est.folgas.filter(f => alvo.some(x => x.id === f.id)).forEach(f => {
      const antes = f.movidos ? f.movidos.length : 0, manter = f.manter, tars = est.tars;
      f.manter = est.sims.map(s => s && s.id);
      if (f.fim >= hj) est.tars = [];         // tarefa escrita num dia que ainda vai chegar fica até lá
      adiar(est, f, true);
      est.tars = f.fim >= hj ? tars : est.tars;
      f.manter = manter || [];
      n += f.movidos.length - antes;
    });
    return n && gravar(est) ? n : 0;
  }

  // ---- a tela "fechado" --------------------------------------------------------------
  // O rosto da plaquinha: aberta pela primeira vez no dia, "Fechado para
  // descanso."; insistindo (o botão, ou abrir o site de novo no mesmo dia), ela
  // vira. O "já abriu hoje" é deste aparelho, não vai pra nuvem.
  const VISTO = 'tmfolga.visto';
  const CSS = `
#fgLock{position:fixed;inset:0;z-index:2147483000;display:flex;flex-direction:column;align-items:center;gap:44px;padding:24px;overflow:auto;box-sizing:border-box;color:#FAF0EE;font-family:"Inter Tight",-apple-system,BlinkMacSystemFont,sans-serif;font-size:16px;line-height:1.4;text-align:left;-webkit-font-smoothing:antialiased;background:#1C0919 radial-gradient(120% 90% at 50% 0%,#4A1C42 0%,#2B0F26 55%,#1C0919 100%)}
#fgLock::before,#fgLock::after{content:"";flex:1 0 0;margin-bottom:-44px}#fgLock::after{margin:-44px 0 0}
#fgLock *{box-sizing:border-box;margin:0}
#fgLock [hidden]{display:none!important}
#fgLock .fg-pend{position:relative;flex:none;width:min(560px,100%);padding-top:92px;perspective:1400px}
#fgLock .fg-pend svg{position:absolute;left:0;right:0;top:0;width:100%;height:100px;display:block}
#fgLock .fg-prego{position:absolute;left:50%;top:7px;width:14px;height:14px;margin-left:-7px;border-radius:50%;background:#FFB8D2}
#fgLock .fg-placa{position:relative;transform-style:preserve-3d;transition:transform .7s cubic-bezier(.3,.7,.2,1);cursor:pointer}
#fgLock.insiste .fg-placa{transform:rotateY(180deg)}
#fgLock.sem-giro .fg-placa{transition:none}
#fgLock .fg-face{min-height:252px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:14px;padding:40px 36px;border-radius:20px;backface-visibility:hidden;-webkit-backface-visibility:hidden;box-shadow:0 30px 60px rgba(0,0,0,.38)}
#fgLock .fg-face::after{content:"";position:absolute;inset:10px;border-radius:12px;border:1.5px solid currentColor;opacity:.22;pointer-events:none}
#fgLock .fg-frente{background:#FAF0EE;color:#2B0F26}
#fgLock .fg-verso{position:absolute;inset:0;transform:rotateY(180deg);background:#C2255C;color:#FFF4F7}
#fgLock .fg-t{font-family:"Fraunces",Georgia,serif;font-weight:500;font-size:clamp(31px,6.4vw,46px);line-height:1.08;letter-spacing:-.025em;text-wrap:balance}
#fgLock .fg-s{font-size:17px;line-height:1.45;color:#56304A}
#fgLock .fg-verso .fg-s{font-family:"Fraunces",Georgia,serif;font-style:italic;font-size:20px;color:#FFE1EA}
#fgLock .fg-s b{font-weight:700;color:#C2255C;white-space:nowrap}
#fgLock .fg-acts{flex:none;display:flex;flex-direction:column;align-items:center;gap:16px}
#fgLock button{font-family:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
#fgLock button:focus-visible,#fgLock input:focus-visible{outline:2px solid #FFB8D2;outline-offset:3px}
#fgLock .fg-btn{border:1.5px solid rgba(255,184,210,.55);background:transparent;color:#FFD9E6;font-weight:600;font-size:15px;padding:13px 28px;border-radius:999px}
#fgLock .fg-btn:hover{background:rgba(255,184,210,.12)}
#fgLock .fg-link{border:0;background:none;color:#CDAFC3;font-weight:500;font-size:13.5px;text-decoration:underline;text-underline-offset:4px;padding:8px}
#fgLock .fg-link:hover{color:#FAF0EE}
#fgLock .fg-box{flex:none;width:min(420px,100%);background:#fff;color:#2B0F26;border-radius:16px;padding:26px 26px 22px;box-shadow:0 30px 60px rgba(0,0,0,.4);color-scheme:light}
#fgLock .fg-box h2{font:500 25px/1.15 "Fraunces",Georgia,serif;letter-spacing:-.02em;margin-bottom:16px;color:#2B0F26}
#fgLock .fg-box label{display:block;font-size:13px;font-weight:600;color:#56304A;margin-bottom:6px}
#fgLock .fg-box input{display:block;width:100%;min-width:0;min-height:48px;padding:11px 14px;border:1px solid #EFDBDD;border-radius:9px;background:#FAF0EE;color:#2B0F26;font:400 16px "Inter Tight",sans-serif;font-variant-numeric:tabular-nums;-webkit-appearance:none;appearance:none}
#fgLock .fg-box input:focus-visible{outline-color:#C2255C;outline-offset:1px}
#fgLock .fg-box p{font-size:14px;line-height:1.5;color:#56304A;margin:14px 0 18px}
#fgLock .fg-box p.erro{color:#B3123F;font-weight:600}
#fgLock .fg-row{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap}
#fgLock .fg-row button{font-weight:600;font-size:14px;padding:11px 18px;border-radius:9px;border:1px solid #EFDBDD;background:#fff;color:#2B0F26}
#fgLock .fg-row .ok{background:#C2255C;border-color:#C2255C;color:#fff}
#fgLock .fg-row .ok:disabled{opacity:.45;cursor:default}
#fgLock .fg-row button:focus-visible{outline-color:#C2255C;outline-offset:2px}
@keyframes fgBalanca{20%{transform:rotateY(180deg) rotateZ(-2.2deg)}50%{transform:rotateY(180deg) rotateZ(1.6deg)}80%{transform:rotateY(180deg) rotateZ(-.7deg)}}
#fgLock.balanca .fg-placa{animation:fgBalanca .55s ease;transform-origin:50% -80px}
@media (max-width:480px){#fgLock{gap:34px}#fgLock::before{margin-bottom:-34px}#fgLock::after{margin-top:-34px}#fgLock .fg-face{min-height:236px;padding:34px 24px}#fgLock .fg-s{font-size:16px}}
@media (max-height:520px){#fgLock{gap:20px}#fgLock .fg-face{min-height:180px;padding:24px}#fgLock .fg-acts{gap:6px}}
@media (prefers-reduced-motion:reduce){#fgLock .fg-placa{transition:none}#fgLock.balanca .fg-placa{animation:none}}
@media print{#fgLock{position:absolute}}`;
  let tela = null, atual = null, esperaDesde = 0;

  function $(s) { return tela.querySelector(s); }
  function virar(insiste, semGiro) {
    tela.classList.toggle('sem-giro', !!semGiro);
    tela.classList.toggle('insiste', insiste);
    $('.fg-frente').setAttribute('aria-hidden', String(insiste));
    $('.fg-verso').setAttribute('aria-hidden', String(!insiste));
  }
  function insistir() {
    if (!tela.classList.contains('insiste')) { virar(true); return; }
    tela.classList.remove('balanca'); void tela.offsetWidth; tela.classList.add('balanca');
  }
  function pintarData() { $('.fg-s b').textContent = br(retornoDe(atual)); }
  function abrirData() {
    const hj = hoje(), inp = $('#fgData');
    inp.min = hj; inp.value = hj;
    $('.fg-pend').hidden = $('.fg-acts').hidden = true; $('.fg-box').hidden = false;
    explicar();
    inp.focus({ preventScroll: true });
  }
  function fecharData() {
    $('.fg-box').hidden = true; $('.fg-pend').hidden = $('.fg-acts').hidden = false;
    $('.fg-link').focus({ preventScroll: true });
  }
  function explicar() {
    const v = $('#fgData').value, hj = hoje(), p = $('.fg-box p'), ok = $('.fg-row .ok');
    let t, pode = true, erro = false;
    const outra = iso(v) ? folgas().find(f => f.id !== atual.id && f.ini < v && f.fim >= atual.ini) : null;
    if (!iso(v)) { t = 'Escolha o dia em que você volta.'; pode = false; }
    else if (v < hj) { t = 'Essa data já passou. Escolha hoje ou uma data futura.'; pode = false; erro = true; }
    else if (outra) { t = `Você já tem ${nome(outra)} de ${periodo(outra)}. Escolha uma data até ${dm(outra.ini)}.`; pode = false; erro = true; }
    else if (dif(atual.ini, v) > MAX_DIAS) { t = `O descanso pode ter no máximo ${MAX_DIAS} dias. Confira a data.`; pode = false; erro = true; }
    else if (v === mais(atual.fim, 1)) { t = 'Essa já é a data marcada.'; pode = false; }
    else if (v === hj) t = atual.ini === hj ? 'O site abre agora e tudo volta para o lugar em que estava.' : 'O site abre agora e o que foi adiado se reorganiza a partir de hoje.';
    else t = `O site continua fechado até lá e o que foi adiado se reorganiza a partir de ${diaLongo(v)}.`;
    p.textContent = t; p.classList.toggle('erro', erro);
    ok.disabled = !pode; ok.textContent = v === hj ? 'Voltar hoje' : (iso(v) && v > hj ? 'Voltar em ' + dm(v) : 'Voltar');
  }
  function salvarData() {
    const ok = $('.fg-row .ok');
    if (ok.disabled) return;
    const abre = $('#fgData').value === hoje(), r = mudarRetorno(atual.id, $('#fgData').value);
    if (!r.ok) { const p = $('.fg-box p'); p.textContent = r.erro; p.classList.add('erro'); return; }
    if (abre && !em(hoje())) { ok.disabled = true; Promise.resolve(r.copia).then(recarregar, recarregar); return; }
    atual = em(hoje()) || atual; pintarData(); virar(false, true); fecharData();
  }
  function recarregar() { location.reload(); }
  function prenderPagina() {
    if (!document.body) return;
    document.body.inert = true;
    document.body.setAttribute('aria-hidden', 'true');
    const a = document.activeElement;
    if (a && a !== document.body && !tela.contains(a) && a.blur) a.blur();
  }
  function travar(f) {
    atual = f;
    if (tela) { pintarData(); return; }
    let visto = null;
    try { visto = localStorage.getItem(VISTO); localStorage.setItem(VISTO, hoje()); } catch (e) {}
    const st = document.createElement('style');
    st.id = 'fgLockCss'; st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
    tela = document.createElement('div');
    tela.id = 'fgLock';
    tela.setAttribute('role', 'dialog'); tela.setAttribute('aria-modal', 'true'); tela.setAttribute('aria-label', 'Site fechado para descanso'); tela.lang = 'pt-BR';
    tela.innerHTML = `
<div class="fg-pend">
  <svg viewBox="0 0 560 100" preserveAspectRatio="none" aria-hidden="true"><path d="M280 14 L96 100 M280 14 L464 100" stroke="#CDAFC3" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/></svg><span class="fg-prego"></span>
  <div class="fg-placa" aria-live="polite">
    <div class="fg-face fg-frente"><div class="fg-t">Fechado para descanso.</div><div class="fg-s">Retorno programado para o dia <b></b>.</div></div>
    <div class="fg-face fg-verso"><div class="fg-t">Produtividade ou crueldade mental?</div><div class="fg-s">(Ainda não sabemos.)</div></div>
  </div>
</div>
<div class="fg-acts"><button type="button" class="fg-btn">Quero estudar</button><button type="button" class="fg-link">Mudar a data de retorno</button></div>
<form class="fg-box" hidden novalidate><h2>Mudar a data de retorno</h2><label for="fgData">Volto no dia</label><input type="date" id="fgData"><p role="status"></p><div class="fg-row"><button type="button" class="nao">Cancelar</button><button type="submit" class="ok">Voltar hoje</button></div></form>`;
    pintarData();
    virar(visto === hoje(), true);
    $('.fg-btn').onclick = insistir;
    $('.fg-placa').onclick = () => virar(!tela.classList.contains('insiste'));
    $('.fg-link').onclick = abrirData;
    $('.nao').onclick = fecharData;
    $('#fgData').oninput = $('#fgData').onchange = explicar;
    $('.fg-box').onsubmit = e => { e.preventDefault(); salvarData(); };
    document.documentElement.appendChild(tela);
    document.documentElement.style.overflow = 'hidden';
    prenderPagina();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', prenderPagina);
  }
  // Com a página fechada, os atalhos de teclado do site também descansam.
  ['keydown', 'keyup', 'keypress'].forEach(ev => window.addEventListener(ev, e => {
    if (!tela) return;
    e.stopImmediatePropagation();
    if (ev === 'keydown' && e.key === 'Escape' && !$('.fg-box').hidden) fecharData();
  }, true));

  // A folga começou com a página aberta (virou o dia): quem está no meio de um
  // cronômetro ou com uma janela aberta termina antes de a plaquinha descer.
  function cronometro() {
    const t = jparse(lsGet('trackermed.app.timer.v1'), null);
    const app = t && t.startedAt && Date.now() - t.startedAt < 6 * 36e5 && /(^|\/)app\.html$/.test(location.pathname);
    return !!(app || (typeof window.tmTimerRodando === 'function' && window.tmTimerRodando()));
  }
  function ocupado(carregando) {
    if (cronometro()) return 6 * 36e5;
    if (carregando) return 0;
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.value) return 36e5;
    return document.querySelector('.modal-backdrop.open, .trv-backdrop.open, .tms-backdrop.open, [role="dialog"].open') ? 36e5 : 0;
  }
  function conferir(carregando) {
    const f = em(hoje());
    if (!f) { esperaDesde = 0; if (tela) recarregar(); return; }
    if (!tela) {
      const max = ocupado(carregando === true);
      if (max) { esperaDesde = esperaDesde || Date.now(); if (Date.now() - esperaDesde < max) return; }
    }
    travar(f);
  }
  conferir(true);
  setInterval(conferir, 20000);
  ['storage', 'tmsync', 'focus', 'pageshow'].forEach(ev => window.addEventListener(ev, () => conferir()));
  let saiu = false;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { saiu = !!tela; return; }
    conferir();
    if (tela && saiu && $('.fg-box').hidden) virar(true);     // voltou pro site: é insistir
    saiu = false;
  });
  // Depois que a página (e a sincronização) assentou.
  function varrerCalmo() { try { if (!tela) varrer({ calma: true }); } catch (e) { console.warn('[tmfolgas]', e); } }
  window.addEventListener('load', () => setTimeout(varrerCalmo, 6000));

  window.TrackerMedFolgas = {
    KEY, MAX_REV, MAX_DIAS,
    lista: folgas, em, dias, tipoDe, nome, icone, periodo, diaCurto, diaLongo, retornoDe, diaAberto,
    fator, fatorEntre, sequencia, diasDeFolga, recusar,
    simular, salvar, cancelar, mudarRetorno, varrer, noPeriodo, rotinaPorDia,
    fechado: () => !!tela
  };
})();
