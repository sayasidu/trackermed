/* TrackerMed · cópias de segurança no aparelho (rede de segurança dos dados)
 *
 * Carregado em TODAS as páginas (site e app), antes do sync.js. Faz três coisas:
 *
 * 1. Cópias automáticas. Uma "foto" de todos os dados (as mesmas chaves do
 *    backup por arquivo) uma vez por dia e antes de qualquer operação que
 *    substitui dados: importar backup, recomeçar do zero, primeira
 *    sincronização, primeira abertura da sincronização nova (registro a
 *    registro), trocar o plano em foco, apagar um plano, voltar para uma cópia
 *    e quando a nuvem apaga muita coisa de uma vez neste aparelho.
 *    Ficam no IndexedDB (bem mais espaço que o localStorage), SÓ neste
 *    aparelho: não sincronizam nem gastam a cota da nuvem. Guarda as 14
 *    diárias e as 10 outras mais recentes; cópia idêntica à anterior não repete.
 *
 * 2. Avisos de sumiço. Na sincronização antiga (chave inteira), o sync.js
 *    chamava `avisar(achados)` quando uma versão vinda da nuvem desfazia
 *    registros lançados aqui ('saiu-daqui') ou quando outro aparelho tinha
 *    registros que este ia descartar ('veio-de-outro'). A sincronização nova
 *    junta registro a registro e não descarta nada, então não gera mais esses
 *    avisos; a faixa continua para os que já estavam guardados: "Trazer de
 *    volta" ACRESCENTA o que falta (pelo id) e refaz as alterações desfeitas —
 *    nunca apaga registro nenhum.
 *
 * 3. Tela "Cópias de segurança" (`abrir()`): lista as cópias com o que cada
 *    uma tem e deixa trazer o que falta hoje, voltar tudo para a cópia (o
 *    estado atual vira uma cópia antes) ou baixar o arquivo, no mesmo formato
 *    do backup (dá pra importar na tela Conta do app).
 *
 * Também pede ao navegador armazenamento persistente e mostra uma faixa
 * vermelha quando uma gravação falha (evento `tmsalvar-erro`, disparado pelo
 * sync.js quando o localStorage recusa salvar, ex.: armazenamento cheio).
 *
 * "Registros" são os itens com id das coleções de dados (sessões e revisões do
 * planejamento, feed do histórico, simulados, atividades, tarefas, disciplinas,
 * planos e os dados guardados de cada plano fora de foco) — é por eles que a
 * tela de cópias sabe o que falta hoje.
 */
