/* TrackerMed · sincronização na nuvem (Firebase Auth + Firestore) · versão 2
 *
 * Carregado em TODAS as páginas (site e app). Depois que o aluno entra na conta
 * (o login fica na tela Conta do app — app.html#/sync), este script mantém os
 * dados de estudo deste aparelho e da nuvem iguais, em todos os aparelhos.
 * Nenhuma página precisou mudar: elas continuam lendo e gravando o
 * localStorage como sempre.
 *
 * Como funciona (versão 2, "registro a registro"):
 * - Cada sessão, revisão, simulado, tarefa, disciplina, plano… é um REGISTRO
 *   (pelo id). Chaves que não são listas de registros (nome, rotina, período,
 *   plano em foco…) valem como um registro só.
 * - Cada registro tem a hora da última edição (t) e o aparelho que editou (d).
 *   Quando dois aparelhos mexem no MESMO registro, vale a edição mais recente
 *   daquele registro; registros diferentes nunca brigam: entram os dois.
 *   Apagar deixa uma marca de apagado (x) com a hora, pra que o registro não
 *   volte e pra que "apagar num aparelho e editar no outro" também siga a
 *   regra da edição mais recente.
 * - Na nuvem os registros ficam em GAVETAS (documentos menores, bem abaixo do
 *   limite de 1 MiB do Firestore): users/{uid}/r2/{gaveta}. Planejamento por
 *   semana, histórico e simulados por mês, o resto numa gaveta por chave.
 *   Uma gaveta que enche abre a seguinte (+2, +3…).
 * - Dados de plano (disciplinas, planejamento, rotina, período…) são guardados
 *   POR PLANO na nuvem, não "o plano em foco": trocar o plano em foco num
 *   aparelho não mexe nos dados de nenhum plano, e o que outro aparelho lança
 *   no plano X sempre cai no plano X (nas chaves vivas, se X estiver em foco
 *   aqui; senão, no snapshot dele em trackermed.semestres.v1).
 * - Gravar confere a nuvem antes (transação): se a nuvem já tem uma edição
 *   mais nova daquele registro, ela vence e vem para cá, em vez de ser
 *   sobrescrita às cegas. Sem internet, as mudanças ficam anotadas aqui e sobem
 *   quando a conexão voltar.
 * - Baixar só o que mudou: cada gaveta leva a hora do servidor da última
 *   gravação (up), e o aparelho só pede as gavetas com up depois da última que
 *   já viu. Isso economiza a cota grátis do Firebase.
 * - Primeira abertura desta versão num aparelho que já sincronizava (formato
 *   antigo, users/{uid}/kv/{chave}): guarda uma cópia de segurança, junta o que
 *   há no aparelho, na nuvem nova e na antiga (registro a registro, sem perder
 *   nada) e passa a usar só o formato novo.
 * - Primeiro login num aparelho com dados dos dois lados: o app pergunta se
 *   traz os da nuvem ou envia os do aparelho, como antes (nas páginas do site
 *   não há como perguntar; a sincronização só ativa depois dessa escolha,
 *   feita uma única vez no app).
 *
 * Estado do aparelho (chaves sem o prefixo trackermed.: não sincronizam, não
 * entram no backup nem no "Recomeçar do zero"):
 *   tmsync.meta.v2     conta, aparelho, até onde já baixou, tamanho das gavetas
 *   tmsync.espelho.v2  por registro: a última versão combinada com a nuvem
 *   tmsync.visto.v2    por registro: o que este aparelho tem e quando mudou
 * Um registro está "esperando internet" quando o que o aparelho tem é
 * diferente da última versão combinada com a nuvem.
 *
 * As chaves do firebaseConfig são públicas por design — a segurança está nas
 * regras do Firestore (só o próprio usuário lê/escreve users/{uid}/**).
 */
