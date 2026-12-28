/*
 * TrackerMed · quando começar cada assunto
 *
 * A aluna dá uma data de início a um conteúdo inteiro ou a cada subtema
 * (tópico), e ela já fica agendada no Planejamento. Janela aberta por
 * disciplinas.html e plannerstudy.html (TrackerMedInicios.abrir).
 *
 * O início agendado É uma sessão do plano (trackermed.plan.v1) com
 * `inicio: true` e conteudoId/topicoId. Não existe outra data guardada: quem
 * mostra a data lê a da sessão, então mover a sessão no Planejamento muda a
 * data aqui, e mudar aqui move a sessão. No dia escolhido:
 *   · se a matéria já tem uma sessão ainda sem conteúdo, o início entra nela
 *     (`inicioNela: 'auto' | 'manual'`, o que ela era antes: se a data sair, a
 *     sessão volta a ficar como estava);
 *   · senão, nasce uma sessão sem horário e sem meta ("início solto").
 *
 * As funções que recebem `plan` mexem só no objeto recebido; quem chama grava.
 */
(function () {
  'use strict';
  if (window.TrackerMedInicios) return;
  const PLAN = 'trackermed.plan.v1', DISC = 'trackermed.disciplinas.v1', ROTINA = 'trackermed.planner.rotina.v1';
  const MAX_ADIANTE = 730;                    // dias: data mais longe que isso é erro de digitação
  const A = () => window.TrackerMedAgenda, F = () => window.TrackerMedFolgas || null;
  const ler = (k, f) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? f : v; } catch (e) { return f; } };
  const p2 = n => String(n).padStart(2, '0');
  const data = k => { const a = String(k).split('-'); return new Date(+a[0], a[1] - 1, +a[2], 12); };
  const chave = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const mais = (k, n) => { const d = data(k); d.setDate(d.getDate() + n); return chave(d); };
  const dif = (a, b) => Math.round((data(b) - data(a)) / 864e5);
  const semana = k => mais(k, -((data(k).getDay() + 6) % 7));
  const min = t => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : -1; };
  const SEM = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const SEMC = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const dm = k => k.slice(8) + '/' + k.slice(5, 7);
  const dc = k => SEMC[data(k).getDay()] + ' ' + dm(k);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const hoje = () => (window.TrackerMedTime ? TrackerMedTime.todayKey() : chave(new Date()));
  const uid = () => 'b-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const lista = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1];

  const discs = () => { const l = ler(DISC, []); return (Array.isArray(l) ? l : []).filter(d => d && d.id && (!d.status || d.status === 'em-curso' || d.status === 'planejada')); };
  const conts = d => ((d && d.conteudos) || []).filter(c => c && c.id && c.nome);
  const tops = c => ((c && c.topicos) || []).filter(t => t && t.id && t.nome);
  const rot = (c, t) => t ? c.nome + ' — ' + t.nome : c.nome;
  const K = (d, c, t) => A().chaveAssunto(d, c, t);

  // ---- as sessões do plano ------------------------------------------------------
  const dataBloco = (wk, b) => b.data || mais(wk, b.dia === 0 ? 6 : b.dia - 1);
  const aberta = b => !!b && b.tipo === 'estudo' && !b.extra && !b.feito && !(Number(b.minutosFeitos) > 0) && !b.transferidoPara && !b.semEtapa;
  const emEtapas = b => !!(b.etapaDe || b.dividida);
  // Início que não tem lugar próprio no dia: sem horário e sem meta de tempo.
  const solto = b => aberta(b) && !!b.inicio && !b.inicioNela && !emEtapas(b) && A().naFaixa(b) && A().semMeta(b);
  // Sessão da matéria ainda sem conteúdo: é nela que um início entra.
  const vazia = b => aberta(b) && !b.conteudo && !b.conteudoId && !b.inicio && !b.materialId && !emEtapas(b);
  const cada = (plan, fn) => Object.keys(plan).forEach(wk => { if (Array.isArray(plan[wk])) plan[wk].slice().forEach(b => { if (b) fn(b, wk); }); });
  const porHora = (a, b) => (A().naFaixa(a) ? 1 : 0) - (A().naFaixa(b) ? 1 : 0) || String(a.ini).localeCompare(String(b.ini));

  // Onde está cada assunto: { chave: { feitoEm, bloco, data, preso, sobras } }.
  // `bloco` é a sessão que marca o início (a agendada aqui ou, na falta, a
  // primeira planejada à mão de hoje em diante); `preso`: dividida em etapas.
  function situacao(plan) {
    plan = plan || A().lerPlano();
    const porId = {}, st = {}, h = hoje(), com = A().comecados(plan);
    const e = k => (st[k] = st[k] || { feitoEm: '', data: '', bloco: null, preso: false, sobras: [] });
    discs().forEach(d => { porId[d.id] = conts(d); });
    Object.keys(com).forEach(k => { e(k).feitoEm = com[k]; });
    const usa = (x, b, q) => { x.bloco = b; x.data = q; x.preso = emEtapas(b); };
    cada(plan, (b, wk) => {
      if (!aberta(b) || !porId[b.discId]) return;
      const a = A().assunto(b, porId[b.discId]), q = dataBloco(wk, b);
      if (!a || (!b.inicio && q < h)) return;
      const x = e(K(b.discId, a.conteudoId, a.topicoId)), y = x.bloco;
      if (!y) usa(x, b, q);
      else if (!!b.inicio !== !!y.inicio) { if (b.inicio) usa(x, b, q); }
      else if (q < x.data) { if (y.inicio) x.sobras.push(y); usa(x, b, q); }
      else if (b.inicio) x.sobras.push(b);       // a mesma data dada em dois aparelhos
    });
    return st;
  }

  function trocar(plan, b, novo) {
    Object.keys(plan).forEach(wk => {
      const i = Array.isArray(plan[wk]) ? plan[wk].findIndex(x => x && x.id === b.id) : -1;
      if (i >= 0) plan[wk].splice(i, 1, ...(novo ? [novo] : []));
    });
  }
  // A sessão sem o assunto: fica o tempo que já era dela.
  function esvaziar(b) {
    const y = Object.assign({}, b, { conteudo: '' });
    if (b.inicioNela) y.auto = b.inicioNela === 'auto';
    ['conteudoId', 'topicoId', 'inicio', 'inicioNela', 'transferidoDe', 'transferidoDeData'].forEach(c => { if (c in y && (b.inicioNela || !/^transf/.test(c))) delete y[c]; });
    return y;
  }
  function tirar(plan, b) { trocar(plan, b, solto(b) ? null : esvaziar(b)); }
  // Põe um bloco inteiro num dia (e na semana certa).
  function levar(plan, b, k) {
    const wk = semana(k);
    b.dia = data(k).getDay();
    if (b.data) b.data = k;
    (plan[wk] = Array.isArray(plan[wk]) ? plan[wk] : []).push(b);
    // Veio transferida de outro dia: lá, o aviso "transferida pra…" acompanha.
    if (b.transferidoDe) { const o = A().achar(plan, b.transferidoDe); if (o) plan[o.wk][o.i] = Object.assign({}, o.b, { transferidoPara: wk + '#' + b.dia }); }
    return b;
  }
  function vagaNoDia(plan, discId, k) {
    const dia = data(k).getDay();
    return (plan[semana(k)] || []).filter(b => vazia(b) && b.discId === discId && b.dia === dia).sort(porHora)[0] || null;
  }
  // Horário livre no dia: sem outra sessão, aula nem rotina em cima.
  function livre(plan, k, ini, fim) {
    const dia = data(k).getDay(), a = min(ini), z = min(fim), bate = (i, f) => i >= 0 && a < f && z > i;
    const wd = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'][dia], f = F();
    if ((plan[semana(k)] || []).some(b => b && b.dia === dia && !b.semEtapa && !A().naFaixa(b) && bate(min(b.ini), min(b.fim)))) return false;
    if (discs().some(d => (d.aulas || []).some(x => x && x.dia === wd && bate(min(x.inicio), min(x.fim))))) return false;
    return !(f && f.rotinaPorDia && f.rotinaPorDia(ler(ROTINA, null))[wd].some(x => bate(x[0], x[1])));
  }

  // muda = [{ d, c, t, data }] ('' = tira a data). Muda `plan` e devolve
  // [[bloco que sumiu, bloco em que o início entrou]], pras tarefas ligadas a ele.
  function aplicar(plan, muda) {
    const h = hoje(), st = situacao(plan), por = [], religar = [];
    muda.forEach(m => {
      const x = st[K(m.d.id, m.c.id, m.t && m.t.id)] || { sobras: [] }, b = x.bloco;
      x.sobras.forEach(s => tirar(plan, s));
      if (x.preso || (b && m.data === x.data)) return;
      if (!m.data) { if (b) tirar(plan, b); return; }
      const p = { m, k: m.data, era: x.data };
      if (b && x.data < h) p.de = b;             // o dia passou: a sessão de lá fica, como transferida
      else if (b && b.inicioNela) tirar(plan, b);
      else if (b) { p.move = b; trocar(plan, b, null); }
      por.push(p);
    });
    por.sort((a, b) => a.k.localeCompare(b.k)).forEach(({ m, k, era, de, move }) => {
      const dados = { conteudo: rot(m.c, m.t), conteudoId: m.c.id, topicoId: m.t ? m.t.id : null, inicio: true, auto: false };
      const v = vagaNoDia(plan, m.d.id, k);
      if (move && !solto(move) && v) levar(plan, esvaziar(move), era);   // o assunto troca de sessão; o tempo de lá continua reservado
      else if (move && !solto(move)) {            // sessão dela, com horário ou meta: anda inteira
        const b = Object.assign({}, move, dados);
        ['adiadoDe', 'inicioNela'].concat(b.dividida ? [] : ['previsto']).forEach(c => { delete b[c]; });
        if (!A().naFaixa(b) && !livre(plan, k, b.ini, b.fim)) A().tirarHorario(b, A().planejado(b));
        levar(plan, b, k);
        return;
      }
      if (de) Object.assign(dados, { transferidoDe: de.id, transferidoDeData: era }, de.materialId ? { materialId: de.materialId } : {});
      if (v) {
        Object.assign(v, dados, { inicioNela: v.auto ? 'auto' : 'manual' });
        if (move) religar.push([move.id, v.id]);
      } else {
        const b = Object.assign({ id: uid(), tipo: 'estudo', discId: m.d.id, feito: false, manual: true }, move, dados);
        delete b.adiadoDe;
        levar(plan, A().tirarHorario(b, de ? A().planejado(de) : 0), k);
      }
      if (de) { const o = A().achar(plan, de.id); if (o) plan[o.wk][o.i] = Object.assign({}, o.b, { transferidoPara: semana(k) + '#' + data(k).getDay(), transferidoEm: new Date().toISOString() }); }
    });
    return religar;
  }
  // Lança erro se o navegador não deixar gravar (nada muda).
  function gravarPlano(plan) {
    localStorage.setItem(PLAN, JSON.stringify(plan));
    try { window.dispatchEvent(new CustomEvent('tmagenda')); } catch (e) {}
  }
  function gravar(muda) {
    const plan = A().lerPlano(), religar = aplicar(plan, muda);
    gravarPlano(plan);
    religar.forEach(([de, para]) => A().tarefasParaRaiz([de], para));
  }

  // ---- pro Planejamento -----------------------------------------------------------
  // Os inícios de uma semana saem das sessões (que vão ser limpas ou refeitas) e
  // ficam soltos no dia deles. `quais`: só os blocos em que ela devolve true.
  function soltar(blocos, quais) {
    return blocos.map(b => {
      if (!aberta(b) || !b.inicio || emEtapas(b) || solto(b) || (quais && !quais(b))) return b;
      const y = Object.assign({}, b);
      delete y.inicioNela;
      return A().tirarHorario(y, 0);
    });
  }
  // O contrário: início solto entra na sessão que a sugestão criou no mesmo dia.
  function encaixar(blocos) {
    const usadas = {}, por = {};
    blocos.filter(solto).forEach(b => {
      const s = blocos.filter(x => vazia(x) && x.auto && x.discId === b.discId && x.dia === b.dia && !A().naFaixa(x) && !usadas[x.id]).sort(porHora)[0];
      if (!s) return;
      usadas[s.id] = 1;
      por[b.id] = A().porHorario(Object.assign({}, b, { inicioNela: 'auto' }), s.ini, s.fim);
    });
    return blocos.filter(b => !usadas[b.id]).map(b => por[b.id] || b);
  }
  // Matéria em que todo conteúdo tem início agendado, nenhum começou e o primeiro
  // ainda vai chegar: a data dele (a sugestão só a inclui a partir daí). Senão ''.
  function primeiroDia(d, st) {
    const cs = conts(d), h = hoje();
    let pri = '';
    st = st || situacao();
    const todos = cs.length > 0 && cs.every(c => {
      const xs = [null].concat(tops(c)).map(t => st[K(d.id, c.id, t && t.id)]).filter(Boolean);
      const q = xs.filter(x => x.bloco && x.bloco.inicio).map(x => x.data).sort()[0];
      if (xs.some(x => x.feitoEm) || !q) return false;
      if (!pri || q < pri) pri = q;
      return true;
    });
    return todos && pri > h ? pri : '';
  }
  // A edição de uma sessão mudou o assunto dela: deixa de ser o início agendado.
  function aoEditar(antes, novo) {
    if (!antes || !antes.inicio) return novo;
    if (antes.discId !== novo.discId || (antes.conteudoId || null) !== (novo.conteudoId || null) || (antes.topicoId || null) !== (novo.topicoId || null)) { delete novo.inicio; delete novo.inicioNela; }
    else if (novo.inicioNela && A().naFaixa(novo)) delete novo.inicioNela;
    return novo;
  }

  // ---- pra Disciplinas --------------------------------------------------------------
  // Cadastro mudou (`nova` null = disciplina apagada): o nome do assunto acompanha
  // nos inícios por estudar; o que saiu do cadastro sai do Planejamento.
  // Devolve quantos inícios saíram.
  function acompanhar(antiga, nova) {
    if (!antiga || !antiga.id) return 0;
    const plan = A().lerPlano(), cs = conts(nova);
    let sairam = 0, mudou = false;
    cada(plan, b => {
      if (!aberta(b) || !b.inicio || b.discId !== antiga.id) return;
      const c = cs.find(x => x.id === b.conteudoId), t = c && b.topicoId ? tops(c).find(x => x.id === b.topicoId) : null;
      if (!c || (b.topicoId && !t)) {
        if (nova) tirar(plan, b); else trocar(plan, b, null);
        sairam++;
      } else if (b.conteudo !== rot(c, t)) { trocar(plan, b, Object.assign({}, b, { conteudo: rot(c, t) })); mudou = true; }
    });
    if (sairam || mudou) gravarPlano(plan);
    return sairam;
  }
  // Resumo de um conteúdo pro cartão: { txt, atrasado } ou null.
  function resumo(d, c, st) {
    const g = st[K(d.id, c.id)];
    if (g && g.feitoEm) return { txt: 'desde ' + dm(g.feitoEm) };
    const q = [null].concat(tops(c)).map(t => (st[K(d.id, c.id, t && t.id)] || {}).data).filter(Boolean).sort()[0];
    return !q ? null : q < hoje() ? { txt: 'atrasado ' + dm(q), atrasado: true } : { txt: 'começa ' + dm(q) };
  }

  // ---- a janela -----------------------------------------------------------------------
  // W: { disc (aba), st (situação ao abrir), v (datas na tela), orig, ab (conteúdos
  //      abertos), pul (oferta de "mover junto"), foco, avisar }
  let W = null, aoFechar = null, voltarFoco = null;
  const el = () => document.getElementById('inModal');
  function todos(fn) { discs().forEach(d => conts(d).forEach(c => [null].concat(tops(c)).forEach(t => fn(d, c, t, K(d.id, c.id, t && t.id))))); }

  function abrir(discId, o) {
    css();
    const ds = discs();
    aoFechar = (o && o.aoFechar) || null;
    voltarFoco = document.activeElement;
    const st = situacao(), v = {}, ab = {};
    todos((d, c, t, k) => { const x = st[k]; v[k] = x && x.data && !x.feitoEm ? x.data : ''; if (t && v[k]) ab[c.id] = true; });
    // Sem matéria pedida: a primeira que tem conteúdo pra receber data.
    const ini = ds.find(d => d.id === discId) || ds.find(d => conts(d).length) || ds[0];
    W = { disc: ini ? ini.id : null, st, v, orig: Object.assign({}, v), ab, pul: null, foco: null, avisar: false };
    let m = el();
    if (!m) {
      m = document.createElement('div');
      m.id = 'inModal'; m.className = 'modal-backdrop';
      m.addEventListener('click', aoClicar);
      m.addEventListener('focusin', ev => { const i = ev.target.closest('.in-dt'); if (i && W) W.foco = { k: i.dataset.k, v: W.v[i.dataset.k] }; });
      // O campo de data avisa a cada dígito: ano incompleto (0002, 0202) não é data.
      m.addEventListener('change', ev => { const i = ev.target.closest('.in-dt'); if (i && W && !(i.value && i.value < '2000')) mudou(i.dataset.k, i.value); });
      m.addEventListener('focusout', ev => { const i = ev.target.closest('.in-dt'); if (i && W && i.value !== W.v[i.dataset.k]) i.value = W.v[i.dataset.k]; });
      document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && W) { ev.stopPropagation(); desistir(); } }, true);
      document.body.appendChild(m);
    }
    m.innerHTML = '<div class="modal-box in-box" role="dialog" aria-modal="true" aria-labelledby="inTit"></div>';
    desenhar();
    m.classList.add('open');
    const f = m.querySelector('.in-aba.on') || m.querySelector('.mbtn-close');
    if (f) f.focus({ preventScroll: true });
  }
  function fechar() {
    const m = el();
    if (m) m.classList.remove('open');
    W = null;
    if (aoFechar) aoFechar();
    if (voltarFoco && voltarFoco.isConnected) voltarFoco.focus({ preventScroll: true });
  }
  const mudancas = () => Object.keys(W.v).filter(k => W.v[k] !== W.orig[k]);
  // Saiu sem ser pelo "Cancelar": não perde as datas digitadas sem perguntar.
  function desistir() { const n = mudancas().length; if (!n || confirm(n === 1 ? 'Sair sem salvar a data que você mudou?' : `Sair sem salvar as ${n} datas que você mudou?`)) fechar(); }

  function aoClicar(ev) {
    if (!W) return;
    if (ev.target === el()) { desistir(); return; }
    const b = ev.target.closest('[data-in]');
    if (!b) return;
    const a = b.dataset.in;
    if (a === 'sair') desistir();
    else if (a === 'fechar') fechar();
    else if (a === 'disc') { W.disc = b.dataset.id; W.pul = null; desenhar(); el().querySelector('.in-aba.on').focus({ preventScroll: true }); }
    else if (a === 'abre') { W.ab[b.dataset.c] = !W.ab[b.dataset.c]; desenhar(); const n = el().querySelector(`.in-abre[data-c="${b.dataset.c}"]`); if (n) n.focus({ preventScroll: true }); }
    else if (a === 'limpa' || a === 'hoje') {
      W.foco = null;
      mudou(b.dataset.k, a === 'hoje' ? hoje() : '');
      const i = campo(b.dataset.k); if (i) i.focus({ preventScroll: true });
    }
    else if (a === 'junto') moverJunto();
    else if (a === 'salvar') salvar();
  }
  const campo = k => [...el().querySelectorAll('.in-dt')].find(i => i.dataset.k === k);

  function mudou(k, v) {
    // Digitando dia, mês e ano a data passa por outras: a de antes é a que o
    // campo tinha quando ela entrou nele.
    const antes = W.foco && W.foco.k === k ? W.foco.v : W.v[k];
    W.v[k] = v || '';
    W.pul = null;
    // Adiou um assunto: oferece levar junto os próximos da mesma matéria.
    if (antes && v && v > antes && !erroDe(k)) {
      const itens = [];
      todos((d, c, t, x) => { if (d.id === discDe(k) && x !== k && W.v[x] && W.v[x] >= antes && !(W.st[x] || {}).preso) itens.push({ k: x, q: W.v[x], n: (t || c).nome }); });
      itens.sort((a, b) => a.q.localeCompare(b.q));
      if (itens.length) W.pul = { k, n: dif(antes, v), antes, itens };
    }
    atualizar();
  }
  const discDe = k => k.split('|')[0];
  // Todos andam o mesmo tanto; quem cairia num dia de folga vai pra depois dela,
  // sem passar na frente do anterior.
  function moverJunto() {
    const { k, n, antes, itens } = W.pul, f = F();
    let ult = { de: antes, para: W.v[k] };
    itens.forEach(i => {
      let q = mais(i.q, n);
      const piso = i.q > ult.de ? mais(ult.para, 1) : ult.para;
      if (q < piso) q = piso;
      if (f) q = f.diaAberto(q);
      W.v[i.k] = q;
      ult = { de: i.q, para: q };
    });
    W.pul = null; W.foco = null;
    atualizar();
    const i = campo(k); if (i) i.focus({ preventScroll: true });
  }

  // O que impede salvar uma data nova ('' = nada).
  function erroDe(k) {
    const q = W.v[k], h = hoje(), f = F();
    if (!q || q === W.orig[k]) return '';
    if (q < h) return 'Essa data já passou. Escolha hoje ou outra mais pra frente.';
    if (q > mais(h, MAX_ADIANTE)) return 'Essa data está longe demais. Confira o ano.';
    const g = f && f.em(q);
    return g ? `${dc(q)} é dia de ${f.nome(g)}. Escolha a partir de ${dc(f.retornoDe(g))}.` : '';
  }
  // O conteúdo começa na data mais cedo entre a dele e a dos subtemas.
  function primeira(d, c) {
    return tops(c).map(t => ({ t, k: K(d.id, c.id, t.id) })).filter(x => W.v[x.k] && !erroDe(x.k)).map(x => ({ t: x.t, q: W.v[x.k] })).sort((a, b) => a.q.localeCompare(b.q))[0] || null;
  }
  // O que muda no plano com as datas da tela.
  function pendentes() {
    const muda = [];
    todos((d, c, t, k) => {
      let q = W.v[k];
      const x = W.st[k] || {};
      if (q === undefined || x.preso || x.feitoEm || erroDe(k)) return;
      // Subtema que começa antes ou no mesmo dia vale pelo conteúdo. Sessão que
      // ela planejou à mão, fora daqui, não é mexida por isso.
      if (!t && q && !(q === W.orig[k] && x.bloco && !x.bloco.inicio)) { const p = primeira(d, c); if (p && p.q <= q) q = ''; }
      if (q !== W.orig[k]) muda.push({ d, c, t, data: q });
    });
    return muda;
  }
  // Onde cada início vai cair: o mesmo cálculo de salvar, sem gravar.
  function prever() {
    const plan = A().lerPlano();
    try { aplicar(plan, pendentes()); } catch (e) { console.warn('[inicios]', e); }
    return situacao(plan);
  }
  function onde(k, prev) {
    const b = (prev[k] || {}).bloco;
    if (!b) return '';
    if (A().naFaixa(b)) return b.inicioNela ? 'na sessão do dia, sem horário' : 'sem horário';
    return (b.inicioNela && W.v[k] !== W.orig[k] ? 'na sessão das ' : 'às ') + b.ini;
  }

  // Tudo o que muda numa linha quando uma data muda: { cls, nota, q }.
  function linha(d, c, t, prev) {
    const k = K(d.id, c.id, t && t.id), x = W.st[k] || {}, q = W.v[k], pri = !t ? primeira(d, c) : null, erro = erroDe(k);
    if (erro) return { cls: 'erro', nota: esc(erro), q };
    if (x.preso) return { cls: '', nota: `${dc(x.data)} · dividida em etapas: mude no Planejamento`, q };
    if (q && q < hoje()) return { cls: 'atras', nota: `era pra começar ${dc(q)} <button type="button" data-in="hoje" data-k="${esc(k)}">começar hoje</button>`, q };
    if (q && pri && pri.q <= q) return { cls: '', nota: `vale ${dc(pri.q)}, com ${esc(pri.t.nome)}`, q };
    if (q) return { cls: '', nota: `${SEM[data(q).getDay()]} · ${onde(k, prev)}`, q };
    if (pri) return { cls: '', nota: `começa ${dc(pri.q)}, com ${esc(pri.t.nome)}`, q };
    return { cls: '', nota: '', q };
  }
  function linhaHTML(d, c, t, prev) {
    const k = K(d.id, c.id, t && t.id), x = W.st[k] || {}, nome = (t || c).nome;
    const n = `<span class="in-n">${t ? '<i aria-hidden="true">↳</i>' : ''}${esc(nome)}</span>`;
    if (x.feitoEm) return `<div class="in-l ${t ? 't' : 'c'}">${n}<span class="in-ok">✓ começou ${dm(x.feitoEm)}</span></div>`;
    const l = linha(d, c, t, prev);
    return `<div class="in-l ${t ? 't' : 'c'} ${l.cls}" data-l="${esc(k)}">${n}<span class="in-nota" id="in-n-${esc(k)}">${l.nota}</span>`
      + `<span class="in-cx${l.q ? ' tem' : ''}"><input type="date" class="in-dt" data-k="${esc(k)}" value="${esc(l.q)}" min="${hoje()}" ${x.preso ? 'disabled' : ''} aria-label="Início de ${esc(nome)}" aria-describedby="in-n-${esc(k)}">`
      + `${x.preso ? '' : `<button type="button" class="in-x" data-in="limpa" data-k="${esc(k)}" title="Tirar a data" aria-label="Tirar a data de ${esc(nome)}">×</button>`}</span></div>`;
  }
  const abreTxt = (d, c) => {
    const ts = tops(c), n = ts.filter(t => W.v[K(d.id, c.id, t.id)]).length;
    return W.ab[c.id] ? 'esconder subtemas ▴' : `${ts.length} subtema${ts.length > 1 ? 's' : ''}${n ? ` · ${n} com data` : ''} ▾`;
  };
  function pulHTML(d, c) {
    const p = W.pul;
    if (!p || !p.k.startsWith(d.id + '|' + c.id + '|')) return '';
    let nome = '';
    todos((_, y, t, k) => { if (k === p.k) nome = (t || y).nome; });
    return `<div class="in-pul"><span><b>${esc(nome)}</b> andou ${p.n} dia${p.n > 1 ? 's' : ''}. Mover também ${esc(lista(p.itens.map(i => i.n)))}, pra manter a sequência?</span><button type="button" data-in="junto">Mover junto</button></div>`;
  }
  // Tudo o que tem data, de todas as matérias, em ordem.
  function seqHTML() {
    const seq = [], h = hoje();
    todos((d, c, t, k) => {
      const q = W.v[k], x = W.st[k] || {};
      if (!q || x.feitoEm || erroDe(k)) return;
      if (!t) { const p = primeira(d, c); if (p && p.q <= q) return; }
      seq.push({ q, d, c, t, novo: q !== W.orig[k] });
    });
    if (!seq.length) return '<p>Os assuntos com data aparecem aqui, em ordem.</p>';
    return '<ol>' + seq.sort((a, b) => a.q.localeCompare(b.q)).map(s => `<li class="${s.q < h ? 'atras' : ''} ${s.novo ? 'novo' : ''}"><span class="in-dia"><b>${dm(s.q)}</b>${SEMC[data(s.q).getDay()]}</span><span class="in-q" style="border-color:${esc(s.d.cor || '#C2255C')}"><b>${esc((s.t || s.c).nome)}</b>${esc(s.t ? s.d.nome + ' › ' + s.c.nome : s.d.nome + ' · conteúdo inteiro')}</span></li>`).join('') + '</ol>';
  }
  function rodTxt() {
    if (W.avisar && Object.keys(W.v).some(erroDe)) return '<b class="in-err">Corrija a data em vermelho pra salvar.</b>';
    const n = mudancas().length;
    return n ? `${n} ${n > 1 ? 'mudanças' : 'mudança'} por salvar` : '';
  }
  function desenhar() {
    const cx = el().querySelector('.in-box'), rola = cx.scrollTop;
    const ds = discs(), d = ds.find(x => x.id === W.disc), prev = prever();
    const abas = ds.map(x => `<button type="button" class="in-aba ${d && x.id === d.id ? 'on' : ''}" aria-pressed="${!!d && x.id === d.id}" data-in="disc" data-id="${esc(x.id)}"><i style="background:${esc(x.cor || '#C2255C')}"></i>${esc(x.nome || 'Sem nome')}</button>`).join('');
    const arv = d ? conts(d).map(c => {
      const ts = tops(c);
      return `<div class="in-c" data-c="${esc(c.id)}">${linhaHTML(d, c, null, prev)}${W.ab[c.id] ? ts.map(t => linhaHTML(d, c, t, prev)).join('') : ''}<div class="in-pulx">${pulHTML(d, c)}</div>`
        + `${ts.length ? `<button type="button" class="in-abre" data-in="abre" data-c="${esc(c.id)}" aria-expanded="${!!W.ab[c.id]}">${abreTxt(d, c)}</button>` : ''}</div>`;
    }).join('') || `<div class="in-vz">${esc(d.nome || 'Esta matéria')} ainda não tem conteúdos cadastrados. <a href="disciplinas.html?edit=${encodeURIComponent(d.id)}">Cadastrar conteúdos</a></div>`
      : '<div class="in-vz">Nenhuma matéria em andamento. <a href="disciplinas.html">Ir pra Disciplinas</a></div>';
    cx.innerHTML = `<button class="mbtn-close" data-in="sair" aria-label="Fechar">×</button>
      <h2 id="inTit">Quando começar <i>cada assunto</i></h2>
      <div class="modal-sub">Dê uma data ao conteúdo inteiro ou a cada subtema. No dia, ele já aparece no Planejamento e nos Afazeres.</div>
      <div class="in-abas">${abas}</div>
      <div class="in-g"><div class="in-arv">${arv}</div>
      <aside class="in-seq" aria-label="Sua sequência"><h4>Sua sequência</h4><div class="in-sq">${seqHTML()}</div></aside></div>
      <div class="mactions"><span class="in-rod" role="status">${rodTxt()}</span><div class="in-bts"><button type="button" class="mbtn-cancel" data-in="fechar">Cancelar</button><button type="button" class="mbtn-save" data-in="salvar">Salvar datas</button></div></div>`;
    cx.scrollTop = rola;
  }
  // Mudou uma data: atualiza em volta, sem recriar os campos (o que ela está
  // digitando não pode perder o foco no meio da data).
  function atualizar() {
    const m = el(), d = discs().find(x => x.id === W.disc), prev = prever();
    if (!d) return;
    conts(d).forEach(c => {
      [null].concat(tops(c)).forEach(t => {
        const k = K(d.id, c.id, t && t.id), n = [...m.querySelectorAll('.in-l')].find(x => x.dataset.l === k);
        if (!n) return;
        const l = linha(d, c, t, prev), i = n.querySelector('.in-dt'), nota = n.querySelector('.in-nota');
        n.className = `in-l ${t ? 't' : 'c'} ${l.cls}`;
        if (nota.innerHTML !== l.nota) nota.innerHTML = l.nota;
        n.querySelector('.in-cx').classList.toggle('tem', !!l.q);
        i.toggleAttribute('aria-invalid', l.cls === 'erro');
        if (i.value !== l.q) i.value = l.q;
      });
      const cx = [...m.querySelectorAll('.in-c')].find(x => x.dataset.c === c.id);
      if (!cx) return;
      cx.querySelector('.in-pulx').innerHTML = pulHTML(d, c);
      const ab = cx.querySelector('.in-abre'); if (ab) ab.textContent = abreTxt(d, c);
    });
    m.querySelector('.in-sq').innerHTML = seqHTML();
    m.querySelector('.in-rod').innerHTML = rodTxt();
  }
  function salvar() {
    const errado = Object.keys(W.v).find(erroDe);
    if (errado) {
      W.avisar = true;
      const [d, c, t] = errado.split('|');
      if (d !== W.disc || (t && !W.ab[c])) { W.disc = d; if (t) W.ab[c] = true; desenhar(); }
      el().querySelector('.in-rod').innerHTML = rodTxt();
      const i = campo(errado); if (i) i.focus();
      return;
    }
    const muda = pendentes(), dadas = mudancas().filter(k => W.v[k]).length, tiradas = mudancas().length - dadas;
    if (muda.length) {
      try { gravar(muda); }
      catch (e) { el().querySelector('.in-rod').innerHTML = '<b class="in-err">Não deu pra salvar: o armazenamento do navegador está cheio ou bloqueado. Nada mudou.</b>'; return; }
    }
    fechar();
    const n = (q, um, varios) => `${q} ${q === 1 ? um : varios}`;
    if ((dadas || tiradas) && window.TrackerMedUI && TrackerMedUI.toast) {
      TrackerMedUI.toast([dadas ? n(dadas, 'início agendado', 'inícios agendados') + ' no Planejamento' : '', tiradas ? n(tiradas, 'data tirada', 'datas tiradas') : ''].filter(Boolean).join(' · ') + '.', { tipo: 'ok' });
    }
  }

  function css() {
    if (document.getElementById('inCss')) return;
    const s = document.createElement('style');
    s.id = 'inCss';
    s.textContent = `
.modal-box.in-box{width:900px;max-height:100%;overflow-y:auto;overscroll-behavior:contain;padding:32px;--in-at:#C62839;--in-lk:var(--cobalt)}
[data-theme="dark"] .modal-box.in-box{--in-at:#FF8A8A;--in-lk:#F48FB1}
.in-abas{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px}
.in-aba{display:inline-flex;align-items:center;gap:7px;border:1px solid var(--line);background:transparent;color:var(--ink2);border-radius:999px;padding:7px 13px;font-family:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
.in-aba i{width:8px;height:8px;border-radius:50%;flex:none}
.in-aba.on{background:#2B0F26;border-color:#2B0F26;color:#FAF0EE}
[data-theme="dark"] .in-aba.on{background:#FAF0EE;border-color:#FAF0EE;color:#2B0F26}
.in-g{display:grid;grid-template-columns:minmax(0,1fr) 262px;gap:22px;align-items:start}
.in-c{border:1px solid var(--line);border-radius:10px;padding:6px 14px 8px;margin-bottom:10px}
.in-l{display:flex;align-items:center;gap:12px;padding:6px 0;min-height:44px}
.in-l.t{padding-left:6px}
.in-n{font-size:13.5px;color:var(--text);min-width:0;overflow-wrap:anywhere}
.in-l.c .in-n{font-weight:700;font-size:14.5px}
.in-n i{color:var(--muted);font-style:normal;margin-right:8px}
.in-nota{flex:1;text-align:right;font-size:12px;color:var(--muted);line-height:1.35}
.in-nota button{border:0;background:none;color:var(--in-lk);font-family:inherit;font-size:12px;font-weight:700;text-decoration:underline;text-underline-offset:2px;cursor:pointer;padding:4px}
.in-ok{margin-left:auto;font-size:12px;font-weight:600;color:var(--mint-ink,#0E7A55)}
[data-theme="dark"] .in-ok{color:#7BD389}
.in-cx{position:relative;flex:none}
.in-dt{width:142px;box-sizing:border-box;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface-soft);color:var(--muted);font-family:inherit;font-size:13px;font-weight:500}
.in-cx.tem .in-dt{color:var(--text);border-color:var(--cobalt);font-weight:600}
.in-dt:focus{outline:none;border-color:var(--cobalt);box-shadow:var(--ring)}
.in-dt:disabled{opacity:.6}
.in-x{display:none;position:absolute;right:3px;top:3px;bottom:3px;width:26px;border:0;background:var(--surface-soft);color:var(--muted);font-family:inherit;font-size:16px;cursor:pointer;border-radius:6px}
.in-cx.tem .in-x{display:block}
.in-x:hover{color:var(--text)}
.in-l.atras .in-nota,.in-l.erro .in-nota,.in-err{color:var(--in-at);font-weight:600}
.in-l.atras .in-dt,.in-l.erro .in-dt{border-color:var(--in-at)}
.in-abre{border:0;background:none;color:var(--in-lk);font-family:inherit;font-size:12px;font-weight:600;cursor:pointer;padding:4px 0}
.in-aba:focus-visible,.in-abre:focus-visible,.in-x:focus-visible,.in-nota button:focus-visible,.in-pul button:focus-visible{outline:2px solid var(--cobalt);outline-offset:2px}
.in-pul{display:flex;align-items:center;gap:12px;background:var(--surface-soft);border-radius:8px;padding:10px 12px;margin:6px 0;font-size:12.5px;color:var(--ink2);line-height:1.45}
.in-pul span{flex:1}
.in-pul button{border:0;border-radius:8px;background:var(--cobalt);color:#fff;font-family:inherit;font-size:12px;font-weight:600;padding:9px 13px;cursor:pointer;white-space:nowrap}
.in-seq{background:var(--surface-soft);border-radius:10px;padding:14px 16px;position:sticky;top:0}
.in-seq h4{font-family:'Fraunces',serif;font-size:17px;font-weight:500;margin-bottom:8px;color:var(--text)}
.in-seq p{font-size:12px;color:var(--muted);line-height:1.5}
.in-seq ol{list-style:none;margin:0;padding:0}
.in-seq li{display:flex;gap:11px;padding:7px 0;align-items:flex-start}
.in-dia{width:40px;flex:none;font-size:11px;color:var(--muted);line-height:1.3}
.in-dia b{display:block;font-size:13px;color:var(--text);font-variant-numeric:tabular-nums}
.in-q{border-left:3px solid;padding-left:9px;font-size:11px;color:var(--muted);line-height:1.35;min-width:0;overflow-wrap:anywhere}
.in-q b{display:block;font-size:13px;color:var(--text);font-weight:600}
.in-seq li.novo .in-dia b{color:var(--in-lk)}
.in-seq li.atras .in-dia,.in-seq li.atras .in-dia b{color:var(--in-at)}
.modal-box.in-box .mactions{display:flex;justify-content:space-between;align-items:center;gap:10px 16px;position:sticky;bottom:-32px;margin:14px -32px -32px;padding:14px 32px 20px;background:var(--card,#fff);z-index:1}
[data-theme="dark"] .modal-box.in-box .mactions{background:var(--surface)}
.in-bts{display:flex;gap:10px;margin-left:auto}
.in-box .mbtn-cancel{border-radius:8px;color:var(--text)}
.in-rod{font-size:12px;color:var(--muted)}
.in-vz{font-size:13px;color:var(--muted);padding:18px 0;line-height:1.5}
.in-vz a{color:var(--in-lk);font-weight:600}
.in-tag{display:inline-block;font-size:8.5px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;line-height:1;padding:3px 5px;border-radius:999px;margin-bottom:3px}
.sh-chip .in-tag{background:var(--sh-cor);color:#fff}
.bloco .in-tag{background:rgba(255,255,255,.92);color:#2B0F26}
@media (max-width:760px){
.in-g{grid-template-columns:minmax(0,1fr)}
.modal-box.in-box{padding:24px 16px}
.modal-box.in-box .mactions{bottom:-24px;margin:14px -16px -24px;padding:12px 16px 16px;flex-wrap:wrap}
.in-rod:empty{display:none}
.in-l{flex-wrap:wrap;gap:4px 10px}
.in-n{flex:1}
.in-nota{order:3;flex:1 0 100%;text-align:left;padding-left:20px;margin-top:-2px}
.in-l.c .in-nota{padding-left:0}
.in-nota:empty{display:none}
.in-c{padding:6px 12px 8px}
.in-pul{flex-wrap:wrap}
.in-dt{font-size:16px;width:152px}
.in-seq{position:static}
}
@media (max-width:359px){
.in-l.c .in-n{flex:1 0 100%}
.in-l.c .in-n + .in-nota{padding-left:0}
}
`;
    document.head.appendChild(s);
  }

  window.TrackerMedInicios = { abrir, fechar, situacao, aplicar, gravar, soltar, encaixar, solto, primeiroDia, aoEditar, acompanhar, resumo, css };
})();