(function () {
  'use strict';
  if (window.TrackerMedCopias) return;

  var DB_NOME = 'trackermed-copias';
  var DB_VER = 1;
  var MAX_DIARIAS = 14;
  var MAX_OUTRAS = 10;                 // as "antes de..." (somando as de troca de plano)
  var MAX_TROCAS = 4;
  // Chaves sem o prefixo trackermed.: são do aparelho (não sincronizam nem
  // entram no backup).
  var PERSIST_KEY = 'tmcopias.persist';
  var TOAST_KEY = 'tmcopias.toast';    // sessionStorage: aviso pra mostrar depois de recarregar
  var TZ = 'America/Cuiaba';

  // As mesmas chaves do backup por arquivo (app → Conta): tudo que começa com
  // trackermed. e mais as duas chaves antigas, menos o que é só do aparelho.
  var EXTRA = ['planejamento.disponibilidade', 'historicoEstudos'];
  var FORA = { 'trackermed.sync.meta.v1': 1, 'trackermed.app.timer.v1': 1 };
  function chaveDeDados(k) {
    return typeof k === 'string' && !FORA[k] && (k.indexOf('trackermed.') === 0 || EXTRA.indexOf(k) !== -1);
  }

  // Coleções com registros identificáveis (id) e o formato de cada uma.
  //   lista  → [ {id, …}, … ]
  //   grupos → { grupo: [ {id, …}, … ] }   (planejamento: uma lista por semana)
  //   mapa   → { id: {…} }                 (dados guardados de cada plano)
  var COLECOES = {
    'trackermed.plan.v1': 'grupos',
    'historicoEstudos': 'lista',
    'trackermed.simulados.v2': 'lista',
    'trackermed.materiais.v1': 'lista',
    'trackermed.tarefas.v1': 'lista',
    'trackermed.folgas.v1': 'lista',
    'trackermed.disciplinas.v1': 'lista',
    'trackermed.planos.v1': 'lista',
    'trackermed.semestres.v1': 'mapa'
  };

  var MOTIVOS = {
    'diaria': 'Cópia do dia',
    'manual': 'Cópia feita por você',
    'antes-importar': 'Antes de importar um backup',
    'antes-zerar': 'Antes de recomeçar do zero',
    'antes-primeira-sync': 'Antes da primeira sincronização',
    'antes-sync-nova': 'Antes da sincronização nova (registro a registro)',
    'antes-trocar-plano': 'Antes de trocar o plano em foco',
    'antes-apagar-plano': 'Antes de apagar um plano',
    'antes-folga': 'Antes de marcar ou mudar uma folga',
    'antes-nuvem': 'Antes de uma mudança vinda de outro aparelho',
    'antes-restaurar': 'Antes de voltar para uma cópia'
  };

  // ---- Utilidades -----------------------------------------------------------
  function parse(s, f) { try { var v = JSON.parse(s); return v == null ? f : v; } catch (e) { return f; } }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function rnd() { return Math.random().toString(36).slice(2, 8); }
  function hojeCuiaba() {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
    catch (e) { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  }
  function quandoTxt(ts) {
    try {
      var p = {};
      new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(new Date(ts)).forEach(function (x) { p[x.type] = x.value; });
      return (p.weekday || '').replace('.', '') + ', ' + p.day + '/' + p.month + ' às ' + p.hour + ':' + p.minute;
    } catch (e) { return new Date(ts).toLocaleString('pt-BR'); }
  }
  // 'AAAA-MM-DD' ou 'DD/MM/AAAA' → 'DD/MM'
  function diaMes(s) {
    s = String(s || '');
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[3] + '/' + m[2];
    m = s.match(/^(\d{2})\/(\d{2})/);
    return m ? m[1] + '/' + m[2] : '';
  }
  function plural(n, um, varios) { return n + ' ' + (n === 1 ? um : varios); }
  // Hash simples (FNV-1a) só pra não guardar duas cópias idênticas seguidas.
  function hashDados(dados) {
    var h = 0x811c9dc5, ks = Object.keys(dados).sort();
    for (var i = 0; i < ks.length; i++) {
      var s = ks[i] + '\u0000' + dados[ks[i]] + '\u0001';
      for (var j = 0; j < s.length; j++) { h ^= s.charCodeAt(j); h = Math.imul(h, 0x01000193) >>> 0; }
    }
    return h.toString(16) + ':' + ks.length;
  }

  // ---- IndexedDB --------------------------------------------------------------
  // copias: só o resumo de cada cópia (leve, pra listar); dados: o conteúdo.
  var dbP = null;
  function db() {
    if (dbP) return dbP;
    dbP = new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('IndexedDB indisponível')); return; }
      var r;
      try { r = indexedDB.open(DB_NOME, DB_VER); } catch (e) { rej(e); return; }
      r.onupgradeneeded = function () {
        var d = r.result;
        ['copias', 'dados', 'avisos'].forEach(function (n) {
          if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' });
        });
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
      r.onblocked = function () { rej(new Error('IndexedDB bloqueado')); };
    });
    dbP.catch(function () { dbP = null; });
    return dbP;
  }
  // tx(['copias','dados'], 'readwrite', function (stores) { … return req; })
  function tx(nomes, modo, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction(nomes, modo), out, st = {};
        nomes.forEach(function (n) { st[n] = t.objectStore(n); });
        try { out = fn(st); } catch (e) { try { t.abort(); } catch (x) {} rej(e); return; }
        t.oncomplete = function () { res(out && typeof out === 'object' && 'result' in out ? out.result : out); };
        t.onerror = function () { rej(t.error); };
        t.onabort = function () { rej(t.error || new Error('abortado')); };
      });
    });
  }
  function todos(nome) { return tx([nome], 'readonly', function (s) { return s[nome].getAll(); }).then(function (l) { return l || []; }); }
  function um(nome, id) { return tx([nome], 'readonly', function (s) { return s[nome].get(id); }); }
  function gravar(nome, obj) { return tx([nome], 'readwrite', function (s) { s[nome].put(obj); }); }
  function porDataDesc(a, b) { return (b.em || 0) - (a.em || 0); }

  // ---- Registros: o que existe em cada coleção --------------------------------
  // registros(k, texto) → { id: { g: grupo|null, j: json do registro } }
  // (null se a chave não é uma coleção conhecida).
  function registros(k, str) {
    var tipo = COLECOES[k];
    if (!tipo) return null;
    var out = {};
    if (str == null || str === '') return out;
    var v = parse(str, null);
    if (!v || typeof v !== 'object') return out;
    if (tipo === 'lista') {
      if (!Array.isArray(v)) return out;
      for (var i = 0; i < v.length; i++) {
        var r = v[i];
        if (r && typeof r === 'object' && r.id != null && r.id !== '') out[String(r.id)] = { g: null, j: JSON.stringify(r) };
      }
    } else if (tipo === 'grupos') {
      if (Array.isArray(v)) return out;
      for (var g in v) {
        if (!Object.prototype.hasOwnProperty.call(v, g) || !Array.isArray(v[g])) continue;
        for (var j = 0; j < v[g].length; j++) {
          var b = v[g][j];
          if (b && typeof b === 'object' && b.id != null && b.id !== '') out[String(b.id)] = { g: g, j: JSON.stringify(b) };
        }
      }
    } else {
      if (Array.isArray(v)) return out;
      for (var p in v) {
        if (Object.prototype.hasOwnProperty.call(v, p) && v[p] != null) out[p] = { g: null, j: JSON.stringify(v[p]) };
      }
    }
    return out;
  }
  // mudancas(k, antes, depois) → [{ id, del }] dos registros criados, alterados
  // ou apagados entre dois valores da mesma chave.
  function mudancas(k, antes, depois) {
    if (!COLECOES[k] || antes === depois) return [];
    var a = registros(k, antes) || {}, d = registros(k, depois) || {}, out = [];
    for (var id in d) { if (!a[id] || a[id].j !== d[id].j) out.push({ id: id, del: false }); }
    for (var id2 in a) { if (!d[id2]) out.push({ id: id2, del: true }); }
    return out;
  }
  // Põe registros no valor atual de uma coleção, pelo id. Os que faltam entram;
  // os de modo 'mudou' voltam a ser como estavam (substitui só aquele registro).
  // Nunca apaga registro nenhum. Devolve { texto, n }.
  function repor(k, atual, itens) {
    var tipo = COLECOES[k];
    var v = parse(atual, null);
    if (tipo === 'lista') { if (!Array.isArray(v)) v = []; }
    else if (!v || typeof v !== 'object' || Array.isArray(v)) v = {};
    var n = 0;
    var acha = function (id) {
      if (tipo === 'lista') {
        for (var i = 0; i < v.length; i++) if (v[i] && String(v[i].id) === id) return { arr: v, i: i };
      } else if (tipo === 'grupos') {
        for (var g in v) {
          if (!Array.isArray(v[g])) continue;
          for (var j = 0; j < v[g].length; j++) if (v[g][j] && String(v[g][j].id) === id) return { arr: v[g], i: j, g: g };
        }
      } else if (Object.prototype.hasOwnProperty.call(v, id)) return { mapa: true };
      return null;
    };
    itens.forEach(function (it) {
      var obj = parse(it.j, null);
      if (obj == null) return;
      var onde = acha(it.id);
      if (onde && it.m !== 'mudou') return;                     // já existe: nada a fazer
      if (onde && JSON.stringify(onde.mapa ? v[it.id] : onde.arr[onde.i]) === it.j) return;
      if (tipo === 'mapa') { v[it.id] = obj; n++; return; }
      if (onde && (tipo === 'lista' || onde.g === (it.g || onde.g))) { onde.arr[onde.i] = obj; n++; return; }
      if (onde) onde.arr.splice(onde.i, 1);                    // mudou de semana: tira da antiga
      if (tipo === 'lista') v.push(obj);
      else { var g2 = it.g || '_'; if (!Array.isArray(v[g2])) v[g2] = []; v[g2].push(obj); }
      n++;
    });
    return { texto: JSON.stringify(v), n: n };
  }

  // ---- Descrição dos registros (pros avisos e pra tela de cópias) -------------
  function contexto(dados) {
    var get = function (k) { return dados ? dados[k] : localStorage.getItem(k); };
    var disc = {}, planos = {};
    (parse(get('trackermed.disciplinas.v1'), []) || []).forEach(function (d) { if (d && d.id) disc[d.id] = d.nome; });
    var snaps = parse(get('trackermed.semestres.v1'), {}) || {};
    Object.keys(snaps).forEach(function (pid) {
      (parse(snaps[pid] && snaps[pid].disciplinas, []) || []).forEach(function (d) { if (d && d.id && !disc[d.id]) disc[d.id] = d.nome; });
    });
    (parse(get('trackermed.planos.v1'), []) || []).forEach(function (p) { if (p && p.id) planos[p.id] = p.nome; });
    return { disc: disc, planos: planos };
  }
  var TIPO_SIM = { simulado: 'simulado', prova: 'prova', teste: 'teste', questoes: 'bloco de questões', diagnostico: 'simulado diagnóstico' };
  function descrever(k, j, ctx, id) {
    var o = typeof j === 'string' ? parse(j, {}) : (j || {});
    ctx = ctx || contexto();
    var cont = function (c) { return c ? ' (' + c + ')' : ''; };
    if (k === 'trackermed.plan.v1') {
      var mat = (o.discId && ctx.disc[o.discId]) || o.matNome || o.materia || 'sem matéria';
      var min = o.minutosFeitos || o.minutos || 0;
      var rev = o.tipo === 'revisao' || o.revisao;
      return (rev ? 'revisão de ' : 'sessão de ') + mat + cont(o.conteudo) + (o.data ? ' · ' + diaMes(o.data) : '') + (min ? ' · ' + min + ' min' : '');
    }
    if (k === 'historicoEstudos') {
      return (o.scheduled ? 'revisão agendada de ' : 'estudo de ') + (o.materia || 'sem matéria') + cont(o.conteudo) + (o.data ? ' · ' + diaMes(o.data) : '');
    }
    if (k === 'trackermed.simulados.v2') {
      var t = TIPO_SIM[o.tipo] || 'simulado';
      return t + (o.materia || o.nome ? ' de ' + (o.materia || o.nome) : '') + (o.questoes ? ' · ' + (o.acertos || 0) + '/' + o.questoes : '') + (o.data ? ' · ' + diaMes(o.data) : '');
    }
    if (k === 'trackermed.materiais.v1') return 'atividade ' + (o.nome || 'sem nome');
    if (k === 'trackermed.folgas.v1') return (o.tipo === 'folga' ? 'folga' : 'férias') + ' · ' + diaMes(o.ini) + (o.fim && o.fim !== o.ini ? ' a ' + diaMes(o.fim) : '');
    if (k === 'trackermed.tarefas.v1') return 'tarefa "' + (o.texto || '') + '"' + (o.data ? ' · ' + diaMes(o.data) : '');
    if (k === 'trackermed.disciplinas.v1') return 'disciplina ' + (o.nome || 'sem nome');
    if (k === 'trackermed.planos.v1') return 'plano ' + (o.nome || 'sem nome');
    if (k === 'trackermed.semestres.v1') return 'dados guardados do plano ' + ((id && ctx.planos[id]) || 'removido');
    return 'registro';
  }
  function descreverItem(it, ctx) {
    var d = descrever(it.k, it.j, ctx, it.id);
    return it.m === 'mudou' ? d + ' (como estava aqui)' : d;
  }

  // ---- Captura e resumo -----------------------------------------------------
  function capturar() {
    var dados = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (chaveDeDados(k)) dados[k] = localStorage.getItem(k);
    }
    return dados;
  }
  function blocosTodos(dados) {
    var out = [];
    var juntar = function (str) {
      var p = parse(str, {}) || {};
      if (Array.isArray(p)) return;
      Object.keys(p).forEach(function (g) { if (Array.isArray(p[g])) out = out.concat(p[g]); });
    };
    juntar(dados['trackermed.plan.v1']);
    var snaps = parse(dados['trackermed.semestres.v1'], {}) || {};
    Object.keys(snaps).forEach(function (pid) { if (snaps[pid]) juntar(snaps[pid].plan); });
    return out.filter(Boolean);
  }
  function lista(str) { var v = parse(str, []); return Array.isArray(v) ? v : []; }
  function resumo(dados) {
    var blocos = blocosTodos(dados);
    var sessoes = blocos.filter(function (b) { return !(b.tipo === 'revisao' || b.revisao) && (b.feito || (b.minutosFeitos || 0) > 0); }).length;
    var revisoes = lista(dados.historicoEstudos).filter(function (r) { return r && r.scheduled; }).length;
    var sims = lista(dados['trackermed.simulados.v2']).filter(function (s) { return s && s.status !== 'agendado' && s.status !== 'cancelado'; }).length;
    var disc = lista(dados['trackermed.disciplinas.v1']).length;
    var snaps = parse(dados['trackermed.semestres.v1'], {}) || {};
    Object.keys(snaps).forEach(function (pid) { disc += lista(snaps[pid] && snaps[pid].disciplinas).length; });
    var tarefas = lista(dados['trackermed.tarefas.v1']).length;
    return { sessoes: sessoes, revisoes: revisoes, simulados: sims, disciplinas: disc, tarefas: tarefas, chaves: Object.keys(dados).length };
  }
  function resumoTxt(r) {
    if (!r) return '';
    var p = [plural(r.sessoes, 'sessão', 'sessões'), plural(r.revisoes, 'revisão', 'revisões')];
    if (r.simulados) p.push(plural(r.simulados, 'simulado ou bloco de questões', 'simulados e blocos de questões'));
    if (r.disciplinas) p.push(plural(r.disciplinas, 'disciplina', 'disciplinas'));
    if (r.tarefas) p.push(plural(r.tarefas, 'tarefa', 'tarefas'));
    return p.join(' · ');
  }

  // ---- Cópias ------------------------------------------------------------------
  function listar() {
    return todos('copias').then(function (l) { return l.sort(porDataDesc); }).catch(function () { return []; });
  }
  function dadosDe(id) { return um('dados', id).then(function (r) { return r ? r.dados : null; }); }
  function podar() {
    return listar().then(function (l) {
      // Trocar de plano pode acontecer várias vezes por dia: dessas, ficam só
      // as 4 mais recentes, pra não empurrar pra fora as outras "antes de...".
      var diarias = 0, outras = 0, trocas = 0, fora = [];
      l.forEach(function (c) {
        if (c.motivo === 'diaria') { if (++diarias > MAX_DIARIAS) fora.push(c.id); }
        else if (c.motivo === 'antes-trocar-plano' && ++trocas > MAX_TROCAS) fora.push(c.id);
        else if (++outras > MAX_OUTRAS) fora.push(c.id);
      });
      if (!fora.length) return;
      return tx(['copias', 'dados'], 'readwrite', function (s) {
        fora.forEach(function (id) { s.copias['delete'](id); s.dados['delete'](id); });
      });
    });
  }
  // salvar(motivo, { dados }) → Promise(cópia | null). A captura é feita na
  // hora, de forma síncrona (o que vale é o estado deste instante); só a
  // gravação no IndexedDB é assíncrona.
  function salvar(motivo, opts) {
    opts = opts || {};
    var dados;
    try { dados = opts.dados || capturar(); } catch (e) { return Promise.resolve(null); }
    if (!Object.keys(dados).length) return Promise.resolve(null);
    var c = {
      id: 'c-' + Date.now() + '-' + rnd(), em: Date.now(), motivo: MOTIVOS[motivo] ? motivo : 'manual',
      dia: hojeCuiaba(), resumo: resumo(dados), hash: hashDados(dados)
    };
    return listar().then(function (l) {
      // Trocar de plano várias vezes seguidas não enche a lista com cópias
      // iguais; as outras "antes de..." ficam sempre, pra dizer o que houve.
      if (c.motivo === 'antes-trocar-plano' && l[0] && l[0].hash === c.hash) return l[0];
      return tx(['copias', 'dados'], 'readwrite', function (s) {
        s.copias.put(c);
        s.dados.put({ id: c.id, dados: dados });
      }).then(podar).then(function () { return c; });
    }).catch(function (e) { console.warn('[tmcopias] não salvou a cópia', e); return null; });
  }
  // Espera a cópia (no máximo ms) antes de seguir — pra quem vai recarregar a
  // página logo depois não cortar a gravação no meio.
  function salvarEsperando(motivo, ms) {
    var p = salvar(motivo);
    return new Promise(function (res) {
      var t = setTimeout(function () { res(null); }, ms || 2000);
      p.then(function (c) { clearTimeout(t); res(c); }, function () { clearTimeout(t); res(null); });
    });
  }
  // Confere no próprio IndexedDB (e não numa marca no localStorage): se o
  // navegador apagou as cópias, a do dia é refeita.
  function copiaDoDia() {
    var hoje = hojeCuiaba();
    listar().then(function (l) {
      if (l.some(function (c) { return c.motivo === 'diaria' && c.dia === hoje; })) return;
      return salvar('diaria');
    }).catch(function () {});
  }

  // Ids que existem hoje em qualquer lugar (inclui os planos fora de foco, pra
  // não duplicar uma sessão que só mudou de gaveta ao trocar de plano).
  function idsAtuais(k) {
    var ids = registros(k, localStorage.getItem(k)) || {};
    if (k === 'trackermed.plan.v1' || k === 'trackermed.disciplinas.v1') {
      var campo = k === 'trackermed.plan.v1' ? 'plan' : 'disciplinas';
      var snaps = parse(localStorage.getItem('trackermed.semestres.v1'), {}) || {};
      Object.keys(snaps).forEach(function (pid) {
        var r = registros(k, snaps[pid] && snaps[pid][campo]) || {};
        Object.keys(r).forEach(function (id) { if (!ids[id]) ids[id] = r[id]; });
      });
    }
    if (k === 'trackermed.semestres.v1') {
      var foco = localStorage.getItem('trackermed.semestreAtivo.v1');
      if (foco && !ids[foco]) ids[foco] = { g: null, j: '' };
    }
    return ids;
  }
  // Um item de aviso já está resolvido? (o registro voltou, ou já está como
  // estava aqui)
  function jaEsta(it, cache) {
    if (!cache[it.k]) cache[it.k] = idsAtuais(it.k);
    var r = cache[it.k][it.id];
    if (!r) return false;
    return it.m !== 'mudou' || r.j === it.j;
  }
  // O que a cópia tem e hoje não existe mais.
  function faltando(dados) {
    var out = [];
    Object.keys(COLECOES).forEach(function (k) {
      if (!dados || dados[k] == null) return;
      var antes = registros(k, dados[k]) || {};
      var agora = idsAtuais(k);
      Object.keys(antes).forEach(function (id) {
        if (!agora[id]) out.push({ k: k, id: id, g: antes[id].g, j: antes[id].j });
      });
    });
    return out;
  }
  // Repõe registros nas chaves atuais. Passa pelo localStorage normal, então o
  // sync.js manda pra nuvem e pros outros aparelhos. Devolve quantos entraram.
  function acrescentar(itens) {
    var porChave = {}, total = 0;
    itens.forEach(function (it) { if (COLECOES[it.k]) (porChave[it.k] = porChave[it.k] || []).push(it); });
    Object.keys(porChave).forEach(function (k) {
      var r = repor(k, localStorage.getItem(k), porChave[k]);
      if (r.n) { localStorage.setItem(k, r.texto); total += r.n; }
    });
    return total;
  }
  function voltarTudo(dados) {
    return salvarEsperando('antes-restaurar').then(function () {
      Object.keys(capturar()).forEach(function (k) { if (dados[k] == null) localStorage.removeItem(k); });
      Object.keys(dados).forEach(function (k) {
        if (chaveDeDados(k) && typeof dados[k] === 'string' && localStorage.getItem(k) !== dados[k]) localStorage.setItem(k, dados[k]);
      });
    });
  }
  function baixar(c, dados) {
    var payload = { app: 'trackermed', versao: 1, exportadoEm: new Date(c.em).toISOString(), origem: 'copia-de-seguranca', dados: dados };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    var hora = quandoTxt(c.em).slice(-5).replace(':', 'h');
    a.href = URL.createObjectURL(blob);
    a.download = 'trackermed-copia-' + (c.dia || hojeCuiaba()) + '-' + hora + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---- Avisos de sumiço -------------------------------------------------------
  // achados: [{ tipo: 'saiu-daqui'|'veio-de-outro', k, id, g, j, m? }], com
  // opts.antes = { chave: valor local antes da troca } quando houver.
  // Uma mesma troca costuma chegar em partes (uma por chave): o que chega em
  // até 10 minutos entra no mesmo aviso, com uma cópia só (a do começo).
  var JUNTA_MS = 10 * 60e3;
  var filaAvisos = Promise.resolve();
  function avisar(achados, opts) {
    if (!achados || !achados.length) return Promise.resolve(null);
    opts = opts || {};
    // Foto de tudo como estava aqui antes da troca, tirada agora (com o valor
    // local anterior das chaves que a nuvem acabou de substituir).
    var dados = capturar();
    if (opts.antes) Object.keys(opts.antes).forEach(function (k) { if (typeof opts.antes[k] === 'string') dados[k] = opts.antes[k]; });
    var p = filaAvisos.then(function () { return registrarAviso(achados, dados); });
    filaAvisos = p.catch(function () {});
    return p;
  }
  function registrarAviso(achados, dados) {
    var porTipo = {};
    achados.forEach(function (a) {
      (porTipo[a.tipo] = porTipo[a.tipo] || []).push({ k: a.k, id: a.id, g: a.g, j: a.j, m: a.m === 'mudou' ? 'mudou' : 'faltou' });
    });
    var tipos = Object.keys(porTipo);
    return todos('avisos').then(function (l) {
      var agora = Date.now();
      var recente = {};
      l.filter(function (a) { return !a.resolvido && agora - a.em < JUNTA_MS; }).sort(porDataDesc).forEach(function (a) {
        if (!recente[a.tipo]) recente[a.tipo] = a;
      });
      var precisaCopia = tipos.some(function (t) { return !recente[t]; });
      return (precisaCopia ? salvar('antes-nuvem', { dados: dados }) : Promise.resolve(null)).then(function (c) {
        return Promise.all(tipos.map(function (tipo) {
          var av = recente[tipo];
          if (av) {
            var tem = {};
            av.itens.forEach(function (it) { tem[it.k + '|' + it.id] = 1; });
            porTipo[tipo].forEach(function (it) { if (!tem[it.k + '|' + it.id]) { tem[it.k + '|' + it.id] = 1; av.itens.push(it); } });
          } else {
            av = { id: 'a-' + agora + '-' + rnd(), em: agora, tipo: tipo, itens: porTipo[tipo], copiaId: c ? c.id : null, resolvido: false };
          }
          return gravar('avisos', av).then(function () { return av; });
        }));
      });
    }).then(function (l) { mostrarFaixa(); return l; }).catch(function (e) { console.warn('[tmcopias] aviso', e); return null; });
  }
  // Avisos ainda abertos, já sem os itens que voltaram sozinhos (a
  // sincronização trouxe de volta, ou foi resolvido no outro aparelho).
  function avisos() {
    return todos('avisos').then(function (l) {
      var abertos = l.filter(function (a) { return !a.resolvido; }).sort(porDataDesc);
      var cache = {}, muda = [];
      abertos.forEach(function (a) {
        var antes = a.itens.length;
        a.itens = a.itens.filter(function (it) { return !jaEsta(it, cache); });
        if (!a.itens.length) { a.resolvido = true; a.resolvidoComo = 'voltou-sozinho'; a.resolvidoEm = Date.now(); }
        if (a.itens.length !== antes) muda.push(gravar('avisos', a));
      });
      return Promise.all(muda).then(function () { return abertos.filter(function (a) { return !a.resolvido; }); });
    }).catch(function () { return []; });
  }
  function resolverAviso(av, como) {
    av.resolvido = true;
    av.resolvidoComo = como;
    av.resolvidoEm = Date.now();
    return gravar('avisos', av);
  }
  function trazerDeVolta(av) {
    var n = acrescentar(av.itens);
    return resolverAviso(av, 'trazido').then(function () { return n; }, function () { return n; });
  }

  // ---- Interface: estilos -----------------------------------------------------
  var CSS = ''
    + '.tmc-faixa{position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:600;width:min(560px,calc(100% - 20px));max-height:calc(100vh - 24px);overflow-y:auto;background:var(--surface,#fff);color:var(--text,#2B0F26);border:1px solid var(--border,#EFDBDD);border-left:5px solid #F4A72F;border-radius:14px;box-shadow:0 14px 40px rgba(43,15,38,.22);padding:14px 40px 14px 16px;font:500 13px/1.5 "Inter Tight",-apple-system,sans-serif;text-align:left}'
    + '.tmc-faixa.erro{border-left-color:#FF5B5B}'
    + '.tmc-faixa b{font-weight:700}'
    + '.tmc-acoes{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}'
    + '.tmc-btn{appearance:none;border:1px solid var(--border,#EFDBDD);background:transparent;color:inherit;border-radius:10px;padding:8px 12px;font:600 12.5px "Inter Tight",-apple-system,sans-serif;cursor:pointer;min-height:38px}'
    + '.tmc-btn:hover{border-color:#C2255C}'
    + '.tmc-btn.forte{background:linear-gradient(135deg,#C2255C,#9B5DE5);border-color:transparent;color:#fff}'
    + '.tmc-btn.perigo{color:#C0392B;border-color:rgba(192,57,43,.35)}'
    + '[data-theme="dark"] .tmc-btn.perigo{color:#FF8A80;border-color:rgba(255,138,128,.4)}'
    + '.tmc-btn[disabled]{opacity:.55;cursor:default}'
    + '.tmc-x{position:absolute;top:6px;right:8px;border:none;background:none;color:inherit;opacity:.6;font-size:22px;line-height:1;cursor:pointer;padding:6px 8px}'
    + '.tmc-itens{margin:6px 0 0;padding-left:18px}'
    + '.tmc-itens li{margin:2px 0}'
    + '.tmc-back{position:fixed;inset:0;z-index:610;background:rgba(43,15,38,.45);display:flex;align-items:flex-start;justify-content:center;padding:5vh 12px 24px;overflow-y:auto}'
    + '[data-theme="dark"] .tmc-back{background:rgba(0,0,0,.65)}'
    + '.tmc-modal{position:relative;width:560px;max-width:100%;background:var(--surface,#fff);color:var(--text,#2B0F26);border-radius:18px;padding:24px 22px 20px;box-shadow:0 24px 60px rgba(43,15,38,.3);font:500 13.5px/1.5 "Inter Tight",-apple-system,sans-serif;text-align:left}'
    + '.tmc-modal h2{font:500 26px/1.15 Fraunces,Georgia,serif;letter-spacing:-.02em;margin:2px 0 6px}'
    + '.tmc-modal h2 i{color:#C2255C}'
    + '[data-theme="dark"] .tmc-modal h2 i{color:#FFB8D2}'
    + '.tmc-kicker{font-size:10.5px;letter-spacing:.16em;text-transform:uppercase;font-weight:700;color:var(--text-mute,#7E6577)}'
    + '.tmc-sub{color:var(--text-soft,#56304A);font-size:13px;margin:0 0 8px}'
    + '.tmc-card{border:1px solid var(--border,#EFDBDD);border-radius:12px;padding:12px 14px;margin-top:10px}'
    + '.tmc-card.aviso{border-left:4px solid #F4A72F}'
    + '.tmc-quando{font-weight:700}'
    + '.tmc-motivo{color:var(--text-mute,#7E6577);font-size:12px}'
    + '.tmc-res{font-size:12.5px;color:var(--text-soft,#56304A);margin-top:2px}'
    + '.tmc-msg{font-size:12.5px;margin-top:10px;color:var(--text-soft,#56304A)}'
    + '.tmc-vazio{color:var(--text-mute,#7E6577);font-style:italic;padding:10px 0}'
    + '.tmc-pe{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;margin-top:16px;font-size:12px;color:var(--text-mute,#7E6577)}'
    + '.tmc-toast{position:fixed;left:50%;bottom:90px;transform:translateX(-50%);z-index:620;background:#2B0F26;color:#FAF0EE;border-radius:12px;padding:10px 16px;font:600 13px "Inter Tight",-apple-system,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25);max-width:calc(100% - 24px)}'
    + '@media (max-width:600px){.tmc-modal{padding:20px 16px 16px}.tmc-modal h2{font-size:22px}.tmc-acoes .tmc-btn{flex:1 1 auto}}';
  function garantirCSS() {
    if (document.getElementById('tmc-css')) return;
    var st = document.createElement('style');
    st.id = 'tmc-css';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }
  function toast(msg) {
    if (window.TrackerMedUI && window.TrackerMedUI.toast) { window.TrackerMedUI.toast(msg, { tipo: 'ok', ms: 5500 }); return; }
    garantirCSS();
    var t = document.createElement('div');
    t.className = 'tmc-toast';
    t.setAttribute('role', 'status');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 5500);
  }
  function recarregarCom(msg) {
    try { sessionStorage.setItem(TOAST_KEY, msg); } catch (e) {}
    try { location.reload(); } catch (e) {}
  }
  function msgVoltou(n) {
    return n ? 'Pronto: o que faltava voltou pro TrackerMed.' : 'Esses itens já estavam aqui.';
  }
  // O que mostrar de uma lista de itens: o registro do conteúdo de uma sessão
  // (feed do Histórico, ligado por blocoId) some da lista quando a própria
  // sessão está nela — pra quem lê, é uma coisa só. Trazer de volta leva os dois.
  function visiveis(itens) {
    var sessoes = {};
    itens.forEach(function (it) { if (it.k === 'trackermed.plan.v1') sessoes[it.id] = 1; });
    return itens.filter(function (it) {
      if (it.k !== 'historicoEstudos') return true;
      var o = parse(it.j, {}) || {};
      return o.scheduled || !o.blocoId || !sessoes[o.blocoId];
    });
  }
  function listaItensHTML(itens, max) {
    max = max || 6;
    var ctx = contexto();
    itens = visiveis(itens);
    var h = itens.slice(0, max).map(function (it) { return '<li>' + esc(descreverItem(it, ctx)) + '</li>'; }).join('');
    if (itens.length > max) h += '<li>e mais ' + (itens.length - max) + '</li>';
    return '<ul class="tmc-itens">' + h + '</ul>';
  }
  function textoAviso(av) {
    var n = visiveis(av.itens).length;
    if (av.tipo === 'veio-de-outro') {
      return '<b>Outro aparelho lançou ' + plural(n, 'item que não está', 'itens que não estão') + ' neste.</b> Trazer pra cá junta os dois lados.';
    }
    var mudou = visiveis(av.itens).filter(function (it) { return it.m === 'mudou'; }).length;
    if (!mudou) return '<b>A sincronização tirou deste aparelho ' + plural(n, 'item lançado', 'itens lançados') + ' aqui.</b> Se não foi você que apagou em outro aparelho, traga de volta.';
    return '<b>A sincronização desfez ' + plural(n, 'coisa feita', 'coisas feitas') + ' neste aparelho.</b> Se não foi você que mudou em outro aparelho, traga de volta.';
  }

  // ---- Interface: faixa de aviso ----------------------------------------------
  var faixaEl = null;
  function fecharFaixa() { if (faixaEl) { faixaEl.remove(); faixaEl = null; } }
  function mostrarFaixa() {
    if (!document.body) return;
    avisos().then(function (abertos) {
      fecharFaixa();
      if (!abertos.length) return;
      var av = abertos[0];
      garantirCSS();
      faixaEl = document.createElement('div');
      faixaEl.className = 'tmc-faixa';
      faixaEl.setAttribute('role', 'alert');
      faixaEl.innerHTML = '<button type="button" class="tmc-x" data-fechar aria-label="Fechar">×</button>'
        + textoAviso(av) + listaItensHTML(av.itens, 3)
        + (abertos.length > 1 ? '<div class="tmc-msg">E mais ' + plural(abertos.length - 1, 'aviso', 'avisos') + ' na tela de cópias.</div>' : '')
        + '<div class="tmc-acoes">'
        + '<button type="button" class="tmc-btn forte" data-trazer>' + (av.tipo === 'veio-de-outro' ? 'Trazer pra cá' : 'Trazer de volta') + '</button>'
        + '<button type="button" class="tmc-btn" data-ver>Ver detalhes</button>'
        + '<button type="button" class="tmc-btn" data-dispensar>Dispensar</button>'
        + '</div>';
      faixaEl.addEventListener('click', function (e) {
        var t = e.target.closest ? e.target.closest('button') : null;
        if (!t) return;
        if (t.hasAttribute('data-fechar')) fecharFaixa();
        else if (t.hasAttribute('data-ver')) { fecharFaixa(); abrir(); }
        else if (t.hasAttribute('data-dispensar')) {
          if (!confirm('Dispensar o aviso sem trazer os itens de volta?\n\nSe mudar de ideia, a cópia de antes da troca continua na tela Cópias de segurança.')) return;
          resolverAviso(av, 'dispensado').then(mostrarFaixa);
        } else if (t.hasAttribute('data-trazer')) {
          t.disabled = true;
          trazerDeVolta(av).then(function (n) { recarregarCom(msgVoltou(n)); });
        }
      });
      document.body.appendChild(faixaEl);
    });
  }

  // ---- Interface: faixa de "não salvou" ---------------------------------------
  var erroEl = null;
  function faixaErroSalvar() {
    if (erroEl || !document.body) return;
    garantirCSS();
    erroEl = document.createElement('div');
    erroEl.className = 'tmc-faixa erro';
    erroEl.setAttribute('role', 'alert');
    erroEl.innerHTML = '<button type="button" class="tmc-x" data-fechar aria-label="Fechar">×</button>'
      + '<b>Não consegui salvar sua última alteração.</b> O navegador recusou a gravação (quase sempre é falta de espaço). '
      + 'O que você acabou de fazer pode não ter ficado guardado: baixe uma cópia dos seus dados antes de continuar.'
      + '<div class="tmc-acoes"><button type="button" class="tmc-btn forte" data-ver>Abrir cópias de segurança</button></div>';
    erroEl.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('button') : null;
      if (!t) return;
      erroEl.remove();
      erroEl = null;
      if (t.hasAttribute('data-ver')) abrir();
    });
    document.body.appendChild(erroEl);
  }
  window.addEventListener('tmsalvar-erro', faixaErroSalvar);
  // Chegou dado da nuvem com o aviso aberto: confere se os itens já voltaram.
  window.addEventListener('tmsync', function (e) { if (faixaEl && e.detail && e.detail.applied) mostrarFaixa(); });

  // ---- Interface: tela "Cópias de segurança" -----------------------------------
  var modalEl = null, anterior = null;
  function escFecha(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecharModal(); } }
  function fecharModal() {
    if (!modalEl) return;
    modalEl.remove();
    modalEl = null;
    document.removeEventListener('keydown', escFecha, true);
    if (anterior && anterior.focus) { try { anterior.focus(); } catch (e) {} }
  }
  function abrir() {
    garantirCSS();
    fecharModal();
    try { if (document.body) document.body.classList.remove('tm-drawer-open'); } catch (e) {}
    anterior = document.activeElement;
    modalEl = document.createElement('div');
    modalEl.className = 'tmc-back';
    modalEl.innerHTML = '<div class="tmc-modal" role="dialog" aria-modal="true" aria-label="Cópias de segurança">'
      + '<button type="button" class="tmc-x" data-fechar aria-label="Fechar">×</button>'
      + '<div class="tmc-kicker">Seus dados</div><h2>Cópias de <i>segurança</i></h2>'
      + '<p class="tmc-sub">Fotos automáticas de tudo o que você registrou, guardadas só neste aparelho: uma por dia e outra antes de qualquer coisa que substitui dados. Ficam as ' + MAX_DIARIAS + ' diárias e as ' + MAX_OUTRAS + ' outras mais recentes.</p>'
      + '<div data-corpo><div class="tmc-vazio">Carregando…</div></div>'
      + '<div class="tmc-pe"><span>Pra guardar fora do aparelho, use <b>Baixar</b>.</span><button type="button" class="tmc-btn" data-agora>Fazer uma cópia agora</button></div>'
      + '</div>';
    modalEl.addEventListener('mousedown', function (e) { if (e.target === modalEl) fecharModal(); });
    modalEl.addEventListener('click', aoClicarModal);
    document.addEventListener('keydown', escFecha, true);
    document.body.appendChild(modalEl);
    desenharModal();
  }
  var copiasCache = [], avisosCache = [];
  function desenharModal() {
    if (!modalEl) return;
    Promise.all([listar(), avisos()]).then(function (r) {
      copiasCache = r[0]; avisosCache = r[1];
      if (!modalEl) return;
      var h = '';
      avisosCache.forEach(function (av) {
        h += '<div class="tmc-card aviso" data-aviso="' + esc(av.id) + '">'
          + '<div class="tmc-motivo">Aviso de ' + esc(quandoTxt(av.em)) + '</div>'
          + '<div>' + textoAviso(av) + '</div>' + listaItensHTML(av.itens, 8)
          + '<div class="tmc-acoes"><button type="button" class="tmc-btn forte" data-trazer-aviso>' + (av.tipo === 'veio-de-outro' ? 'Trazer pra cá' : 'Trazer de volta') + '</button>'
          + '<button type="button" class="tmc-btn" data-dispensar-aviso>Dispensar</button></div></div>';
      });
      if (!copiasCache.length) {
        h += '<div class="tmc-vazio">Ainda não há cópias neste aparelho. A primeira é feita sozinha hoje, ou toque em "Fazer uma cópia agora".</div>';
      }
      copiasCache.forEach(function (c) {
        h += '<div class="tmc-card" data-copia="' + esc(c.id) + '">'
          + '<div class="tmc-quando">' + esc(quandoTxt(c.em)) + '</div>'
          + '<div class="tmc-motivo">' + esc(MOTIVOS[c.motivo] || 'Cópia') + '</div>'
          + '<div class="tmc-res">' + esc(resumoTxt(c.resumo)) + '</div>'
          + '<div class="tmc-acoes">'
          + '<button type="button" class="tmc-btn" data-faltam>Trazer o que falta hoje</button>'
          + '<button type="button" class="tmc-btn perigo" data-voltar>Voltar tudo pra esta cópia</button>'
          + '<button type="button" class="tmc-btn" data-baixar>Baixar</button>'
          + '</div><div data-msg></div></div>';
      });
      modalEl.querySelector('[data-corpo]').innerHTML = h;
    });
  }
  function aoClicarModal(e) {
    var t = e.target.closest ? e.target.closest('button') : null;
    if (!t || !modalEl) return;
    if (t.hasAttribute('data-fechar')) { fecharModal(); return; }
    if (t.hasAttribute('data-agora')) {
      t.disabled = true;
      salvar('manual').then(function (c) { t.disabled = false; toast(c ? 'Cópia feita.' : 'Não deu pra fazer a cópia neste navegador.'); desenharModal(); });
      return;
    }
    var cardAv = t.closest('[data-aviso]');
    if (cardAv) {
      var av = avisosCache.filter(function (a) { return a.id === cardAv.getAttribute('data-aviso'); })[0];
      if (!av) return;
      if (t.hasAttribute('data-dispensar-aviso')) { resolverAviso(av, 'dispensado').then(function () { desenharModal(); mostrarFaixa(); }); return; }
      if (t.hasAttribute('data-trazer-aviso')) {
        t.disabled = true;
        trazerDeVolta(av).then(function (n) { recarregarCom(msgVoltou(n)); });
      }
      return;
    }
    var card = t.closest('[data-copia]');
    if (!card) return;
    var c = copiasCache.filter(function (x) { return x.id === card.getAttribute('data-copia'); })[0];
    if (!c) return;
    var msg = card.querySelector('[data-msg]');
    if (t.hasAttribute('data-confirma-faltam')) {
      t.disabled = true;
      var itens = msg.__itens || [];
      salvarEsperando('antes-restaurar').then(function () { recarregarCom(msgVoltou(acrescentar(itens))); });
      return;
    }
    t.disabled = true;
    dadosDe(c.id).then(function (dados) {
      t.disabled = false;
      if (!dados) { msg.innerHTML = '<div class="tmc-msg">Não consegui abrir essa cópia neste navegador.</div>'; return; }
      if (t.hasAttribute('data-baixar')) { baixar(c, dados); return; }
      if (t.hasAttribute('data-faltam')) {
        var itens = faltando(dados);
        if (!itens.length) { msg.innerHTML = '<div class="tmc-msg">Nada faltando: tudo o que essa cópia tem já está aqui.</div>'; return; }
        var nv = visiveis(itens).length;
        msg.innerHTML = '<div class="tmc-msg"><b>' + plural(nv, 'item dessa cópia não está', 'itens dessa cópia não estão') + ' aqui hoje:</b>' + listaItensHTML(itens, 10)
          + 'Trazer só acrescenta; nada do que existe hoje é apagado. Se algum deles foi apagado de propósito, é só apagar de novo depois.'
          + '<div class="tmc-acoes"><button type="button" class="tmc-btn forte" data-confirma-faltam>Trazer ' + (nv === 1 ? 'esse item' : 'esses ' + nv + ' itens') + '</button></div></div>';
        msg.__itens = itens;
        return;
      }
      if (t.hasAttribute('data-voltar')) {
        var S = window.TrackerMedSync;
        var conta = S && S.user ? S.user() : null;
        if (!confirm('Voltar todos os dados para a cópia de ' + quandoTxt(c.em) + '?\n\nO que foi lançado depois dela sai daqui. Antes, o estado de agora vira uma cópia nesta mesma tela, então dá pra desfazer.'
          + (conta ? '\n\nCom a conta conectada, os outros aparelhos também voltam para esta cópia.' : ''))) return;
        t.disabled = true;
        voltarTudo(dados).then(function () {
          var fim = function () { recarregarCom('Pronto: seus dados voltaram para a cópia de ' + quandoTxt(c.em) + '.'); };
          if (conta && S.syncNow) S.syncNow().catch(function () {}).then(fim); else fim();
        });
      }
    }, function () { t.disabled = false; msg.innerHTML = '<div class="tmc-msg">Não consegui abrir essa cópia neste navegador.</div>'; });
  }

  // ---- Início -----------------------------------------------------------------
  function pedirPersistencia() {
    // Pede ao navegador pra não apagar os dados do site quando faltar espaço.
    // No máximo uma vez a cada 30 dias (o Firefox pergunta à pessoa).
    try {
      if (!navigator.storage || !navigator.storage.persist || !navigator.storage.persisted) return;
      var ult = +(localStorage.getItem(PERSIST_KEY) || 0);
      if (Date.now() - ult < 30 * 864e5) return;
      navigator.storage.persisted().then(function (p) {
        if (p) return true;
        try { localStorage.setItem(PERSIST_KEY, String(Date.now())); } catch (e) {}
        return navigator.storage.persist();
      }).catch(function () {});
    } catch (e) {}
  }
  function iniciar() {
    try {
      var msg = sessionStorage.getItem(TOAST_KEY);
      if (msg) { sessionStorage.removeItem(TOAST_KEY); setTimeout(function () { toast(msg); }, 400); }
    } catch (e) {}
    pedirPersistencia();
    setTimeout(copiaDoDia, 2500);
    setTimeout(mostrarFaixa, 1200);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();

  window.TrackerMedCopias = {
    salvar: salvar,
    salvarEsperando: salvarEsperando,
    listar: listar,
    dadosDe: dadosDe,
    abrir: abrir,
    avisar: avisar,
    avisos: avisos,
    mostrarAvisos: mostrarFaixa,
    registros: registros,
    mudancas: mudancas,
    idsAtuais: idsAtuais,
    descrever: descrever,
    capturar: capturar,
    resumo: resumo,
    resumoTxt: resumoTxt,
    faltando: faltando,
    acrescentar: acrescentar,
    chaveDeDados: chaveDeDados,
    COLECOES: COLECOES
  };
})();