(function () {
  'use strict';

  var FIREBASE_CONFIG = {
    apiKey: 'AIzaSyDcYSwrdq2EM0sDj8yWuz4fVbMTR3RrcFE',
    authDomain: 'trackermed-b335e.firebaseapp.com',
    projectId: 'trackermed-b335e',
    storageBucket: 'trackermed-b335e.firebasestorage.app',
    messagingSenderId: '141430143681',
    appId: '1:141430143681:web:c8b7ee142d3cf60a72f240'
  };
  var SDK_BASE = 'https://www.gstatic.com/firebasejs/11.1.0/';
  var PUSH_DEBOUNCE_MS = 2500;
  var QUIETO_MS = 1000;                // espera a página parar de gravar antes de olhar/aplicar

  var META_KEY = 'tmsync.meta.v2';
  var ESP_KEY = 'tmsync.espelho.v2';
  var OBS_KEY = 'tmsync.visto.v2';
  var META_V1 = 'trackermed.sync.meta.v1';   // formato antigo (lido uma vez, na migração)
  var COL = 'r2';                            // users/{uid}/r2/{gaveta}
  var COL_V1 = 'kv';                         // users/{uid}/kv/{chave} (formato antigo)

  // Chaves que NÃO sincronizam: estado do cronômetro em andamento (é do
  // aparelho), tema e filtros de lista (preferências do aparelho) e o meta antigo.
  var EXCLUDE = { 'trackermed.app.timer.v1': 1, 'trackermed.theme.v1': 1,
    'trackermed.planos.filtro.v1': 1, 'trackermed.disciplinas.filtro.v1': 1 };
  EXCLUDE[META_V1] = 1;
  // historicoEstudos (sessões e revisões) não tem o prefixo trackermed.,
  // mas é dado de estudo — sincroniza, entra no backup e no reset.
  var EXTRA_KEYS = { 'planejamento.disponibilidade': 1, 'historicoEstudos': 1 };

  function tracked(k) {
    return typeof k === 'string' && !EXCLUDE[k] &&
      (k.indexOf('trackermed.') === 0 || EXTRA_KEYS[k] === 1);
  }

  // Planos: as chaves "vivas" têm os dados do plano em foco; os outros planos
  // ficam em trackermed.semestres.v1 ({ idDoPlano: { apelido: texto } }).
  // Espelho de LIVE_KEYS em theme.js e planos.html — manter em sincronia.
  var FOCO_KEY = 'trackermed.semestreAtivo.v1';
  var SNAP_KEY = 'trackermed.semestres.v1';
  var LIVE = {
    disciplinas: 'trackermed.disciplinas.v1',
    plan:        'trackermed.plan.v1',
    periodo:     'trackermed.planner.periodo.v1',
    rotina:      'trackermed.planner.rotina.v1',
    disp:        'planejamento.disponibilidade',
    excluidas:   'trackermed.planner.excluidas.v1',
    plannerHist: 'trackermed.planner.historico.v1',
    pend:        'trackermed.planner.pendDispensados.v1'
  };
  var ALIAS = {};
  Object.keys(LIVE).forEach(function (a) { ALIAS[LIVE[a]] = a; });
  var SEM_PLANO = '-';                 // dados de plano quando nenhum plano está em foco

  // Coleções com registros (id) e o formato de cada uma; o resto é 'valor'.
  //   lista  → [ {id, …}, … ]
  //   grupos → { semana: [ {id, …}, … ] }
  var COLECOES = {
    'trackermed.plan.v1': 'grupos',
    'historicoEstudos': 'lista',
    'trackermed.simulados.v2': 'lista',
    'trackermed.materiais.v1': 'lista',
    'trackermed.tarefas.v1': 'lista',
    'trackermed.folgas.v1': 'lista',
    'trackermed.disciplinas.v1': 'lista',
    'trackermed.planos.v1': 'lista'
  };
  var MENSAL = { 'historicoEstudos': 1, 'trackermed.simulados.v2': 1 };
  var NO_INICIO = { 'trackermed.simulados.v2': 1 };   // registros novos entram no começo da lista
  var LIM_BYTES = 700000;              // gaveta nova não passa disso (o Firestore aceita até 1 MiB)
  var LIM_REGS = 1500;
  var MAX_REG = 900000;                // um registro maior que isso não cabe numa gaveta
  var CHEIA = 9e9;
  var TOMB_MAX_MS = 365 * 864e5;       // marcas de apagado ficam 1 ano
  var MARGEM_MS = 2 * 60e3;            // folga ao pedir "o que mudou desde a última vez"
  var LOTE_DOCS = 150, LOTE_BYTES = 4000000;

  // ---- Utilidades ---------------------------------------------------------
  var _set = Storage.prototype.setItem;
  var _del = Storage.prototype.removeItem;
  function rawGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function rawSet(k, v) {
    try { _set.call(localStorage, k, v); return true; } catch (e) { falhaAoSalvar(k, e); return false; }
  }
  function rawDel(k) { try { _del.call(localStorage, k); } catch (e) {} }
  // O navegador recusou gravar (quase sempre: armazenamento cheio): o
  // copias.js mostra uma faixa vermelha.
  function falhaAoSalvar(k, e) {
    console.warn('[tmsync] não salvou', k, e);
    try { window.dispatchEvent(new CustomEvent('tmsalvar-erro', { detail: { chave: k, erro: (e && e.name) || 'erro' } })); } catch (x) {}
  }
  function parse(s, f) { try { var v = JSON.parse(s); return v == null ? f : v; } catch (e) { return f; } }
  function objeto(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  // Hash de 53 bits (cyrb53): só pra saber se um registro mudou.
  function hash(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0, ch; i < str.length; i++) {
      ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  // Ordem das versões de um registro: hora da edição, depois o aparelho (desempate).
  function cmp(a, b) {
    if (a.t !== b.t) return a.t > b.t ? 1 : -1;
    var da = String(a.d || ''), db = String(b.d || '');
    return da === db ? 0 : (da > db ? 1 : -1);
  }
  function emArr(arr) { return { t: arr[0], d: arr[3] }; }
  function novoId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  // ---- Lojas: onde cada conjunto de registros mora --------------------------
  // Uma loja é uma chave (ex.: historicoEstudos) ou, para dados de plano,
  // chave@plano (ex.: trackermed.plan.v1@p-123).
  function lojaId(k, ns) { return ALIAS[k] ? k + '@' + (ns || SEM_PLANO) : k; }
  function partes(S) {
    var i = S.indexOf('@');
    if (i > 0 && ALIAS[S.slice(0, i)]) return { k: S.slice(0, i), ns: S.slice(i + 1) };
    return { k: S, ns: '' };
  }
  function tipoDe(k) { return COLECOES[k] || 'valor'; }
  function focoLocal() { var f = rawGet(FOCO_KEY); return f ? f : null; }
  function nsFoco() { return focoLocal() || SEM_PLANO; }
  function lerSnap() { return objeto(parse(rawGet(SNAP_KEY), null)) || {}; }

  function localTrackedKeys() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (tracked(k)) out.push(k);
      }
    } catch (e) {}
    return out;
  }
  // Valores atuais de todas as lojas deste aparelho: { loja: texto }.
  function lojasLocais() {
    var out = {}, F = nsFoco();
    localTrackedKeys().forEach(function (k) {
      if (k === SNAP_KEY) return;
      var v = rawGet(k);
      if (v != null) out[lojaId(k, F)] = v;
    });
    var snap = lerSnap();
    Object.keys(snap).forEach(function (P) {
      var s = objeto(snap[P]);
      if (!s || P === F || P === SEM_PLANO) return;
      for (var a in LIVE) if (s[a] != null) out[LIVE[a] + '@' + P] = String(s[a]);
    });
    return out;
  }
  function lerLoja(S, ctx) {
    var p = partes(S);
    if (!p.ns || p.ns === ctx.F) return rawGet(p.k);
    if (!ctx.snap) ctx.snap = lerSnap();
    var s = objeto(ctx.snap[p.ns]);
    return s && s[ALIAS[p.k]] != null ? String(s[ALIAS[p.k]]) : null;
  }
  // Grava lojas sem passar pelo rastreio de mudanças (é a nuvem chegando).
  function gravarLojas(w, ctx) {
    var snapMud = false;
    applying = true;
    try {
      Object.keys(w).forEach(function (S) {
        var p = partes(S), raw = w[S];
        if (!p.ns || p.ns === ctx.F) { if (raw == null) rawDel(p.k); else rawSet(p.k, raw); return; }
        if (p.ns === SEM_PLANO) return;
        if (!ctx.snap) ctx.snap = lerSnap();
        var o = objeto(ctx.snap[p.ns]) || (ctx.snap[p.ns] = {});
        if (raw == null) delete o[ALIAS[p.k]]; else o[ALIAS[p.k]] = raw;
        snapMud = true;
      });
      if (snapMud) rawSet(SNAP_KEY, JSON.stringify(ctx.snap));
    } finally { applying = false; }
  }
  // O plano em foco mudou em outro aparelho: troca aqui do mesmo jeito que o
  // app troca (arquiva as chaves vivas no plano que estava em foco e traz as do
  // novo), sem mudar o conteúdo de plano nenhum.
  function trocarFocoLocal(novo, ctx) {
    var F = focoLocal();
    novo = novo || null;
    if (F === novo) return false;
    var snap = lerSnap(), live = {}, temLive = false;
    for (var a in LIVE) { var v = rawGet(LIVE[a]); if (v != null) { live[a] = v; temLive = true; } }
    if (F) snap[F] = live;
    else if (temLive) salvarCopia('antes-nuvem');   // "sem plano" some ao focar um plano (como no app); fica a cópia
    var alvo = novo ? objeto(snap[novo]) : null;
    applying = true;
    try {
      for (var a2 in LIVE) {
        var x = alvo ? alvo[a2] : null;
        if (x != null) rawSet(LIVE[a2], String(x)); else rawDel(LIVE[a2]);
      }
      if (novo) delete snap[novo];
      rawSet(SNAP_KEY, JSON.stringify(snap));
      if (novo) rawSet(FOCO_KEY, novo); else rawDel(FOCO_KEY);
    } finally { applying = false; }
    ctx.F = novo || SEM_PLANO;
    ctx.snap = null;
    return true;
  }

  // ---- Registros de uma loja ------------------------------------------------
  // regs(k, texto) → { id: { j: json do registro, g?: semana } }
  // Itens sem id ganham um id pelo conteúdo ("~…"); propriedades soltas do
  // planejamento viram "#nome"; um valor fora do formato vira o registro "_".
  function regs(k, raw) {
    var out = {};
    if (raw == null) return out;
    var tipo = tipoDe(k);
    if (tipo === 'valor') { out._ = { j: raw }; return out; }
    var v = parse(raw, undefined);
    if (tipo === 'lista') {
      if (!Array.isArray(v)) { out._ = { j: raw }; return out; }
      itens(v, null, out);
    } else {
      if (!objeto(v)) { out._ = { j: raw }; return out; }
      for (var g in v) {
        if (!own(v, g)) continue;
        if (Array.isArray(v[g])) itens(v[g], g, out);
        else { var jj = JSON.stringify(v[g]); out['#' + g] = { j: jj === undefined ? 'null' : jj }; }
      }
    }
    return out;
  }
  function idDe(r) {
    return r && typeof r === 'object' && r.id != null && r.id !== '' ? String(r.id) : null;
  }
  function itens(arr, g, out) {
    for (var i = 0; i < arr.length; i++) {
      var r = arr[i], j = JSON.stringify(r);
      if (j === undefined) j = 'null';
      var id = idDe(r);
      if (id == null || id === '_' || /^[~#]/.test(id) || out[id]) {
        var base = '~' + hash(j), n = 2;
        id = base;
        while (out[id]) id = base + '.' + (n++);
      }
      out[id] = g == null ? { j: j } : { j: j, g: g };
    }
  }
  function hrec(r) { return hash((r.g != null ? r.g + '\u0001' : '') + r.j); }
  function hEntrada(e) { return e.x ? '' : hrec({ j: e.v == null ? '' : String(e.v), g: e.g }); }

  // Aplica mudanças de registros a um valor: mud = { id: {v, x, g} }.
  // Mantém a ordem e a posição dos que ficam; os novos entram no fim (ou no
  // começo, nas listas mais-novo-primeiro).
  function montar(k, raw, mud) {
    var tipo = tipoDe(k);
    if (tipo === 'valor') return mud._ ? (mud._.x ? null : String(mud._.v)) : raw;
    if (mud._ && !mud._.x) return String(mud._.v);
    var ids = Object.keys(mud).filter(function (id) { return id !== '_'; });
    if (!ids.length) return raw;
    var novos = [];
    var obj = function (e) { return parse(e.v, null); };
    if (tipo === 'lista') {
      var arr = parse(raw, null);
      if (!Array.isArray(arr)) arr = [];
      var pos = {}, tmp = {};
      itensIdx(arr, null, pos, tmp);
      var tirar = {};
      ids.forEach(function (id) {
        var e = mud[id], at = pos[id];
        if (e.x) { if (at) tirar[at.i] = 1; return; }
        var o = obj(e);
        if (at) arr[at.i] = o; else novos.push({ id: id, o: o });
      });
      arr = arr.filter(function (x, i) { return !tirar[i]; });
      novos.sort(function (a, b) { return tempoDoId(a.id) - tempoDoId(b.id); });
      if (NO_INICIO[k]) arr = novos.reverse().map(function (n) { return n.o; }).concat(arr);
      else novos.forEach(function (n) { arr.push(n.o); });
      return JSON.stringify(arr);
    }
    // grupos
    var v = objeto(parse(raw, null)) || {};
    var pos2 = {}, tmp2 = {};
    for (var g in v) if (own(v, g) && Array.isArray(v[g])) itensIdx(v[g], g, pos2, tmp2);
    var tira = {};                      // semana -> { índice: 1 }
    var marca = function (at) { (tira[at.g] = tira[at.g] || {})[at.i] = 1; };
    ids.forEach(function (id) {
      var e = mud[id];
      if (id.charAt(0) === '#') {
        var prop = id.slice(1);
        if (e.x) { if (own(v, prop) && !Array.isArray(v[prop])) delete v[prop]; }
        else v[prop] = obj(e);
        return;
      }
      var at = pos2[id];
      if (e.x) { if (at) marca(at); return; }
      var o = obj(e), gg = e.g != null ? String(e.g) : (at ? at.g : '_');
      if (at && at.g === gg) { v[gg][at.i] = o; return; }
      if (at) marca(at);
      novos.push({ id: id, o: o, g: gg });
    });
    Object.keys(tira).forEach(function (g) {
      if (Array.isArray(v[g])) v[g] = v[g].filter(function (x, i) { return !tira[g][i]; });
    });
    novos.sort(function (a, b) { return tempoDoId(a.id) - tempoDoId(b.id); });
    novos.forEach(function (n) { if (!Array.isArray(v[n.g])) v[n.g] = []; v[n.g].push(n.o); });
    return JSON.stringify(v);
  }
  // Índice id → posição, com a mesma regra de ids de regs().
  function itensIdx(arr, g, pos, vistos) {
    for (var i = 0; i < arr.length; i++) {
      var r = arr[i], j = JSON.stringify(r);
      if (j === undefined) j = 'null';
      var id = idDe(r);
      if (id == null || id === '_' || /^[~#]/.test(id) || vistos[id]) {
        var base = '~' + hash(j), n = 2;
        id = base;
        while (vistos[id]) id = base + '.' + (n++);
      }
      vistos[id] = 1;
      pos[id] = { g: g, i: i };
    }
  }
  function tempoDoId(id) {
    var m = String(id).match(/(\d{13})/);
    var ms = m ? +m[1] : NaN;
    if (!(ms > 1.4e12 && ms < 2.6e12)) {
      var b = String(id).match(/^[a-z]+-([0-9a-z]{8})-/);
      ms = b ? parseInt(b[1], 36) : NaN;
    }
    return ms > 1.4e12 && ms < 2.6e12 ? ms : 0;
  }

  // ---- Gavetas na nuvem -----------------------------------------------------
  function mesDe(s) {
    s = String(s || '');
    var m = s.match(/^(\d{4})-(\d{2})/);
    if (m) return m[1] + '-' + m[2];
    m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    return m ? m[3] + '-' + m[2] : null;
  }
  function gavetaBase(k, id, rec) {
    if (tipoDe(k) === 'valor' || id === '_') return '_';
    if (k === 'trackermed.plan.v1') return rec && rec.g != null ? 's' + rec.g : '_';
    if (MENSAL[k]) {
      var o = rec ? objeto(parse(rec.j, null)) : null;
      var mes = mesDe(o && (o.data || o.dataKey));
      if (!mes) { var ms = tempoDoId(id); if (ms) { var d = new Date(ms); mes = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1); } }
      return 'm' + (mes || '0');
    }
    return '_';
  }
  function enc(s) { return String(s).replace(/[%~\/]/g, function (c) { return '%' + c.charCodeAt(0).toString(16); }); }
  function docIdDe(k, ns, b) { return enc(k) + '~' + enc(ns || '') + '~' + enc(b); }
  // Gaveta para um registro que ainda não está em nenhuma: a do mês/semana,
  // ou a seguinte se aquela já está cheia.
  function escolherGaveta(k, ns, id, rec, extra) {
    var b0 = gavetaBase(k, id, rec), b = b0, n = 1;
    var add = (rec ? rec.j.length : 0) + 120;
    while (n < 60) {
      var d = docIdDe(k, ns, b), t = meta.tam[d] || [0, 0], x = extra[d] || [0, 0];
      if (t[0] + x[0] + add <= LIM_BYTES && t[1] + x[1] + 1 <= LIM_REGS) {
        extra[d] = [x[0] + add, x[1] + 1];
        return b;
      }
      n++; b = b0 + '+' + n;
    }
    return b;
  }
  function tamanho(r) {
    var bytes = 0, n = 0;
    if (r) for (var f in r) { var e = r[f]; if (!e) continue; n++; bytes += 120 + (e.v ? String(e.v).length : 0); }
    return [bytes, n];
  }

  // ---- Estado do aparelho -----------------------------------------------------
  function metaVazio(dev) { return { v: 2, dev: dev || novoId(), ver: '', tam: {} }; }
  function lerMeta() {
    var m = objeto(parse(rawGet(META_KEY), null)) || metaVazio();
    if (!m.dev) m.dev = novoId();
    if (!objeto(m.tam)) m.tam = {};
    return m;
  }
  var meta = lerMeta();
  var esp = objeto(parse(rawGet(ESP_KEY), null)) || {};   // loja -> id -> [t, hash, gaveta, aparelho]
  var obs = objeto(parse(rawGet(OBS_KEY), null)) || {};   // loja -> { r: hash do texto, m: id -> [hash, hora] }
  // Outra aba deste aparelho pode ter mexido no estado: relê quando a versão muda.
  function recarregar() {
    var m = objeto(parse(rawGet(META_KEY), null));
    if (!m || m.ver === meta.ver) return;
    meta = lerMeta();
    esp = objeto(parse(rawGet(ESP_KEY), null)) || {};
    obs = objeto(parse(rawGet(OBS_KEY), null)) || {};
  }
  function salvarEstado() {
    limpar();
    meta.ver = novoId();
    rawSet(ESP_KEY, JSON.stringify(esp));
    rawSet(OBS_KEY, JSON.stringify(obs));
    rawSet(META_KEY, JSON.stringify(meta));
  }
  function reiniciarEstado() {
    meta = metaVazio(meta.dev);
    esp = {}; obs = {};
    salvarEstado();
  }

  // Uma coisa de cada vez entre as abas deste aparelho (Web Locks; sem ele, só
  // dentro desta aba).
  var filaLocal = Promise.resolve();
  function comTrava(fn) {
    if (navigator.locks && navigator.locks.request) {
      return navigator.locks.request('trackermed-sync-v2', function () { return fn(); });
    }
    var p = filaLocal.then(fn, fn);
    filaLocal = p.catch(function () {});
    return p;
  }

  var fb = null;                       // {auth, db, fns} depois do SDK carregar
  var user = null;
  var state = 'carregando';            // carregando|indisponivel|signedout|aguardando-escolha|sincronizando|ok|offline|erro
  var pushTimer = null;
  var applying = false;                // aplicando dados da nuvem (não é mudança local)
  var chooser = null;                  // registrado pelo app: () => Promise<'nuvem'|'aparelho'>
  var unsubSnap = null;
  var started = false;
  var ultimaNota = 0;                  // última gravação de dados (desta aba ou de outra)
  var enviando = null, reenviar = false;
  var espera = [];                     // gavetas recebidas esperando a página parar de gravar
  var esperaTimer = null;
  var erroGrande = false;

  function pronto() { return !!(user && fb && meta.ini && meta.uid === user.uid); }
  function emit(extra) {
    var d = { state: state, email: user ? user.email : null, last: meta.last || null, pendentes: pendentes() };
    if (extra) for (var k in extra) d[k] = extra[k];
    try { window.dispatchEvent(new CustomEvent('tmsync', { detail: d })); } catch (e) {}
  }
  function setState(s, extra) { state = s; emit(extra); }
  function emitPend() {
    try { window.dispatchEvent(new CustomEvent('tmsync-pendentes', { detail: { state: state, pendentes: pendentes() } })); } catch (e) {}
  }
  function salvarCopia(motivo) {
    var C = window.TrackerMedCopias;
    try { if (C && C.salvar) C.salvar(motivo); } catch (e) {}
  }

  // ---- O que mudou neste aparelho -------------------------------------------
  // Compara o que há agora com o que foi visto da última vez e anota a hora de
  // cada registro que mudou. A hora nunca fica atrás da versão em que a edição
  // se baseou (mesmo com o relógio do aparelho atrasado).
  var memo = {};                       // loja -> { raw, h } (evita refazer o hash do que não mudou)
  function hashLoja(S, raw) {
    var m = memo[S];
    if (m && m.raw === raw) return m.h;
    var h = raw == null ? '' : hash(raw);
    memo[S] = { raw: raw, h: h };
    return h;
  }
  function tick(espArr, agora) { return espArr && espArr[0] >= agora ? espArr[0] + 1 : agora; }
  function observar() {
    var L = lojasLocais(), agora = Date.now(), mudou = false, todos = {};
    Object.keys(L).forEach(function (S) { todos[S] = 1; });
    Object.keys(obs).forEach(function (S) { todos[S] = 1; });
    Object.keys(todos).forEach(function (S) {
      var p = partes(S);
      if (p.ns === SEM_PLANO && L[S] == null && !obs[S]) return;
      var raw = L[S] == null ? null : L[S];
      var rh = hashLoja(S, raw);
      var o = obs[S];
      if (o && o.r === rh) return;
      if (!o) o = obs[S] = { r: '', m: {} };
      // o.m só guarda o que difere da última versão combinada com a nuvem
      // (o resto é igual ao espelho): assim o estado fica pequeno.
      var R = regs(p.k, raw), E = esp[S] || {};
      var antes = function (id) { return o.m[id] ? o.m[id][0] : (E[id] ? E[id][1] : ''); };
      for (var id in R) {
        var h = hrec(R[id]);
        if (h !== antes(id)) o.m[id] = [h, tick(E[id], agora)];
      }
      for (var id2 in E) if (!R[id2] && antes(id2) !== '') o.m[id2] = ['', tick(E[id2], agora)];
      for (var id3 in o.m) if (!R[id3] && !E[id3] && o.m[id3][0] !== '') o.m[id3] = ['', tick(null, agora)];
      o.r = rh;
      mudou = true;
    });
    if (mudou) limpar();
    return mudou;
  }
  // Tira do estado o que não serve mais: o que já está igual ao espelho e
  // marcas de apagado com mais de um ano.
  function limpar() {
    var velho = Date.now() - TOMB_MAX_MS;
    Object.keys(obs).forEach(function (S) {
      var o = obs[S], E = esp[S] || {};
      for (var id in o.m) if (o.m[id][0] === (E[id] ? E[id][1] : '')) delete o.m[id];
      if (!Object.keys(o.m).length && o.r === '') delete obs[S];
    });
    Object.keys(esp).forEach(function (S) {
      var E = esp[S];
      for (var id in E) if (E[id][1] === '' && E[id][0] < velho && !(obs[S] && obs[S].m[id])) delete E[id];
      if (!Object.keys(E).length) delete esp[S];
    });
  }
  // Registros em que o aparelho difere da última versão combinada com a nuvem.
  function pendentesLista() {
    var out = [];
    Object.keys(obs).forEach(function (S) {
      var o = obs[S], E = esp[S] || {};
      for (var id in o.m) {
        var lh = o.m[id][0], eh = E[id] ? E[id][1] : '';
        if (lh !== eh) out.push({ S: S, id: id, h: lh, t: o.m[id][1] });
      }
    });
    return out;
  }
  function pendentes() { return meta.ini ? pendentesLista().length : 0; }

  // ---- Rastreio das gravações das páginas -------------------------------------
  Storage.prototype.setItem = function (k, v) {
    try { _set.apply(this, arguments); }
    catch (e) { if (this === window.localStorage) falhaAoSalvar(k, e); throw e; }
    if (this === window.localStorage && !applying && tracked(k)) note();
  };
  Storage.prototype.removeItem = function (k) {
    _del.apply(this, arguments);
    if (this === window.localStorage && !applying && tracked(k)) note();
  };
  window.addEventListener('storage', function (e) {
    if (!e || !e.key || applying) return;
    if (tracked(e.key)) note();
  });
  var pendAviso = null;
  function note() {
    ultimaNota = Date.now();
    if (!meta.ini) recarregar();
    if (!meta.ini) return;
    agendar(PUSH_DEBOUNCE_MS);
    if (!pendAviso) pendAviso = setTimeout(function () {
      pendAviso = null;
      // O número do Perfil se atualiza logo (sem esperar o envio).
      comTrava(function () { recarregar(); if (observar()) salvarEstado(); }).then(emitPend, function () {});
    }, 600);
  }
  function agendar(ms) {
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(trabalhar, ms);
  }
  function trabalhar() {
    pushTimer = null;
    if (Date.now() - ultimaNota < QUIETO_MS) { agendar(QUIETO_MS); return; }
    if (pronto()) { enviar(); return; }
    if (meta.ini) comTrava(function () { recarregar(); if (observar()) salvarEstado(); }).then(emitPend, function () {});
  }

  // ---- Envio ----------------------------------------------------------------
  function enviar() {
    if (!pronto()) return Promise.resolve();
    if (enviando) { reenviar = true; return enviando; }
    enviando = comTrava(function () {
      recarregar();
      if (observar()) salvarEstado();
      var itens = pendentesLista();
      if (!itens.length) { if (state !== 'ok') setState('ok'); return null; }
      if (navigator.onLine === false) { setState('offline'); return null; }   // sobe quando a internet voltar
      setState('sincronizando');
      return gravarNaNuvem(itens, 0);
    }).then(function () {
      enviando = null;
      if (state === 'sincronizando') setState(erroGrande ? 'erro' : 'ok');
      else if (state === 'offline' && navigator.onLine !== false) setState('ok');
      emitPend();
      if (reenviar) { reenviar = false; agendar(200); }
    }, function (e) {
      enviando = null;
      console.warn('[tmsync] envio falhou', e);
      setState(navigator.onLine ? 'erro' : 'offline');
      reenviar = false;
      agendar(30000);                                         // tenta de novo daqui a pouco
    });
    return enviando;
  }

  // Monta as gravações por gaveta e manda em transações (lotes).
  function gravarNaNuvem(itens, tentativa) {
    var L = lojasLocais(), cacheR = {}, extra = {}, docs = {}, agora = Date.now();
    erroGrande = false;
    itens.forEach(function (it) {
      var p = partes(it.S);
      if (!(it.S in cacheR)) cacheR[it.S] = regs(p.k, L[it.S] == null ? null : L[it.S]);
      var rec = cacheR[it.S][it.id];
      if ((rec ? hrec(rec) : '') !== it.h) return;           // mudou de novo: vai no próximo envio
      if (rec && rec.j.length > MAX_REG) { erroGrande = true; console.warn('[tmsync] registro grande demais', it.S, it.id); return; }
      var E = esp[it.S] || {}, atual = E[it.id];
      var en = { v: rec ? rec.j : null, x: !rec, t: it.t || agora, d: meta.dev, g: rec && rec.g != null ? rec.g : null };
      var b = atual ? atual[2] : null;
      var mover = b && meta.tam[docIdDe(p.k, p.ns, b)] && meta.tam[docIdDe(p.k, p.ns, b)][0] >= CHEIA;
      if (!b || mover) {
        var nb = escolherGaveta(p.k, p.ns, it.id, rec, extra);
        if (mover && en.x) nb = b;                            // apagar não aumenta a gaveta
        if (mover && nb !== b) {                              // a gaveta encheu: o registro passa pra outra
          var velha = docIdDe(p.k, p.ns, b);
          var dv = docs[velha] || (docs[velha] = { k: p.k, ns: p.ns, b: b, S: it.S, ents: {} });
          dv.ents[it.id] = { v: null, x: true, t: en.t - 1, d: meta.dev, g: null };
        }
        b = nb;
      }
      var did = docIdDe(p.k, p.ns, b);
      var d = docs[did] || (docs[did] = { k: p.k, ns: p.ns, b: b, S: it.S, ents: {} });
      d.ents[it.id] = en;
    });
    var ids = Object.keys(docs);
    if (!ids.length) return Promise.resolve();
    // Lotes por número de gavetas e tamanho.
    var lotes = [], atual = [], bytes = 0;
    ids.forEach(function (did) {
      var d = docs[did], sz = 0;
      for (var id in d.ents) sz += 120 + (d.ents[id].v ? d.ents[id].v.length : 0);
      if (atual.length && (atual.length >= LOTE_DOCS || bytes + sz > LOTE_BYTES)) { lotes.push(atual); atual = []; bytes = 0; }
      d.id = did;
      atual.push(d); bytes += sz;
    });
    if (atual.length) lotes.push(atual);
    var cadeia = Promise.resolve(), cheia = false;
    lotes.forEach(function (lote) {
      cadeia = cadeia.then(function () {
        return transacao(lote).then(function (res) { posEnvio(res); salvarEstado(); })
          .catch(function (e) {
            if (e && e.gavetaCheia) { meta.tam[e.gavetaCheia] = [CHEIA, CHEIA]; salvarEstado(); cheia = true; return; }
            throw e;
          });
      });
    });
    return cadeia.then(function () {
      meta.last = Date.now();
      salvarEstado();
      if (cheia && tentativa < 3) { observar(); return gravarNaNuvem(pendentesLista(), tentativa + 1); }
    });
  }
  function comPrazo(p, ms) {
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { rej(new Error('sem resposta da nuvem')); }, ms);
      p.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
    });
  }
  // Uma transação: lê as gavetas, confere registro a registro e só grava o que
  // é mais novo que a nuvem. O que a nuvem tem de mais novo volta como "perdeu".
  function transacao(lote) {
    var f = fb.fns;
    var refs = lote.map(function (d) { return f.doc(fb.db, 'users', user.uid, COL, d.id); });
    return comPrazo(f.runTransaction(fb.db, function (tx) {
      var res = { escritos: [], perdeu: [], tam: {} };
      return Promise.all(refs.map(function (r) { return tx.get(r); })).then(function (snaps) {
        var agora = Date.now();
        snaps.forEach(function (s, i) {
          var d = lote[i], data = s.exists() ? s.data() : null, r = (data && data.r) || {};
          var upd = { k: d.k, ns: d.ns || '', b: d.b, up: f.serverTimestamp(), r: {} }, n = 0;
          var final = {};
          for (var f0 in r) final[f0] = r[f0];
          for (var id in d.ents) {
            var en = d.ents[id], campo = 'i' + id, ce = r[campo];
            if (ce && typeof ce.t === 'number' && cmp(ce, en) >= 0) {
              res.perdeu.push({ S: d.S, id: id, e: ce, b: d.b });
              continue;
            }
            upd.r[campo] = { v: en.v, x: !!en.x, t: en.t, d: en.d, g: en.g == null ? null : en.g };
            final[campo] = upd.r[campo];
            res.escritos.push({ S: d.S, id: id, en: en, b: d.b });
            n++;
          }
          for (var c in r) {
            if (r[c] && r[c].x && r[c].t < agora - TOMB_MAX_MS && !upd.r[c]) { upd.r[c] = f.deleteField(); delete final[c]; n++; }
          }
          var tam = tamanho(final);
          if (tam[0] > 950000) { var err = new Error('gaveta cheia'); err.gavetaCheia = d.id; throw err; }
          res.tam[d.id] = tam;
          if (n) tx.set(refs[i], upd, { merge: true });
        });
        return res;
      });
    }), 30000);
  }
  function posEnvio(res) {
    Object.keys(res.tam).forEach(function (did) { meta.tam[did] = res.tam[did]; });
    res.escritos.forEach(function (w) {
      var E = esp[w.S] || (esp[w.S] = {});
      var cur = E[w.id];
      if (cur && cmp(emArr(cur), w.en) > 0) return;
      E[w.id] = [w.en.t, hEntrada(w.en), w.b, w.en.d];
    });
    if (res.perdeu.length) {
      var cand = {};
      res.perdeu.forEach(function (p) { (cand[p.S] = cand[p.S] || {})[p.id] = { e: p.e, b: p.b }; });
      var r = aplicarCandidatos(cand);
      if (r.aplicados) emit({ applied: r.aplicados, foco: r.foco || undefined });
    }
  }

  // ---- Recebimento ----------------------------------------------------------
  // Junta as versões recebidas (gavetas) por registro e aplica as mais novas.
  function processarDocs(lista) {
    var cand = {};
    lista.forEach(function (d) {
      var x = d.data;
      if (!x || !x.k || !tracked(x.k) || x.k === SNAP_KEY) return;
      var up = x.up && x.up.toMillis ? x.up.toMillis() : 0;
      if (up > (meta.ate || 0)) meta.ate = up;
      meta.tam[d.id] = tamanho(x.r);
      var S = lojaId(x.k, x.ns), r = x.r || {}, E = esp[S] || {};
      for (var f in r) {
        var e = r[f];
        if (!e || typeof e.t !== 'number' || f.charAt(0) !== 'i') continue;
        var id = f.slice(1), a = E[id];
        if (a && cmp(e, emArr(a)) <= 0) continue;            // já temos esta (ou uma mais nova)
        var c = cand[S] && cand[S][id];
        if (c && cmp(c.e, e) >= 0) continue;
        (cand[S] = cand[S] || {})[id] = { e: e, b: x.b };
      }
    });
    return aplicarCandidatos(cand);
  }
  function aplicarCandidatos(cand) {
    var res = { aplicados: 0, reenviar: false, apagados: 0, foco: false };
    var ctx = { F: nsFoco(), snap: null };
    if (cand[FOCO_KEY]) aplicarLoja(FOCO_KEY, cand[FOCO_KEY], res, null, ctx);
    var writes = {}, novos = {};
    Object.keys(cand).forEach(function (S) {
      if (S === FOCO_KEY) return;
      var p = partes(S);
      if (p.ns === SEM_PLANO && ctx.F !== SEM_PLANO) return;  // "sem plano" fora de foco: este aparelho não guarda
      aplicarLoja(S, cand[S], res, writes, ctx, novos);
    });
    // Muita coisa apagada de uma vez (ex.: "Recomeçar do zero" no outro
    // aparelho): uma cópia antes, por garantia.
    if (res.apagados >= 5) salvarCopia('antes-nuvem');
    if (Object.keys(writes).length) gravarLojas(writes, ctx);
    Object.keys(novos).forEach(function (S) { var o = obs[S]; if (o) o.r = hashLoja(S, novos[S]); });
    if (res.reenviar) agendar(400);
    if (res.aplicados) meta.last = Date.now();
    return res;
  }
  function aplicarLoja(S, cs, res, writes, ctx, novos) {
    var p = partes(S), raw = lerLoja(S, ctx), R = regs(p.k, raw);
    var o = obs[S] || (obs[S] = { r: hashLoja(S, raw), m: {} });
    var E = esp[S] || (esp[S] = {}), mud = {}, n = 0;
    Object.keys(cs).forEach(function (id) {
      var c = cs[id], e = c.e;
      var eh = hEntrada(e), lh = R[id] ? hrec(R[id]) : '', espH = E[id] ? E[id][1] : '';
      var nova = [e.t, eh, c.b, e.d];
      if (lh === eh) { E[id] = nova; delete o.m[id]; return; }   // aqui já está igual
      if (lh !== espH) {                                       // há mudança daqui ainda não enviada
        var tl = o.m[id] ? o.m[id][1] : Date.now();
        if (cmp({ t: tl, d: meta.dev }, e) > 0) { E[id] = nova; res.reenviar = true; return; }
      }
      mud[id] = e; E[id] = nova; delete o.m[id]; n++;
      if (e.x && R[id]) res.apagados++;
    });
    if (!n) return;
    var novo = montar(p.k, raw, mud);
    if (S === FOCO_KEY) {
      res.foco = trocarFocoLocal(novo, ctx) || res.foco;
      o.r = hashLoja(S, novo);
    } else {
      writes[S] = novo;
      novos[S] = novo;
    }
    res.aplicados += n;
  }

  var esperaTimer2 = null;
  function receber(lista) {
    espera = espera.concat(lista);
    if (esperaTimer2) return;
    var vai = function () {
      esperaTimer2 = null;
      // A página (ou outra aba) acabou de gravar: espera ela terminar, pra não
      // misturar uma troca de plano pela metade com o que chegou.
      if (Date.now() - ultimaNota < QUIETO_MS) { esperaTimer2 = setTimeout(vai, QUIETO_MS); return; }
      var docs = espera; espera = [];
      comTrava(function () {
        recarregar();
        observar();
        var r = processarDocs(docs);
        salvarEstado();
        return r;
      }).then(function (r) {
        if (r && r.aplicados) setState('ok', { applied: r.aplicados, foco: r.foco || undefined });
        else if (state === 'sincronizando' && !enviando) setState('ok');
        emitPend();
      }, function (e) { console.warn('[tmsync] recebimento', e); });
    };
    esperaTimer2 = setTimeout(vai, 0);
  }

  function parar() { if (unsubSnap) { unsubSnap(); unsubSnap = null; } }
  // Escuta só as gavetas gravadas desde a última que este aparelho já viu.
  function listen() {
    parar();
    var f = fb.fns, desde = Math.max(0, (meta.ate || 0) - MARGEM_MS);
    var q = f.query(f.collection(fb.db, 'users', user.uid, COL), f.where('up', '>=', f.Timestamp.fromMillis(desde)));
    var primeira = true;
    unsubSnap = f.onSnapshot(q, { includeMetadataChanges: true }, function (snap) {
      if (snap.metadata.fromCache) { if (!navigator.onLine) setState('offline'); return; }
      var lista = [];
      if (primeira) snap.docs.forEach(function (d) { lista.push({ id: d.id, data: d.data() }); });
      else snap.docChanges().forEach(function (ch) { if (ch.type !== 'removed') lista.push({ id: ch.doc.id, data: ch.doc.data() }); });
      primeira = false;
      try { window.dispatchEvent(new CustomEvent('tmsync-baixou', { detail: { gavetas: lista.length } })); } catch (e) {}
      if (lista.length) receber(lista);
      else if ((state === 'sincronizando' || state === 'offline' || state === 'carregando') && !enviando) setState('ok');
    }, function (err) {
      console.warn('[tmsync] listener', err);
      setState(navigator.onLine ? 'erro' : 'offline');
    });
  }

  // ---- Primeira vez (aparelho novo ou vindo da versão 1) ----------------------
  function lerTudo(nome) {
    var f = fb.fns;
    return f.getDocsFromServer(f.collection(fb.db, 'users', user.uid, nome)).then(function (snap) {
      var out = [];
      snap.forEach(function (d) { out.push({ id: d.id, data: d.data() }); });
      return out;
    });
  }
  // Nuvem nova → { M: loja -> id -> {e, b}, ate }
  function modeloDe(docs) {
    var M = {}, ate = 0;
    docs.forEach(function (d) {
      var x = d.data;
      if (!x || !x.k || !tracked(x.k) || x.k === SNAP_KEY) return;
      var up = x.up && x.up.toMillis ? x.up.toMillis() : 0;
      if (up > ate) ate = up;
      meta.tam[d.id] = tamanho(x.r);
      var S = lojaId(x.k, x.ns), m = M[S] || (M[S] = {}), r = x.r || {};
      for (var f in r) {
        var e = r[f];
        if (!e || typeof e.t !== 'number' || f.charAt(0) !== 'i') continue;
        var id = f.slice(1), c = m[id];
        if (!c || cmp(e, c.e) > 0) m[id] = { e: e, b: x.b };
      }
    });
    return { M: M, ate: ate };
  }
  // Nuvem antiga (uma chave por documento) → lojas, com a hora de cada chave.
  function kvLojas(docs) {
    var por = {};
    docs.forEach(function (d) { if (d.data && tracked(d.id)) por[d.id] = d.data; });
    var foco = por[FOCO_KEY] && !por[FOCO_KEY].del ? por[FOCO_KEY].v : null, F = foco || SEM_PLANO;
    var lojas = {}, up = {}, origem = {};
    Object.keys(por).forEach(function (k) {
      var x = por[k];
      if (k === SNAP_KEY) {
        if (x.del) return;
        var snap = objeto(parse(x.v, null)) || {};
        Object.keys(snap).forEach(function (P) {
          var s = objeto(snap[P]);
          if (!s || P === F || P === SEM_PLANO) return;
          for (var a in LIVE) if (s[a] != null) { var S1 = LIVE[a] + '@' + P; lojas[S1] = String(s[a]); up[S1] = x.up || 0; origem[S1] = SNAP_KEY; }
        });
        return;
      }
      var S = lojaId(k, F);
      lojas[S] = x.del ? null : (x.v == null ? '' : String(x.v));
      up[S] = x.up || 0;
      origem[S] = k;
    });
    return { lojas: lojas, up: up, origem: origem };
  }
  function vazioModelo(M) {
    return !Object.keys(M).some(function (S) { return Object.keys(M[S]).some(function (id) { return !M[S][id].e.x; }); });
  }
  function espDe(M) {
    var E = {};
    Object.keys(M).forEach(function (S) {
      E[S] = {};
      Object.keys(M[S]).forEach(function (id) { var c = M[S][id]; E[S][id] = [c.e.t, hEntrada(c.e), c.b, c.e.d]; });
    });
    return E;
  }
  // Lojas a partir da nuvem nova (só os registros vivos).
  function lojasDe(M) {
    var V = {};
    Object.keys(M).forEach(function (S) {
      var vivos = {};
      Object.keys(M[S]).forEach(function (id) { if (!M[S][id].e.x) vivos[id] = M[S][id].e; });
      if (Object.keys(vivos).length) V[S] = montar(partes(S).k, null, vivos);
    });
    return V;
  }
  // Escreve no aparelho o conjunto inteiro de lojas V (chaves vivas do plano
  // em foco, snapshots dos outros planos e chaves soltas). O que não está em V
  // sai do aparelho.
  function materializar(V) {
    var F = V[FOCO_KEY] ? String(V[FOCO_KEY]) : null, nsF = F || SEM_PLANO;
    var velho = lerSnap(), snap = {}, temSnap = false;
    Object.keys(velho).forEach(function (P) {          // preserva o que não é dado de plano
      var o = objeto(velho[P]);
      if (!o || P === nsF) return;
      var x = {};
      for (var a in o) if (!LIVE[a]) x[a] = o[a];
      snap[P] = x;
    });
    var querem = {};
    Object.keys(V).forEach(function (S) {
      if (V[S] == null) return;
      var p = partes(S);
      if (!p.ns || p.ns === nsF) { querem[p.k] = V[S]; return; }
      if (p.ns === SEM_PLANO) return;
      (snap[p.ns] = snap[p.ns] || {})[ALIAS[p.k]] = V[S];
    });
    temSnap = Object.keys(snap).length > 0 || rawGet(SNAP_KEY) != null;
    applying = true;
    try {
      localTrackedKeys().forEach(function (k) { if (k !== SNAP_KEY && !(k in querem)) rawDel(k); });
      Object.keys(querem).forEach(function (k) { if (rawGet(k) !== querem[k]) rawSet(k, querem[k]); });
      if (temSnap) rawSet(SNAP_KEY, JSON.stringify(snap));
    } finally { applying = false; }
    memo = {};
  }
  // Estado "visto" a partir do que ficou no aparelho; toques = hora conhecida
  // de mudanças daqui (as que ainda vão subir).
  function obsDe(V, toques, padrao) {
    var O = {};
    Object.keys(V).forEach(function (S) {
      if (V[S] == null) return;
      var p = partes(S), R = regs(p.k, V[S]), E = esp[S] || {}, T = toques[S] || {};
      var o = O[S] = { r: hash(V[S]), m: {} };
      Object.keys(R).forEach(function (id) {
        var h = hrec(R[id]);
        o.m[id] = [h, T[id] || (E[id] && E[id][1] === h ? E[id][0] : padrao(E[id]))];
      });
    });
    // Registros vivos na nuvem que este aparelho não tem: apagados daqui?
    Object.keys(toques).forEach(function (S) {
      Object.keys(toques[S]).forEach(function (id) {
        var o = O[S] || (O[S] = { r: '', m: {} });
        if (!o.m[id]) o.m[id] = ['', toques[S][id]];
      });
    });
    return O;
  }

  // Do formato antigo: o que este aparelho sabe das próprias mudanças.
  function lerV1(uid) {
    var m = objeto(parse(rawGet(META_V1), null));
    if (!m || !m.initialized || m.uid !== uid || m.migradoV2) return null;
    return { keys: objeto(m.keys) || {}, local: objeto(m.local) || {}, pend: objeto(m.pend) || {} };
  }
  // Hora de uma mudança feita aqui e ainda não confirmada (formato antigo).
  function toqueV1(v1, S, id, apagado, nsLocal) {
    var p = partes(S), k = p.k;
    if (p.ns && p.ns !== nsLocal) {
      var ps = v1.pend[SNAP_KEY] && v1.pend[SNAP_KEY][p.ns];
      return ps && !ps.d ? ps.t || 0 : 0;
    }
    if (tipoDe(k) === 'valor') {
      var l = v1.local[k] || 0;
      return l > (v1.keys[k] || 0) ? l : 0;
    }
    var e = v1.pend[k] && v1.pend[k][id];
    if (!e) return 0;
    if (apagado ? !e.d : e.d) return 0;
    return e.t || 0;
  }
  // Depois de migrar, o código antigo (aba aberta antes da atualização ou app
  // aberto sem internet com a versão guardada) não aplica mais nada da nuvem
  // antiga por cima deste aparelho.
  function aposentarV1(uid, chaves) {
    var keys = {};
    chaves.forEach(function (k) { keys[k] = 9e15; });
    rawSet(META_V1, JSON.stringify({ uid: uid, initialized: true, keys: keys, local: {}, pend: {}, linha: {}, vids: {}, vistos: {}, migradoV2: Date.now() }));
  }

  // Junta aparelho + nuvem antiga + nuvem nova, registro a registro.
  function migrar(r2, kv, v1) {
    var mod = modeloDe(r2), M = mod.M;
    var V = lojasLocais(), nsLocal = nsFoco();
    var K = kvLojas(kv), toques = {};
    var toque = function (S, id, t) { (toques[S] = toques[S] || {})[id] = t; };
    // 1) Nuvem antiga: traz o que tem de mais novo do que este aparelho já viu
    //    (só acrescenta e atualiza; não apaga nada daqui).
    Object.keys(K.lojas).forEach(function (S) {
      var p = partes(S), ori = K.origem[S], upK = K.up[S] || 0;
      if (!(upK > (v1.keys[ori] || 0))) return;
      if (tipoDe(p.k) === 'valor') {
        if ((v1.local[p.k] || 0) > upK) return;
        V[S] = K.lojas[S];
        return;
      }
      var Rk = regs(p.k, K.lojas[S]), Rl = regs(p.k, V[S] == null ? null : V[S]), mud = {};
      Object.keys(Rk).forEach(function (id) {
        if (Rl[id] && hrec(Rl[id]) === hrec(Rk[id])) return;
        if (toqueV1(v1, S, id, !Rl[id], nsLocal) > upK) return;
        mud[id] = { v: Rk[id].j, x: false, g: Rk[id].g };
      });
      if (Object.keys(mud).length) V[S] = montar(p.k, V[S] == null ? null : V[S], mud);
    });
    // 2) Nuvem nova: por registro, vale a versão mais nova; mudança daqui
    //    ainda não confirmada vence se for mais nova que a da nuvem.
    var todas = {};
    Object.keys(V).forEach(function (S) { todas[S] = 1; });
    Object.keys(M).forEach(function (S) { todas[S] = 1; });
    var nsFinal = V[FOCO_KEY] ? String(V[FOCO_KEY]) : SEM_PLANO;
    Object.keys(todas).forEach(function (S) {
      var p = partes(S);
      if (p.ns === SEM_PLANO && nsFinal !== SEM_PLANO) return;
      var Rl = regs(p.k, V[S] == null ? null : V[S]), Mm = M[S] || {}, mud = {};
      var ids = {};
      Object.keys(Rl).forEach(function (id) { ids[id] = 1; });
      Object.keys(Mm).forEach(function (id) { ids[id] = 1; });
      Object.keys(ids).forEach(function (id) {
        var l = Rl[id], c = Mm[id];
        var lh = l ? hrec(l) : '', t = toqueV1(v1, S, id, !l, nsLocal);
        if (!c) { if (l) toque(S, id, t || 1); return; }     // só daqui: sobe
        var eh = hEntrada(c.e);
        if (lh === eh) return;
        if (t && t > c.e.t) { toque(S, id, t); return; }      // a daqui é mais nova
        if (!l && !c.e.x && !t) { mud[id] = c.e; return; }    // falta aqui: entra
        mud[id] = c.e;                                        // a da nuvem vale
      });
      if (Object.keys(mud).length) {
        var novo = montar(p.k, V[S] == null ? null : V[S], mud);
        V[S] = novo;
      }
    });
    esp = espDe(M);
    materializar(V);
    var V2 = lojasLocais();
    obs = obsDe(V2, toques, function () { return 1; });
    meta.ate = mod.ate;
    return Object.keys(K.lojas).map(function (S) { return K.origem[S]; });
  }

  function primeiraVez() {
    setState('sincronizando');
    var uid = user.uid;
    return Promise.all([lerTudo(COL), lerTudo(COL_V1)]).then(function (res) {
      var r2 = res[0], kv = res[1];
      var C = window.TrackerMedCopias;
      var copia = function (motivo) {
        return C && C.salvarEsperando && localTrackedKeys().length ? C.salvarEsperando(motivo, 4000) : Promise.resolve();
      };
      // Outra aba deste aparelho pode ter feito a primeira sincronização
      // enquanto esta lia a nuvem: então só segue junto.
      var jaFeita = function () { recarregar(); return !!(meta.ini && meta.uid === uid); };
      var concluir = function (extraKeys) {
        if (extraKeys === 'ja') { setState('ok'); listen(); return enviar(); }
        meta.uid = uid;
        meta.ini = true;
        meta.desde = Date.now();
        meta.last = Date.now();
        salvarEstado();
        aposentarV1(uid, localTrackedKeys().concat(extraKeys || []));
        setState('ok', { applied: 1 });
        listen();
        return enviar();
      };
      // Aparelho que já sincronizava no formato antigo: junta tudo, sem perguntar.
      if (lerV1(uid)) {
        return copia('antes-sync-nova').then(function () {
          return comTrava(function () {
            if (jaFeita()) return 'ja';
            var v1 = lerV1(uid);
            if (!v1) return 'ja';
            reiniciarEstado();
            var kvKeys = migrar(r2, kv, v1);
            meta.migradoEm = Date.now();
            return kvKeys;
          });
        }).then(concluir);
      }
      var K = kvLojas(kv);
      var nuvemNova = !vazioModelo(modeloDe(r2).M);
      var nuvemAntiga = Object.keys(K.lojas).some(function (S) { return K.lojas[S] != null; });
      var temLocal = localTrackedKeys().length > 0;

      // Traz a nuvem para o aparelho (substitui o que há aqui).
      var adotarNuvem = function () {
        return comTrava(function () {
          if (jaFeita()) return 'ja';
          reiniciarEstado();
          var mod = modeloDe(r2);
          if (nuvemNova) {
            esp = espDe(mod.M);
            materializar(lojasDe(mod.M));
            obs = obsDe(lojasLocais(), {}, function (a) { return a ? a[0] : 1; });
          } else {
            materializar(K.lojas);                   // só existe a nuvem antiga: este aparelho sobe tudo pra nova
            obs = obsDe(lojasLocais(), {}, function () { return 1; });
          }
          meta.ate = mod.ate;
        });
      };
      // Envia o aparelho para a nuvem (o que só a nuvem tem é apagado lá).
      var adotarAparelho = function () {
        return comTrava(function () {
          if (jaFeita()) return 'ja';
          reiniciarEstado();
          var mod = modeloDe(r2), M = mod.M;
          esp = espDe(M);
          var agora = Date.now(), toques = {};
          Object.keys(M).forEach(function (S) {
            Object.keys(M[S]).forEach(function (id) { (toques[S] = toques[S] || {})[id] = tick(esp[S][id], agora); });
          });
          obs = obsDe(lojasLocais(), toques, function (a) { return tick(a, agora); });
          // Tudo daqui vale mais que a nuvem.
          Object.keys(obs).forEach(function (S) {
            Object.keys(obs[S].m).forEach(function (id) { obs[S].m[id][1] = tick(esp[S] && esp[S][id], agora); });
          });
          meta.ate = mod.ate;
        });
      };

      if (!nuvemNova && !nuvemAntiga) return adotarAparelho().then(concluir);   // nuvem vazia: sobe o aparelho
      if (!temLocal) return adotarNuvem().then(concluir);                        // aparelho vazio: desce a nuvem
      if (!chooser) { setState('aguardando-escolha'); return null; }             // site: espera o app decidir
      return chooser().then(function (escolha) {
        return copia('antes-primeira-sync').then(function () {
          return (escolha === 'nuvem' ? adotarNuvem() : adotarAparelho()).then(concluir);
        });
      });
    }).catch(function (e) {
      console.warn('[tmsync] primeira sincronização', e);
      setState(navigator.onLine ? 'erro' : 'offline');
    });
  }

  function onUser(u) {
    user = u;
    parar();
    if (!u) { setState('signedout'); return; }
    if (meta.uid && meta.uid !== u.uid) reiniciarEstado();   // outra conta neste aparelho: recomeça o pareamento
    if (!meta.ini) { primeiraVez(); return; }
    setState('sincronizando');
    listen();
    enviar();
  }

  // ---- Carga do SDK -------------------------------------------------------
  function start() {
    if (started) return; started = true;
    Promise.all([
      import(SDK_BASE + 'firebase-app.js'),
      import(SDK_BASE + 'firebase-auth.js'),
      import(SDK_BASE + 'firebase-firestore.js')
    ]).then(function (mods) {
      var appM = mods[0], authM = mods[1], fsM = mods[2];
      var app = appM.initializeApp(FIREBASE_CONFIG);
      var db;
      try {
        db = fsM.initializeFirestore(app, {
          localCache: fsM.persistentLocalCache({ tabManager: fsM.persistentMultipleTabManager() })
        });
      } catch (e) { db = fsM.getFirestore(app); }
      fb = {
        auth: authM.getAuth(app),
        db: db,
        fns: {
          doc: fsM.doc, collection: fsM.collection, query: fsM.query, where: fsM.where,
          getDocsFromServer: fsM.getDocsFromServer, onSnapshot: fsM.onSnapshot,
          runTransaction: fsM.runTransaction, serverTimestamp: fsM.serverTimestamp,
          deleteField: fsM.deleteField, Timestamp: fsM.Timestamp
        },
        authFns: authM
      };
      authM.onAuthStateChanged(fb.auth, onUser);
    }).catch(function (e) {
      console.warn('[tmsync] SDK indisponível (offline?)', e);
      started = false;
      setState('indisponivel');
    });
  }

  window.addEventListener('online', function () {
    if (!fb) { start(); return; }
    if (pronto()) enviar();
    else if (user && !meta.ini && state !== 'aguardando-escolha' && state !== 'sincronizando') primeiraVez();
  });
  window.addEventListener('offline', function () { if (pronto()) setState('offline'); });
  // Saindo da página: anota já o que mudou (a hora certa de cada edição), se
  // nenhuma outra aba mexeu no estado enquanto isso.
  window.addEventListener('pagehide', function () {
    if (!meta.ini) return;
    try {
      var m = objeto(parse(rawGet(META_KEY), null));
      if (m && m.ver !== meta.ver) return;
      if (observar()) salvarEstado();
    } catch (e) {}
    if (pushTimer && pronto()) { clearTimeout(pushTimer); pushTimer = null; enviar(); }
  });

  var ERROS_PT = {
    'auth/invalid-email': 'E-mail inválido.',
    'auth/missing-password': 'Digita a senha.',
    'auth/weak-password': 'Senha fraca — usa pelo menos 6 caracteres.',
    'auth/email-already-in-use': 'Já existe uma conta com esse e-mail. Usa "Entrar".',
    'auth/user-not-found': 'Conta não encontrada. Confere o e-mail ou usa "Criar conta".',
    'auth/wrong-password': 'Senha incorreta.',
    'auth/invalid-credential': 'E-mail ou senha incorretos.',
    'auth/too-many-requests': 'Muitas tentativas — espera um pouco e tenta de novo.',
    'auth/network-request-failed': 'Sem conexão. Tenta de novo quando a internet voltar.'
  };
  function ptError(e) {
    return (e && e.code && ERROS_PT[e.code]) || 'Não deu certo (' + ((e && e.code) || 'erro') + '). Tenta de novo.';
  }

  // ---- API pública (usada pelo app.html e pelo theme.js) -------------------
  window.TrackerMedSync = {
    state: function () { return state; },
    pendentes: pendentes,
    conectado: function () { return !!(meta.ini && meta.uid); },
    user: function () { return user ? { email: user.email, uid: user.uid } : null; },
    last: function () { return meta.last || null; },
    registerChooser: function (fn) {
      chooser = fn;
      if (user && state === 'aguardando-escolha') primeiraVez();
    },
    login: function (email, senha) {
      if (!fb) return Promise.reject(new Error('Sincronização indisponível sem internet.'));
      return fb.authFns.signInWithEmailAndPassword(fb.auth, email, senha)
        .catch(function (e) { throw new Error(ptError(e)); });
    },
    signup: function (email, senha) {
      if (!fb) return Promise.reject(new Error('Sincronização indisponível sem internet.'));
      return fb.authFns.createUserWithEmailAndPassword(fb.auth, email, senha)
        .catch(function (e) { throw new Error(ptError(e)); });
    },
    logout: function () {
      if (!fb) return Promise.resolve();
      return fb.authFns.signOut(fb.auth);
    },
    syncNow: function () {
      if (!user || !fb) return Promise.resolve();
      if (!meta.ini) return primeiraVez();
      return enviar().then(function () { listen(); });
    },
    // Para conferência (testes e suporte): contagens, sem dados.
    diagnostico: function () {
      var regsN = 0, lojas = Object.keys(esp).length;
      Object.keys(esp).forEach(function (S) { regsN += Object.keys(esp[S]).length; });
      return { versao: 2, ini: !!meta.ini, lojas: lojas, registros: regsN, pendentes: pendentes(), ate: meta.ate || 0, gavetas: Object.keys(meta.tam).length, migradoEm: meta.migradoEm || null };
    }
  };

  // Ao abrir a página: anota o que mudou desde a última vez (ex.: a página
  // anterior fechou antes de enviar).
  if (meta.ini) comTrava(function () { recarregar(); if (observar()) salvarEstado(); }).then(emitPend, function () {});
  start();
})();
