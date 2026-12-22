/* TrackerMed · sincronização na nuvem (Firebase Auth + Firestore)
 *
 * Carregado em TODAS as páginas (site e app). Depois que o aluno entra na conta
 * (o login fica na tela Conta do app — app.html#/sync), este script mantém as
 * chaves trackermed.* do localStorage espelhadas em
 * users/{uid}/kv/{chave} no Firestore, em cada aparelho logado.
 *
 * Como funciona:
 * - Intercepta localStorage.setItem/removeItem: qualquer gravação das páginas
 *   marca a chave como "suja" e agenda um envio (debounce). Nenhuma página
 *   precisou mudar por causa disso.
 * - Cada chave vira um documento {v, del, up}: valor bruto, tombstone de
 *   remoção e timestamp da última alteração. Conflito entre aparelhos é
 *   resolvido chave a chave: o timestamp maior vence (last-write-wins).
 * - Um listener em tempo real aplica no aparelho o que chegar mais novo da
 *   nuvem (evento 'tmsync' avisa a interface para re-renderizar).
 * - Primeiro login num aparelho com dados dos dois lados: o app pergunta se
 *   traz os da nuvem ou envia os do aparelho — nunca sobrescreve sem
 *   perguntar. (Nas páginas do site não há como perguntar; a sincronização só
 *   ativa depois dessa escolha, feita uma única vez no app.)
 * - Offline: o cache local do Firestore enfileira as gravações e envia quando
 *   a conexão voltar.
 * - Rede de segurança (com o copias.js): cada envio leva um id de versão (vid)
 *   e a linhagem das versões em que se baseou (base). Este aparelho anota, por
 *   registro (sessão, revisão, simulado…), o que lançou ou alterou e ainda não
 *   viu confirmado por outro aparelho (meta.pend). Se chega da nuvem uma versão
 *   que desfaz isso sem ter partido da nossa, ou se a nuvem vai perder registros
 *   de outro aparelho, o copias.js guarda uma cópia e mostra o aviso "Trazer de
 *   volta". A regra de quem vence continua a mesma (a etapa 2 troca por uma
 *   junção registro a registro).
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

  var META_KEY = 'trackermed.sync.meta.v1';
  // Chaves que NÃO sincronizam: estado do cronômetro em andamento (é do
  // aparelho), tema e filtros de lista (preferências do aparelho) e o próprio meta.
  var EXCLUDE = { 'trackermed.app.timer.v1': 1, 'trackermed.theme.v1': 1,
    'trackermed.planos.filtro.v1': 1, 'trackermed.disciplinas.filtro.v1': 1 };
  EXCLUDE[META_KEY] = 1;
  // historicoEstudos (sessões e revisões) não tem o prefixo trackermed.,
  // mas é dado de estudo — sincroniza, entra no backup e no reset.
  var EXTRA_KEYS = { 'planejamento.disponibilidade': 1, 'historicoEstudos': 1 };

  function tracked(k) {
    return typeof k === 'string' && !EXCLUDE[k] &&
      (k.indexOf('trackermed.') === 0 || EXTRA_KEYS[k] === 1);
  }

  // Acesso "cru" ao storage, por baixo do patch (evita loop ao aplicar remoto).
  var _set = Storage.prototype.setItem;
  var _del = Storage.prototype.removeItem;
  function rawGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function rawSet(k, v) {
    try { _set.call(localStorage, k, v); return true; } catch (e) { falhaAoSalvar(k, e); return false; }
  }
  function rawDel(k) { try { _del.call(localStorage, k); } catch (e) {} }
  // O navegador recusou gravar (quase sempre: armazenamento cheio). Antes isso
  // passava em silêncio; agora o copias.js mostra uma faixa vermelha.
  function falhaAoSalvar(k, e) {
    console.warn('[tmsync] não salvou', k, e);
    try { window.dispatchEvent(new CustomEvent('tmsalvar-erro', { detail: { chave: k, erro: (e && e.name) || 'erro' } })); } catch (x) {}
  }

  var PEND_MAX_MS = 7 * 864e5;         // esquece pendências de registro com mais de 7 dias
  var MAX_VIDS = 30;                   // versões enviadas daqui que este aparelho lembra
  var MAX_BASE = 10;                   // tamanho da linhagem gravada em cada documento

  function normMeta(m) {
    m = m && typeof m === 'object' ? m : {};
    if (!m.keys) m.keys = {};          // chave -> up da última versão confirmada (enviada ou aplicada)
    if (!m.local) m.local = {};        // chave -> ts da última mudança feita neste aparelho
    if (!m.pend) m.pend = {};          // chave -> { id: { t, d?, v? } } registros mudados aqui, sem confirmação de outro aparelho
    if (!m.linha) m.linha = {};        // chave -> [vid da versão que este aparelho tem, e as anteriores]
    if (!m.vids) m.vids = {};          // chave -> [vids enviados daqui, do mais antigo pro mais novo]
    if (!m.vistos) m.vistos = {};      // chave -> [vids de outros aparelhos já vistos]
    return m;
  }
  function loadMeta() {
    try { return normMeta(JSON.parse(rawGet(META_KEY))); } catch (e) { return normMeta({}); }
  }
  function saveMeta() { rawSet(META_KEY, JSON.stringify(meta)); }
  var meta = loadMeta();

  var fb = null;                       // {auth, db, fns} depois do SDK carregar
  var user = null;
  var state = 'carregando';            // carregando|indisponivel|signedout|aguardando-escolha|sincronizando|ok|offline|erro
  var dirty = {};                      // chave -> ts (mudanças locais pendentes)
  var pushTimer = null;
  var applying = false;                // aplicando dados remotos (não marcar sujo)
  var chooser = null;                  // registrado pelo app: () => Promise<'nuvem'|'aparelho'>
  var unsubSnap = null;
  var started = false;

  function emit(extra) {
    var d = { state: state, email: user ? user.email : null, last: meta.last || null, pendentes: pendentes() };
    if (extra) for (var k in extra) d[k] = extra[k];
    try { window.dispatchEvent(new CustomEvent('tmsync', { detail: d })); } catch (e) {}
  }
  function setState(s, extra) { state = s; emit(extra); }
  // Quantas alterações deste aparelho ainda não chegaram à nuvem (por registro
  // quando dá pra saber; senão, uma por chave).
  function pendentes() {
    if (!meta.initialized) return 0;
    var n = 0;
    Object.keys(meta.local).forEach(function (k) {
      if (!tracked(k)) return;
      var ok = meta.keys[k] || 0;
      if ((meta.local[k] || 0) <= ok) return;
      var p = meta.pend[k], c = 0;
      if (p) Object.keys(p).forEach(function (id) { if (p[id] && (p[id].t || 0) > ok) c++; });
      n += c || 1;
    });
    return n;
  }
  // Evento leve só pro status (não faz as páginas redesenharem).
  function emitPend() {
    try { window.dispatchEvent(new CustomEvent('tmsync-pendentes', { detail: { state: state, pendentes: pendentes() } })); } catch (e) {}
  }

  // ---- Rastreio de mudanças locais ----------------------------------------
  // Guarda o valor de antes de cada gravação, pra saber quais registros mudaram.
  Storage.prototype.setItem = function (k, v) {
    var meu = this === window.localStorage && !applying && tracked(k);
    var antes = meu ? rawGet(k) : null;
    try { _set.apply(this, arguments); }
    catch (e) { if (this === window.localStorage) falhaAoSalvar(k, e); throw e; }
    if (meu) note(k, antes, String(v));
  };
  Storage.prototype.removeItem = function (k) {
    var meu = this === window.localStorage && !applying && tracked(k);
    var antes = meu ? rawGet(k) : null;
    _del.apply(this, arguments);
    if (meu) note(k, antes, null);
  };
  window.addEventListener('storage', function (e) {
    if (!e || !e.key || applying) return;
    // Outra aba deste aparelho mexeu no meta: usa o dela (é um só por aparelho).
    if (e.key === META_KEY) { meta = loadMeta(); return; }
    if (tracked(e.key)) note(e.key, e.oldValue, e.newValue);
  });

  var pendAviso = null;
  function note(k, antes, depois) {
    var ts = Date.now();
    dirty[k] = ts;
    meta.local[k] = ts;
    if (meta.initialized) marcarPend(k, antes, depois, ts);
    saveMeta();
    schedulePush();
    // Avisa a interface (status no Perfil) sem disparar re-render das páginas.
    if (!pendAviso) pendAviso = setTimeout(function () { pendAviso = null; emitPend(); }, 400);
  }
  // Anota, registro a registro, o que mudou aqui (só nas coleções com id).
  function marcarPend(k, antes, depois, ts) {
    var C = window.TrackerMedCopias;
    if (!C || !C.mudancas || antes === depois) return;
    var mud;
    try { mud = C.mudancas(k, antes, depois); } catch (e) { return; }
    if (!mud.length) return;
    var p = meta.pend[k] || (meta.pend[k] = {});
    mud.forEach(function (m) { p[m.id] = m.del ? { t: ts, d: 1 } : { t: ts }; });
  }
  function podarPend() {
    var limite = Date.now() - PEND_MAX_MS;
    Object.keys(meta.pend).forEach(function (k) {
      var p = meta.pend[k];
      Object.keys(p).forEach(function (id) { if (!p[id] || (p[id].t || 0) < limite) delete p[id]; });
      if (!Object.keys(p).length) delete meta.pend[k];
    });
  }
  function lembrar(mapa, k, vid, max) {
    var l = mapa[k] || (mapa[k] = []);
    if (l.indexOf(vid) === -1) l.push(vid);
    if (l.length > max) l.splice(0, l.length - max);
  }
  function schedulePush() {
    if (!user || !fb || !meta.initialized) return;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(pushDirty, PUSH_DEBOUNCE_MS);
  }

  // ---- Envio / aplicação --------------------------------------------------
  function docRefFor(k) { return fb.fns.doc(fb.db, 'users', user.uid, 'kv', k); }

  function novoVid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function pushKey(k, ts) {
    var v = rawGet(k);
    var vid = novoVid();
    var base = (meta.linha[k] || []).slice(0, MAX_BASE);
    var data = { up: ts || meta.local[k] || Date.now(), vid: vid, base: base };
    if (v == null) { data.del = true; data.v = null; }
    else { data.del = false; data.v = v; }
    // A versão deste aparelho passa a ser esta (mesmo antes da confirmação:
    // offline, a gravação fica na fila do Firestore).
    meta.linha[k] = [vid].concat(base).slice(0, MAX_BASE);
    lembrar(meta.vids, k, vid, MAX_VIDS);
    var p = meta.pend[k];
    if (p) Object.keys(p).forEach(function (id) { if (!p[id].v) p[id].v = vid; });
    saveMeta();
    return fb.fns.setDoc(docRefFor(k), data).then(function () {
      if (!(meta.keys[k] > data.up)) meta.keys[k] = data.up;
      // Só sai da fila se não houve mudança nova enquanto este envio subia.
      if (dirty[k] != null && dirty[k] <= data.up) delete dirty[k];
      meta.last = Date.now();
      saveMeta();
      emitPend();
    });
  }

  function pushDirty() {
    if (!user || !fb || !meta.initialized) return Promise.resolve();
    var keys = Object.keys(dirty);
    if (!keys.length) return Promise.resolve();
    setState('sincronizando');
    return Promise.all(keys.map(function (k) { return pushKey(k, dirty[k]); }))
      .then(function () { setState('ok'); })
      .catch(function (e) { console.warn('[tmsync] envio falhou', e); setState(navigator.onLine ? 'erro' : 'offline'); });
  }

  // ---- Rede de segurança: o que uma versão remota desfaz -------------------
  var lote = [], loteAntes = {};
  function daqui(k, vid) { return !!vid && (meta.vids[k] || []).indexOf(vid) !== -1; }
  function visto(k, vid) {
    return !!vid && (daqui(k, vid) || (meta.vistos[k] || []).indexOf(vid) !== -1 || (meta.linha[k] || []).indexOf(vid) !== -1);
  }
  // A versão remota partiu de uma versão nossa que já levava o registro
  // (enviado em `v`)? Então o outro aparelho viu o registro e o que fez com
  // ele foi de propósito.
  function partiuDaNossa(k, base, v) {
    if (!v || !base || !base.length) return false;
    var l = meta.vids[k] || [];
    var iV = l.indexOf(v), melhor = -1;
    for (var i = 0; i < base.length; i++) { var j = l.indexOf(base[i]); if (j > melhor) melhor = j; }
    if (melhor === -1) return false;
    return iV === -1 || melhor >= iV;
  }
  // Vai aplicar a versão remota por cima da local: o que lançamos ou alteramos
  // aqui e a versão remota não tem (sem ter partido da nossa) vira aviso.
  function conferirDaqui(k, data, antes) {
    var p = meta.pend[k];
    delete meta.pend[k];
    var C = window.TrackerMedCopias;
    if (!p || !C || !C.registros || antes == null) return;
    var local, remoto;
    try { local = C.registros(k, antes) || {}; remoto = data.del ? {} : (C.registros(k, data.v) || {}); } catch (e) { return; }
    var achou = 0;
    Object.keys(p).forEach(function (id) {
      var e = p[id], r = local[id];
      if (!e || e.d || !r) return;                           // apagado aqui, ou já não existe
      if (remoto[id] && remoto[id].j === r.j) return;        // a nuvem tem igual
      if (partiuDaNossa(k, data.base, e.v)) return;          // o outro aparelho viu e mudou de propósito
      lote.push({ tipo: 'saiu-daqui', k: k, id: id, g: r.g, j: r.j, m: remoto[id] ? 'mudou' : 'faltou' });
      achou++;
    });
    if (achou && !(k in loteAntes)) loteAntes[k] = antes;
  }
  // A versão local vai ficar por cima da remota: registros que só a remota tem
  // (e não foram apagados aqui) vêm de outro aparelho — vira aviso.
  function conferirOutro(k, data) {
    var C = window.TrackerMedCopias;
    if (!C || !C.registros || !C.idsAtuais || data.del) return;
    var remoto, aqui;
    try { remoto = C.registros(k, data.v) || {}; aqui = C.idsAtuais(k); } catch (e) { return; }
    var p = meta.pend[k] || {};
    Object.keys(remoto).forEach(function (id) {
      if (aqui[id] || (p[id] && p[id].d)) return;
      lote.push({ tipo: 'veio-de-outro', k: k, id: id, g: remoto[id].g, j: remoto[id].j });
    });
  }
  function avisarLote() {
    if (!lote.length) return;
    var achados = lote, antes = loteAntes;
    lote = []; loteAntes = {};
    // Um mesmo registro aparece uma vez só por aviso.
    var vistoId = {}, unicos = [];
    achados.forEach(function (a) { var c = a.tipo + '|' + a.k + '|' + a.id; if (!vistoId[c]) { vistoId[c] = 1; unicos.push(a); } });
    var C = window.TrackerMedCopias;
    if (C && C.avisar) C.avisar(unicos, { antes: antes });
  }

  function applyRemote(k, data) {
    if (!tracked(k) || !data) return false;
    if (data.__local) return false;         // gravação nossa ainda na fila (não é da nuvem)
    var known = meta.keys[k] || 0;
    var localTs = meta.local[k] || 0;
    var up = data.up || 0;
    if (daqui(k, data.vid)) {               // eco de um envio deste aparelho
      if (up > known) { meta.keys[k] = up; saveMeta(); }
      return false;
    }
    if (up <= known) {                      // já temos essa versão (ou uma mais nova)
      // Versão mais velha que chegou atrasada (ex.: fila de um aparelho que
      // estava offline): a nuvem regrediu. Avisa o que só ela tem e reenvia a
      // nossa, que é a mais nova.
      if (up < known && data.vid && !visto(k, data.vid)) {
        lembrar(meta.vistos, k, data.vid, MAX_VIDS);
        conferirOutro(k, data);
        dirty[k] = Math.max(localTs, known);
        saveMeta();
        schedulePush();
      }
      return false;
    }
    if (localTs > up) {                     // local é mais novo: local vence, envia
      if (data.vid) lembrar(meta.vistos, k, data.vid, MAX_VIDS);
      conferirOutro(k, data);
      dirty[k] = localTs;
      saveMeta();
      schedulePush();
      return false;
    }
    var antes = rawGet(k);
    conferirDaqui(k, data, antes);
    applying = true;
    try {
      if (data.del) rawDel(k); else rawSet(k, data.v == null ? '' : data.v);
    } finally { applying = false; }
    meta.keys[k] = up;
    meta.local[k] = up;
    if (data.vid) {
      meta.linha[k] = [data.vid].concat(Array.isArray(data.base) ? data.base : []).slice(0, MAX_BASE);
      lembrar(meta.vistos, k, data.vid, MAX_VIDS);
    } else delete meta.linha[k];
    delete dirty[k];
    meta.last = Date.now();
    saveMeta();
    return true;
  }

  function listen() {
    if (unsubSnap) { unsubSnap(); unsubSnap = null; }
    var col = fb.fns.collection(fb.db, 'users', user.uid, 'kv');
    unsubSnap = fb.fns.onSnapshot(col, function (snap) {
      var applied = 0;
      snap.docChanges().forEach(function (ch) {
        if (ch.type === 'removed') return;
        if (ch.doc.metadata && ch.doc.metadata.hasPendingWrites) return; // eco local
        if (applyRemote(ch.doc.id, ch.doc.data())) applied++;
      });
      if (applied > 0) { setState('ok', { applied: applied }); }
      avisarLote();
    }, function (err) {
      console.warn('[tmsync] listener', err);
      setState(navigator.onLine ? 'erro' : 'offline');
    });
  }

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

  function fetchCloud() {
    var col = fb.fns.collection(fb.db, 'users', user.uid, 'kv');
    return fb.fns.getDocs(col).then(function (snap) {
      var docs = {};
      snap.forEach(function (d) {
        var x = d.data();
        // Com cache local, a leitura mostra nossas gravações ainda na fila
        // como se já estivessem na nuvem: marca pra não confundir com remoto.
        if (x && d.metadata && d.metadata.hasPendingWrites) x.__local = true;
        docs[d.id] = x;
      });
      return docs;
    });
  }

  // Sincronização completa: mescla nuvem × aparelho chave a chave (mais novo vence).
  function fullSync() {
    setState('sincronizando');
    return fetchCloud().then(function (cloud) {
      var ops = [];
      var seen = {};
      var applied = 0, fila = {};
      Object.keys(cloud).forEach(function (k) {
        seen[k] = 1;
        if (applyRemote(k, cloud[k])) applied++;
        var localTs = meta.local[k] || 0;
        // Gravação nossa feita numa página anterior, ainda na fila do
        // Firestore: ela sobe sozinha; só falta saber quando a nuvem confirmar.
        if (cloud[k].__local) { if (tracked(k)) fila[k] = cloud[k].up || 0; }
        else if (localTs > (cloud[k].up || 0)) ops.push(pushKey(k, localTs));
      });
      avisarLote();
      if (applied > 0) emit({ applied: applied });
      if (Object.keys(fila).length && fb.fns.waitForPendingWrites) {
        fb.fns.waitForPendingWrites(fb.db).then(function () {
          Object.keys(fila).forEach(function (k) { if (!(meta.keys[k] >= fila[k])) meta.keys[k] = fila[k]; });
          saveMeta();
          emitPend();
          if (state === 'sincronizando' || state === 'offline') setState('ok');
        }).catch(function () {});
      }
      localTrackedKeys().forEach(function (k) {
        if (!seen[k] && !(meta.keys[k] > 0)) ops.push(pushKey(k)); // só existe aqui: envia
        else if (!seen[k] && meta.keys[k] > 0) {
          // existia na nuvem e sumiu de lá — remoção remota já tratada por tombstone;
          // sem tombstone (doc apagado à mão), mantém o local e reenvia.
          ops.push(pushKey(k));
        }
      });
      return Promise.all(ops);
    }).then(function () {
      meta.last = Date.now();
      saveMeta();
      setState('ok');
    }).catch(function (e) {
      console.warn('[tmsync] fullSync', e);
      setState(navigator.onLine ? 'erro' : 'offline');
      throw e;
    });
  }

  // ---- Primeiro login neste aparelho --------------------------------------
  function firstSync() {
    setState('sincronizando');
    return fetchCloud().then(function (cloud) {
      var cloudKeys = Object.keys(cloud).filter(function (k) { return !cloud[k].del; });
      var localKeys = localTrackedKeys();

      function adoptCloud() {
        applying = true;
        try {
          localKeys.forEach(function (k) { if (!cloud[k]) rawDel(k); });
        } finally { applying = false; }
        meta.keys = {}; meta.local = {}; meta.pend = {}; meta.linha = {}; meta.vids = {}; meta.vistos = {}; dirty = {};
        Object.keys(cloud).forEach(function (k) { delete cloud[k].__local; applyRemote(k, cloud[k]); });
        lote = []; loteAntes = {};          // escolha consciente: nada a avisar
        return Promise.resolve();
      }
      function adoptDevice() {
        var now = Date.now();
        var ops = localKeys.map(function (k) { meta.local[k] = now; return pushKey(k, now); });
        cloudKeys.forEach(function (k) {
          if (localKeys.indexOf(k) === -1) ops.push(fb.fns.setDoc(docRefFor(k), { del: true, v: null, up: now }));
        });
        return Promise.all(ops);
      }
      function finish() {
        meta.uid = user.uid;
        meta.initialized = true;
        meta.last = Date.now();
        saveMeta();
        setState('ok', { applied: 1 });
        listen();
      }

      // Antes de qualquer lado substituir o outro, uma cópia deste aparelho.
      function copiaAntes() {
        var C = window.TrackerMedCopias;
        return C && C.salvarEsperando && localKeys.length ? C.salvarEsperando('antes-primeira-sync') : Promise.resolve();
      }

      if (!cloudKeys.length) return adoptDevice().then(finish);   // nuvem vazia: sobe o aparelho
      if (!localKeys.length) return adoptCloud().then(finish);    // aparelho vazio: desce a nuvem
      if (!chooser) { setState('aguardando-escolha'); return null; } // site: espera o app decidir
      return chooser().then(function (escolha) {
        return copiaAntes().then(function () {
          return (escolha === 'nuvem' ? adoptCloud() : adoptDevice()).then(finish);
        });
      });
    }).catch(function (e) {
      console.warn('[tmsync] firstSync', e);
      setState(navigator.onLine ? 'erro' : 'offline');
    });
  }

  function onUser(u) {
    user = u;
    if (unsubSnap) { unsubSnap(); unsubSnap = null; }
    if (!u) { setState('signedout'); return; }
    if (meta.uid && meta.uid !== u.uid) {
      // Conta diferente da última usada neste aparelho: recomeça o pareamento.
      meta = normMeta({});
      saveMeta();
    }
    if (!meta.initialized || meta.uid !== u.uid) { firstSync(); return; }
    fullSync().then(listen).catch(function () { listen(); });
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
          doc: fsM.doc, collection: fsM.collection, setDoc: fsM.setDoc,
          getDocs: fsM.getDocs, onSnapshot: fsM.onSnapshot,
          waitForPendingWrites: fsM.waitForPendingWrites
        },
        authFns: authM
      };
      authM.onAuthStateChanged(fb.auth, onUser);
    }).catch(function (e) {
      console.warn('[tmsync] SDK indisponível (offline?)', e);
      setState('indisponivel');
    });
  }

  window.addEventListener('online', function () { if (user && fb && meta.initialized) fullSync().catch(function () {}); });
  window.addEventListener('pagehide', function () { if (pushTimer) { clearTimeout(pushTimer); pushDirty(); } });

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

  // ---- API pública (usada pelo app.html) ----------------------------------
  window.TrackerMedSync = {
    state: function () { return state; },
    pendentes: pendentes,
    conectado: function () { return !!(meta.initialized && meta.uid); },
    user: function () { return user ? { email: user.email, uid: user.uid } : null; },
    last: function () { return meta.last || null; },
    registerChooser: function (fn) {
      chooser = fn;
      if (user && state === 'aguardando-escolha') firstSync();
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
      if (!meta.initialized) return firstSync();
      return pushDirty().then(fullSync);
    }
  };

  podarPend();
  start();
})();
