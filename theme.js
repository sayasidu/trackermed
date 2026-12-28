(function () {
  const KEY = 'trackermed.theme.v1';
  const root = document.documentElement;

  function getStored() {
    try { return localStorage.getItem(KEY); } catch { return null; }
  }
  function store(v) {
    try { localStorage.setItem(KEY, v); } catch {}
  }
  function systemPref() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function apply(theme) {
    if (theme === 'dark') root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');
    document.querySelectorAll('.theme-toggle').forEach(btn => {
      const ico = btn.querySelector('.ico');
      const lbl = btn.querySelector('.lbl');
      if (ico) ico.textContent = theme === 'dark' ? '☀' : '☾';
      if (lbl) lbl.textContent = theme === 'dark' ? 'Claro' : 'Escuro';
      btn.setAttribute('aria-label', theme === 'dark' ? 'Mudar para tema claro' : 'Mudar para tema escuro');
    });
  }
  function current() {
    return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }
  function toggle() {
    const next = current() === 'dark' ? 'light' : 'dark';
    store(next);
    apply(next);
  }
  // 'light' | 'dark' fixam a escolha; 'auto' volta a seguir o sistema.
  function mode() { const v = getStored(); return v === 'dark' || v === 'light' ? v : 'auto'; }
  function setMode(m) {
    if (m === 'dark' || m === 'light') { store(m); apply(m); return; }
    try { localStorage.removeItem(KEY); } catch {}
    apply(systemPref());
  }

  // Apply on load
  const initial = getStored() || systemPref();
  apply(initial);

  // Wire up toggles after DOM ready
  function wire() {
    document.querySelectorAll('.theme-toggle').forEach(btn => {
      if (btn.dataset.themeWired) return;
      btn.dataset.themeWired = '1';
      btn.addEventListener('click', toggle);
    });
    apply(current());
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wire);
  } else {
    wire();
  }

  // React to system theme changes when user hasn't picked
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => { if (!getStored()) apply(systemPref()); };
    if (mq.addEventListener) mq.addEventListener('change', listener);
    else if (mq.addListener) mq.addListener(listener);
  }

  // ---- Motor de contexto: planos ativos + plano em foco -----------------
  // Até 3 planos podem ficar ATIVOS ao mesmo tempo. O plano "em foco" é aquele
  // cujos dados estão nas chaves vivas — é ele que as abas Disciplinas,
  // Planejamento e Revisões mostram/editam. Os outros planos ativos ficam
  // guardados em snapshots (trackermed.semestres.v1) e continuam aparecendo no
  // Planejamento geral e no Histórico (que reúnem TODOS os planos, com filtro).
  // Ativar um plano NÃO substitui os já ativos — ele é apenas somado ao conjunto
  // (respeitando o limite de 3). Este chip na barra lateral lista os planos
  // ativos, deixa trocar qual está em edição e desativar cada um.
  var PLANOS_KEY = 'trackermed.planos.v1';
  var FOCO_KEY   = 'trackermed.semestreAtivo.v1';  // id do plano em foco (chaves vivas)
  var ATIVOS_KEY = 'trackermed.planosAtivos.v1';   // conjunto (até 3) de ids ativos
  var SNAP_KEY   = 'trackermed.semestres.v1';      // snapshots dos planos fora de foco
  var MAX_ATIVOS = 3;
  // Espelho de LIVE_KEYS em planos.html — manter em sincronia.
  var LIVE_KEYS = {
    disciplinas: 'trackermed.disciplinas.v1',
    plan:        'trackermed.plan.v1',
    periodo:     'trackermed.planner.periodo.v1',
    rotina:      'trackermed.planner.rotina.v1',
    disp:        'planejamento.disponibilidade',
    excluidas:   'trackermed.planner.excluidas.v1',
    plannerHist: 'trackermed.planner.historico.v1',
    pend:        'trackermed.planner.pendDispensados.v1'
  };

  function escTxt(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function jparse(s, f) { try { var v = JSON.parse(s); return v == null ? f : v; } catch (e) { return f; } }

  function ctxPlanos() { return jparse(lsGet(PLANOS_KEY), []); }
  function ctxFocusId() { return lsGet(FOCO_KEY) || null; }
  function setFocusPtr(id) { if (id) lsSet(FOCO_KEY, id); else lsDel(FOCO_KEY); }
  function ctxSnapStore() { return jparse(lsGet(SNAP_KEY), {}); }
  function ctxSnapSave(o) { lsSet(SNAP_KEY, JSON.stringify(o)); }
  function ctxSnapshotLive() {
    var s = {};
    for (var k in LIVE_KEYS) { var v = lsGet(LIVE_KEYS[k]); if (v != null) s[k] = v; }
    return s;
  }
  function ctxRestoreLive(snap) {
    for (var k in LIVE_KEYS) {
      var key = LIVE_KEYS[k];
      if (snap && snap[k] != null) lsSet(key, snap[k]); else lsDel(key);
    }
  }
  // Snapshot de um plano: chaves vivas se for o foco, senão o snapshot arquivado.
  function ctxSnapshotOf(id) { return id === ctxFocusId() ? ctxSnapshotLive() : (ctxSnapStore()[id] || null); }

  // Ids ativos: lê planosAtivos.v1; se ausente, deriva do foco. Sempre inclui o
  // foco. Descarta ids que não existem mais. Limita a MAX_ATIVOS.
  function ctxActiveIds() {
    var planos = ctxPlanos(), valid = {};
    for (var i = 0; i < planos.length; i++) { if (planos[i] && planos[i].id) valid[planos[i].id] = 1; }
    var arr = jparse(lsGet(ATIVOS_KEY), null);
    if (!Array.isArray(arr)) { var f0 = ctxFocusId(); arr = f0 ? [f0] : []; }
    var f = ctxFocusId();
    if (f && valid[f] && arr.indexOf(f) === -1) arr.unshift(f);
    var seen = {}, out = [];
    for (var j = 0; j < arr.length; j++) { var id = arr[j]; if (valid[id] && !seen[id]) { seen[id] = 1; out.push(id); } }
    return out.length > MAX_ATIVOS ? out.slice(0, MAX_ATIVOS) : out;
  }
  function ctxSetActiveIds(arr) { lsSet(ATIVOS_KEY, JSON.stringify(arr.slice(0, MAX_ATIVOS))); }
  function ctxActivePlanos() {
    var byId = {}, planos = ctxPlanos();
    for (var i = 0; i < planos.length; i++) { if (planos[i] && planos[i].id) byId[planos[i].id] = planos[i]; }
    return ctxActiveIds().map(function (id) { return byId[id]; }).filter(Boolean);
  }
  function ctxIsActive(id) { return ctxActiveIds().indexOf(id) !== -1; }

  // Cópia de segurança antes de trocar o plano em foco (copias.js): a foto é
  // tirada na hora; quem recarrega a página depois espera a gravação terminar.
  var ctxCopiaP = null;
  function ctxCopiaAntes() {
    var C = window.TrackerMedCopias;
    if (C && C.salvarEsperando) ctxCopiaP = C.salvarEsperando('antes-trocar-plano', 2000);
  }
  function ctxRecarregar() {
    var p = ctxCopiaP || Promise.resolve();
    ctxCopiaP = null;
    p.then(function () { try { location.reload(); } catch (e) { renderContextIndicator(); } });
  }

  // Troca o plano em foco: arquiva as chaves vivas do atual e restaura o alvo.
  function ctxSetFocus(id) {
    var cur = ctxFocusId();
    if (cur === id) { renderContextIndicator(); return; }
    ctxCopiaAntes();
    var store = ctxSnapStore();
    if (cur) store[cur] = ctxSnapshotLive();
    if (id) { ctxRestoreLive(store[id] || null); if (store[id]) delete store[id]; }
    else ctxRestoreLive(null);
    ctxSnapSave(store);
    setFocusPtr(id);
    // Colocar em foco um plano concluído (ou semestre fechado) o reabre.
    if (id) {
      var planos = ctxPlanos(), mud = false;
      for (var i = 0; i < planos.length; i++) {
        if (planos[i] && planos[i].id === id && ctxIsConcluido(planos[i])) {
          planos[i] = ctxSemConclusao(planos[i]);
          mud = true;
        }
      }
      if (mud) lsSet(PLANOS_KEY, JSON.stringify(planos));
    }
    renderContextIndicator();
  }

  // ---- Conclusão de planos ------------------------------------------------
  // Um plano concluído carrega { concluido: true, concluidoEm: 'YYYY-MM-DD' }.
  // Semestres também ganham status 'fechado' + fechadoEm (formato antigo, que
  // continua valendo como "concluído"). Concluir NÃO apaga nada: o plano sai do
  // conjunto de ativos, os dados dele (disciplinas, planejamento…) ficam no
  // snapshot e ele segue aparecendo no Histórico e no calendário geral.
  function ctxIsConcluido(p) { return !!(p && (p.concluido || p.status === 'fechado')); }
  function ctxConcluidoEm(p) { return p ? (p.concluidoEm || p.fechadoEm || null) : null; }
  function ctxSemConclusao(p) {
    var n = Object.assign({}, p);
    delete n.concluido; delete n.concluidoEm; delete n.fechadoEm;
    if (n.tipo === 'semestre' || n.status === 'fechado') n.status = 'aberto';
    return n;
  }
  function ctxPatchPlano(id, fn) {
    var hit = false;
    var planos = ctxPlanos().map(function (p) {
      if (!p || p.id !== id) return p;
      hit = true;
      return fn(p);
    });
    if (hit) lsSet(PLANOS_KEY, JSON.stringify(planos));
    return hit;
  }
  // Marca como concluído (data opcional, padrão hoje) e tira dos ativos.
  function ctxConcluir(id, dataKey) {
    var quando = /^\d{4}-\d{2}-\d{2}$/.test(String(dataKey || '')) ? dataKey : tzTodayKey();
    var ok = ctxPatchPlano(id, function (p) {
      var n = Object.assign({}, p, { concluido: true, concluidoEm: quando });
      if (n.tipo === 'semestre') { n.status = 'fechado'; n.fechadoEm = quando; }
      return n;
    });
    if (ok) ctxDeactivate(id);
    return ok;
  }
  // Desfaz a conclusão (não ativa o plano — quem chama decide).
  function ctxReabrir(id) {
    var ok = ctxPatchPlano(id, ctxSemConclusao);
    if (ok) renderContextIndicator();
    return ok;
  }

  // Ativa um plano: soma ao conjunto (sem substituir os já ativos) e passa o
  // foco pra ele. Retorna {ok:false, reason:'limit'} se já houver MAX_ATIVOS.
  function ctxActivate(id) {
    var ids = ctxActiveIds();
    if (ids.indexOf(id) !== -1) { ctxSetFocus(id); return { ok: true, already: true }; }
    if (ids.length >= MAX_ATIVOS) return { ok: false, reason: 'limit', max: MAX_ATIVOS };
    ids.push(id);
    ctxSetActiveIds(ids);
    ctxSetFocus(id);
    return { ok: true };
  }
  // Desativa um plano: tira do conjunto. Se era o foco, passa o foco pra outro
  // ativo (ou nenhum), arquivando os dados. Não apaga nada — o snapshot fica.
  function ctxDeactivate(id) {
    var ids = ctxActiveIds().filter(function (x) { return x !== id; });
    ctxSetActiveIds(ids);
    if (ctxFocusId() === id) ctxSetFocus(ids[0] || null);
    else renderContextIndicator();
  }
  // Versões que recarregam a página, pra chip/switcher aplicarem a troca em
  // qualquer aba (as abas de edição releem as chaves vivas ao recarregar).
  function ctxSwitchTo(id) { ctxSetFocus(id); ctxRecarregar(); }
  function ctxDeactivateReload(id) { ctxDeactivate(id); ctxRecarregar(); }

  // Apresentação por tipo de plano.
  var TIPO_ICON = { semestre: '🎓', residencia: '🏥', enamed: '📋', objetivo: '📌' };
  var CHIP_INFO = {
    semestre:   { txt: '#5FE3B0', base: '31,194,138' },
    residencia: { txt: '#93B4FF', base: '124,148,255' },
    enamed:     { txt: '#F7C77A', base: '244,167,47' },
    objetivo:   { txt: '#B9A9FF', base: '124,92,252' }
  };
  function tipoIcon(t) { return TIPO_ICON[t] || '📘'; }
  function chipInfo(t) { return CHIP_INFO[t] || { txt: '#B9A9FF', base: '124,92,252' }; }

  // HTML reutilizável de "filtro/troca por plano" para as abas de edição
  // (Disciplinas, Planejamento, Revisões). Lista os planos ativos; o em foco
  // fica destacado. Clicar num plano ativo passa a mostrá-lo/editá-lo.
  function ctxSwitcherHTML(label) {
    label = label || 'Plano';
    var ativos = ctxActivePlanos();
    if (!ativos.length) {
      return '<div class="tm-switcher tm-none" style="background:var(--paper);border:1px solid var(--line);border-left:3px solid var(--amber);border-radius:0 8px 8px 0;padding:11px 15px;font-size:13px;color:var(--ink2)">Nenhum plano ativo — <a href="planos.html" style="color:var(--cobalt);font-weight:600;text-decoration:none">ative um plano em Planos</a> pra montar e ver o conteúdo dele aqui. Você pode manter até ' + MAX_ATIVOS + ' planos ativos ao mesmo tempo.</div>';
    }
    var foco = ctxFocusId();
    var chips = ativos.map(function (p) {
      var isFoco = p.id === foco;
      var ci = chipInfo(p.tipo);
      var bg = isFoco ? 'rgba(' + ci.base + ',0.16)' : 'transparent';
      var bd = isFoco ? ci.txt : 'var(--line)';
      var fg = isFoco ? 'var(--text)' : 'var(--ink2)';
      var title = isFoco ? 'Plano em edição agora' : ('Mostrar/editar “' + escTxt(p.nome) + '” nesta aba');
      return '<button type="button" onclick="TrackerMedContext.switchTo(\'' + p.id + '\')" title="' + title + '" style="display:inline-flex;align-items:center;gap:5px;padding:4px 11px;border:1px solid ' + bd + ';border-left:3px solid ' + ci.txt + ';background:' + bg + ';color:' + fg + ';border-radius:999px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit">' + tipoIcon(p.tipo) + ' ' + escTxt(p.nome) + (isFoco ? ' <span style="opacity:.85">●</span>' : '') + '</button>';
    }).join('');
    return '<div class="tm-switcher" style="background:var(--paper);border:1px solid var(--line);border-left:3px solid var(--cobalt);border-radius:0 8px 8px 0;padding:10px 14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">'
      + '<span style="font-size:13px;font-weight:600;color:var(--ink2)">' + escTxt(label) + ':</span>'
      + chips
      + (ativos.length > 1 ? '<span style="font-size:11px;color:var(--muted)">· clique pra trocar o plano em edição</span>' : '')
      + '<a href="planos.html" style="margin-left:auto;font-size:12px;color:var(--cobalt);font-weight:600;text-decoration:none">gerenciar ›</a>'
      + '</div>';
  }

  // Chip na barra lateral: lista todos os planos ativos, destaca o em foco,
  // deixa trocar o foco (clicar no nome) e desativar (×).
  function renderContextIndicator() {
    var sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;
    var old = sidebar.querySelector('.ctx-indicator');
    if (old) old.remove();
    var ativos = ctxActivePlanos();
    if (!ativos.length) return;
    var foco = ctxFocusId();
    var box = document.createElement('div');
    box.className = 'ctx-indicator';
    box.style.cssText = 'margin-top:16px;padding:10px 11px;border:1px solid rgba(250,240,238,0.12);border-radius:4px;background:rgba(250,240,238,0.04);';
    var rows = ativos.map(function (p) {
      var isFoco = p.id === foco;
      var ci = chipInfo(p.tipo);
      var badge = isFoco
        ? '<span style="font-size:8px;letter-spacing:.1em;text-transform:uppercase;font-weight:700;color:' + ci.txt + '">● em edição</span>'
        : '<span style="font-size:8px;letter-spacing:.1em;text-transform:uppercase;color:rgba(250,240,238,0.42)">clique pra editar</span>';
      return '<div style="display:flex;align-items:center;gap:6px;margin-top:6px;padding:6px 8px;border-radius:3px;border:1px solid rgba(' + ci.base + ',' + (isFoco ? '0.5' : '0.2') + ');border-left:3px solid ' + ci.txt + ';background:rgba(' + ci.base + ',' + (isFoco ? '0.16' : '0.05') + ')">'
        + '<button type="button" onclick="TrackerMedContext.switchTo(\'' + p.id + '\')" title="Editar este plano nas abas" style="flex:1 1 auto;min-width:0;text-align:left;background:transparent;border:0;cursor:pointer;padding:0;font-family:inherit">'
        + badge
        + '<b style="display:block;font-family:\'Fraunces\',serif;font-size:13px;font-weight:600;margin-top:1px;color:var(--paper);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + tipoIcon(p.tipo) + ' ' + escTxt(p.nome) + '</b>'
        + '</button>'
        + '<button type="button" onclick="TrackerMedContext.deactivateReload(\'' + p.id + '\')" title="Desativar este plano" aria-label="Desativar" style="flex:0 0 auto;background:transparent;border:0;color:rgba(250,240,238,0.5);cursor:pointer;font-size:16px;line-height:1;padding:2px 4px">×</button>'
        + '</div>';
    }).join('');
    box.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">'
      + '<span style="font-size:9px;letter-spacing:0.14em;text-transform:uppercase;font-weight:700;color:rgba(250,240,238,0.55)">Planos ativos · ' + ativos.length + '/' + MAX_ATIVOS + '</span>'
      + '<a href="planos.html" title="Gerenciar planos" style="font-size:9px;letter-spacing:.08em;text-transform:uppercase;color:rgba(250,240,238,0.5);text-decoration:none">gerenciar ›</a>'
      + '</div>' + rows;
    var foot = sidebar.querySelector('.sidebar-foot');
    if (foot) sidebar.insertBefore(box, foot);
    else sidebar.appendChild(box);
  }
  // ---- Recomeçar do zero: reset global de dados E configurações ---------
  // Apaga todas as chaves do TrackerMed deste aparelho — dados de estudo,
  // leituras, nome, tema e preferências — com confirmação dupla. As remoções
  // passam pelo localStorage normal de propósito: o sync.js registra
  // tombstones, então com a conta conectada a limpeza vale também pra nuvem
  // e pros outros aparelhos. O pareamento da conta (sync.meta) fica — é dele
  // que o sync precisa pra propagar a limpeza; sair da conta é outra ação.
  var RESET_KEEP = ['trackermed.sync.meta.v1'];
  var RESET_EXTRA = ['planejamento.disponibilidade', 'historicoEstudos'];
  function resetKeys() {
    var keys = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || RESET_KEEP.indexOf(k) !== -1) continue;
        if (k.indexOf('trackermed.') === 0 || RESET_EXTRA.indexOf(k) !== -1) keys.push(k);
      }
    } catch (e) {}
    return keys.sort();
  }
  function resetRun() {
    var chaves = resetKeys();
    if (!chaves.length) { alert('Não há nada para apagar — o TrackerMed já está zerado. 🌷'); return; }
    var S = window.TrackerMedSync;
    var conta = S && S.user ? S.user() : null;
    var alcance = conta
      ? 'Isso apaga os dados deste aparelho E da nuvem — os outros aparelhos da conta ' + conta.email + ' também ficam zerados.'
      : 'Isso apaga os dados deste aparelho.';
    if (!confirm('Recomeçar do zero?\n\n' + alcance + '\nTudo vai embora: planos, disciplinas, sessões, revisões, erros, simulados, leituras, nome e preferências (' + chaves.length + ' chaves).\n\nAntes de apagar, guardo uma cópia de tudo neste aparelho (Perfil → Cópias de segurança).')) return;
    if (!confirm('Última confirmação: apagar TUDO e começar de novo?\n\nSó dá pra voltar pela cópia guardada neste aparelho.')) return;
    var C = window.TrackerMedCopias;
    var copia = C && C.salvarEsperando ? C.salvarEsperando('antes-zerar', 4000) : Promise.resolve(null);
    copia.then(function (c) {
      if (!c && !confirm('Não consegui guardar a cópia de segurança neste navegador.\n\nApagar tudo mesmo assim?')) return;
      chaves.forEach(function (k) { lsDel(k); });
      var fim = function () { alert('Prontinho — tudo limpo pra recomeçar. ✨'); try { location.reload(); } catch (e) {} };
      if (conta && S && S.syncNow) { S.syncNow().catch(function () {}).then(fim); } else { fim(); }
    });
  }
  window.TrackerMedReset = { run: resetRun, keys: resetKeys };

  // Atualiza quando outra aba muda o contexto, ou quando a própria página pede.
  window.addEventListener('storage', function (e) {
    if (!e || !e.key || e.key === FOCO_KEY || e.key === PLANOS_KEY || e.key === ATIVOS_KEY) {
      renderContextIndicator();
    }
    if (!e || !e.key || e.key === NOME_KEY) uiRenderPerfil();
  });

  // ---- Fuso horário do app: America/Cuiaba (Mato Grosso, Brasil) --------
  // Todo o sistema de datas/horários calcula "hoje", "agora", dia da semana e
  // as chaves de semana neste fuso, independentemente do fuso configurado no
  // navegador/dispositivo, pra que o site sempre reconheça o dia e o horário
  // locais de Cuiabá. As funções abaixo devolvem uma Date "deslocada" cujos
  // CAMPOS LOCAIS (getFullYear, getMonth, getDate, getDay, getHours…) já
  // refletem o horário de parede em Cuiabá — use só pra ler campos e fazer
  // aritmética de calendário, nunca via toISOString()/UTC.
  var APP_TZ = 'America/Cuiaba';
  var _tzDTF = null;
  function tzFormatter() {
    if (_tzDTF !== null) return _tzDTF;
    try {
      _tzDTF = new Intl.DateTimeFormat('en-US', {
        timeZone: APP_TZ, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      });
    } catch (e) { _tzDTF = false; }
    return _tzDTF;
  }
  // Campos de data/hora em Cuiabá para um instante (default: agora).
  function tzParts(instant) {
    var d = instant || new Date();
    var dtf = tzFormatter();
    if (!dtf) { // ambiente sem Intl/tz — cai pro horário local do navegador
      return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
               hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds() };
    }
    var o = {};
    dtf.formatToParts(d).forEach(function (p) { if (p.type !== 'literal') o[p.type] = p.value; });
    var hour = parseInt(o.hour, 10); if (hour === 24) hour = 0;
    return { year: +o.year, month: +o.month, day: +o.day,
             hour: hour, minute: +o.minute, second: +o.second };
  }
  function tzNow() {
    var p = tzParts(new Date());
    return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  }
  function tzToday() {
    var p = tzParts(new Date());
    return new Date(p.year, p.month - 1, p.day);
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  // Chave YYYY-MM-DD a partir dos CAMPOS LOCAIS de uma Date (deslocada ou não).
  function tzKeyOf(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function tzTodayKey() { return tzKeyOf(tzNow()); }

  window.TrackerMedTime = {
    TZ: APP_TZ,
    now: tzNow,          // Date deslocada = horário de parede atual em Cuiabá
    today: tzToday,      // Date deslocada às 00:00 de hoje em Cuiabá
    todayKey: tzTodayKey,// 'YYYY-MM-DD' de hoje em Cuiabá
    keyOf: tzKeyOf,      // 'YYYY-MM-DD' pelos campos locais de uma Date
    parts: tzParts       // {year,month,day,hour,minute,second} em Cuiabá
  };

  // ---- Materiais de estudo: progresso gradual --------------------------
  // Materiais que não são concluídos numa sessão só (capítulo de livro,
  // artigo, videoaula, podcast…). Chave GLOBAL — não entra em LIVE_KEYS de
  // propósito: o progresso de leitura pertence ao aluno, não a um plano, e
  // assim ele não some ao trocar o plano em foco. Cada material guarda o
  // vínculo com a disciplina/conteúdo por id + nome desnormalizado.
  //
  // Shape de um material:
  // { id:'m-…', nome, tipo:'livro'|'artigo'|'resumo'|'video'|'audio'|'outro',
  //   unidade:'paginas'|'minutos'|'capitulos'|'aulas'|'percentual'|'questoes',
  //   total:221, discId, discNome, conteudoId, conteudoNome,
  //   prazo:'YYYY-MM-DD'|null, criadoEm:'YYYY-MM-DD',
  //   concluido:false, concluidoEm:null,
  //   log:[ { data:'YYYY-MM-DD', qtd:10, ts:1690000000000 } ] }
  var MAT_KEY = 'trackermed.materiais.v1';

  var MAT_TIPOS = {
    livro:    { label: 'Livro / capítulo',  icon: '📖' },
    artigo:   { label: 'Artigo científico', icon: '📄' },
    resumo:   { label: 'Resumo / apostila', icon: '📝' },
    video:    { label: 'Videoaula',         icon: '🎬' },
    gravacao: { label: 'Gravação de aula',  icon: '🎥' },
    audio:    { label: 'Podcast / áudio',   icon: '🎧' },
    outro:    { label: 'Outros materiais',  icon: '📚' }
  };
  var MAT_UNIDADES = {
    paginas:    { sing: 'página',  plural: 'páginas',  abbr: 'págs',    verbo: 'lidas' },
    minutos:    { sing: 'minuto',  plural: 'minutos',  abbr: 'min',     verbo: 'assistidos' },
    capitulos:  { sing: 'capítulo', plural: 'capítulos', abbr: 'caps',  verbo: 'concluídos' },
    aulas:      { sing: 'aula',    plural: 'aulas',    abbr: 'aulas',   verbo: 'concluídas' },
    questoes:   { sing: 'questão', plural: 'questões', abbr: 'questões', verbo: 'feitas' },
    itens:      { sing: 'item',    plural: 'itens',    abbr: 'itens',   verbo: 'concluídos' },
    percentual: { sing: '%',       plural: '%',        abbr: '%',       verbo: 'concluído' }
  };

  function matLoad() {
    var v = jparse(lsGet(MAT_KEY), []);
    return Array.isArray(v) ? v : [];
  }
  function matSave(list) { lsSet(MAT_KEY, JSON.stringify(list)); }
  function matUid() { return 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6); }
  function matGet(id) {
    var l = matLoad();
    for (var i = 0; i < l.length; i++) { if (l[i] && l[i].id === id) return l[i]; }
    return null;
  }
  function matUpsert(m) {
    var l = matLoad(), found = false;
    for (var i = 0; i < l.length; i++) { if (l[i] && l[i].id === m.id) { l[i] = m; found = true; break; } }
    if (!found) l.push(m);
    matSave(l);
    return m;
  }
  function matRemove(id) { matSave(matLoad().filter(function (m) { return m && m.id !== id; })); }

  function matNum(n) { var v = parseFloat(n); return isFinite(v) ? v : 0; }
  // Quantidade formatada: inteiro seco, fração com 1 casa (vírgula pt-BR).
  function matFmtQtd(n) {
    var v = Math.round(matNum(n) * 10) / 10;
    return (v % 1 === 0) ? String(v) : String(v).replace('.', ',');
  }
  function matUnidLabel(unidade, n) {
    var u = MAT_UNIDADES[unidade] || MAT_UNIDADES.paginas;
    if (unidade === 'percentual') return '%';
    return matNum(n) === 1 ? u.sing : u.plural;
  }
  // "10 páginas", "1h20" para minutos grandes, "18%"…
  function matFmtUnid(qtd, unidade) {
    var v = matNum(qtd);
    if (unidade === 'percentual') return matFmtQtd(v) + '%';
    if (unidade === 'minutos' && v >= 60) {
      var h = Math.floor(v / 60), m = Math.round(v % 60);
      return m > 0 ? (h + 'h' + (m < 10 ? '0' : '') + m) : (h + 'h');
    }
    return matFmtQtd(v) + ' ' + matUnidLabel(unidade, v);
  }
  // Forma curta pra pares "X de Y páginas": número seco, exceto minutos (10min/1h20) e %.
  function matFmtCurto(qtd, unidade) {
    if (unidade === 'minutos') return matFmtUnid(qtd, 'minutos');
    if (unidade === 'percentual') return matFmtQtd(qtd) + '%';
    return matFmtQtd(qtd);
  }
  function matTipoIcon(t) { return (MAT_TIPOS[t] || MAT_TIPOS.outro).icon; }
  function matTipoLabel(t) { return (MAT_TIPOS[t] || MAT_TIPOS.outro).label; }

  // Date 00:00 (campos locais Cuiabá) a partir de 'YYYY-MM-DD'.
  function matParseKey(k) {
    if (!k || typeof k !== 'string') return null;
    var p = k.split('-');
    if (p.length !== 3) return null;
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return isNaN(d.getTime()) ? null : d;
  }
  var MAT_DAY_MS = 24 * 60 * 60 * 1000;
  function matDiffDias(a, b) { return Math.round((b - a) / MAT_DAY_MS); }

  // Registra um avanço (qtd > 0) na data dada (default: hoje em Cuiabá).
  // Soma ao progresso; marca concluído automaticamente ao atingir o total.
  // meta (opcional): campos extras gravados no lançamento — ex. { de, ate,
  // blocoId } pra amarrar o avanço à sessão de estudo que o originou.
  function matAddAvanco(id, qtd, dataKey, meta) {
    var m = matGet(id);
    var v = matNum(qtd);
    if (!m || v <= 0) return null;
    if (!Array.isArray(m.log)) m.log = [];
    var entry = { data: dataKey || tzTodayKey(), qtd: v, ts: Date.now() };
    if (meta && typeof meta === 'object') {
      for (var k in meta) { if (meta[k] != null && entry[k] === undefined) entry[k] = meta[k]; }
    }
    m.log.push(entry);
    var st = matStats(m);
    if (st.restante <= 0 && !m.concluido) {
      m.concluido = true;
      m.concluidoEm = tzTodayKey();
    }
    matUpsert(m);
    return m;
  }
  function matConcluir(id) {
    var m = matGet(id);
    if (!m) return null;
    var st = matStats(m);
    // Completa o que falta com um lançamento final que leva a POSIÇÃO até o
    // total (ate) — qtd registra só o trecho restante de fato.
    if (st.restante > 0) m.log.push({ data: tzTodayKey(), qtd: st.restante, ate: matNum(m.total), ts: Date.now() });
    m.concluido = true;
    m.concluidoEm = tzTodayKey();
    matUpsert(m);
    return m;
  }
  function matReabrir(id) {
    var m = matGet(id);
    if (!m) return null;
    m.concluido = false;
    m.concluidoEm = null;
    matUpsert(m);
    return m;
  }

  // Estatísticas derivadas + estimativa DINÂMICA:
  // o ritmo usa a janela dos últimos 7 dias corridos (ou desde o 1º avanço,
  // se mais recente) — acelerou, a previsão cai; desacelerou, ela sobe.
  //
  // Dois conceitos distintos, que só coincidem quando a leitura começa do
  // início do material:
  //   · lidas (Σ qtd das sessões) — esforço real: alimenta hoje, média/dia,
  //     ritmo e a velocidade (págs/h). Ler da pág. 34 à 40 conta 7.
  //   · posição alcançada (matPosAtual) — progresso acumulado: alimenta
  //     feito, pct e restante. Parou na pág. 40 de 240 → 40 · 17% · restam 200.
  function matStats(m) {
    var total = matNum(m.total);
    var log = Array.isArray(m.log) ? m.log : [];
    var lidas = 0, hoje = 0, first = null;
    var hojeKey = tzTodayKey();
    var hojeDate = tzToday();
    var diasSet = {};
    var recente = 0;
    var iniJanela = new Date(hojeDate.getTime() - 6 * MAT_DAY_MS);
    for (var i = 0; i < log.length; i++) {
      var e = log[i]; if (!e) continue;
      var q = matNum(e.qtd);
      lidas += q;
      if (e.data === hojeKey) hoje += q;
      diasSet[e.data] = (diasSet[e.data] || 0) + q;
      var d = matParseKey(e.data);
      if (d) {
        if (!first || d < first) first = d;
        if (d >= iniJanela && d <= hojeDate) recente += q;
      }
    }
    var pos = matPosAtual(m);
    var restante = Math.max(0, total - pos);
    var pct = total > 0 ? Math.min(100, Math.round((pos / total) * 100)) : 0;
    var diasComAvanco = Object.keys(diasSet).length;
    var mediaDia = diasComAvanco > 0 ? lidas / diasComAvanco : 0;
    // Ritmo por dia corrido na janela recente; fallback: média desde o início.
    var ritmo = 0;
    if (first) {
      var diasDesde = Math.max(1, matDiffDias(first, hojeDate) + 1);
      var janela = Math.min(7, diasDesde);
      ritmo = janela > 0 ? recente / janela : 0;
      if (ritmo <= 0) ritmo = lidas / diasDesde;
    }
    var estimativaDias = (!m.concluido && restante > 0 && ritmo > 0) ? Math.ceil(restante / ritmo) : null;
    var dataEstimada = null;
    if (estimativaDias != null) dataEstimada = tzKeyOf(new Date(hojeDate.getTime() + estimativaDias * MAT_DAY_MS));
    // Prazo definido pelo aluno → quanto estudar por dia pra cumprir.
    var diasAtePrazo = null, sugestaoDiaria = null, atrasado = false;
    var prazoD = matParseKey(m.prazo);
    if (prazoD && !m.concluido && restante > 0) {
      diasAtePrazo = matDiffDias(hojeDate, prazoD);
      if (diasAtePrazo < 0) { atrasado = true; }
      var diasUteis = Math.max(1, diasAtePrazo + 1); // inclui hoje
      sugestaoDiaria = restante / diasUteis;
    }
    return {
      total: total, feito: total > 0 ? Math.min(pos, total) : pos,
      lidas: lidas, feitoBruto: lidas,
      restante: restante, pct: pct, hoje: hoje,
      diasComAvanco: diasComAvanco, mediaDia: mediaDia, ritmo: ritmo,
      estimativaDias: estimativaDias, dataEstimada: dataEstimada,
      diasAtePrazo: diasAtePrazo, sugestaoDiaria: sugestaoDiaria, atrasado: atrasado
    };
  }

  // Mensagens dinâmicas prontas pra UI ("Mantendo esse ritmo…").
  function matMensagens(m) {
    var st = matStats(m);
    var msgs = [];
    var u = function (n) { return matFmtUnid(n, m.unidade); };
    if (m.concluido) { msgs.push('Material concluído. 🎉'); return msgs; }
    if (st.hoje > 0 && st.diasComAvanco > 1 && st.hoje > st.mediaDia) {
      msgs.push('Hoje você avançou acima da sua média (' + u(st.hoje) + ' vs ' + u(Math.round(st.mediaDia * 10) / 10) + '/dia). 💪');
    }
    if (st.estimativaDias != null) {
      msgs.push('Mantendo esse ritmo (' + u(Math.round(st.ritmo * 10) / 10) + '/dia), você concluirá em aproximadamente ' + st.estimativaDias + (st.estimativaDias === 1 ? ' dia.' : ' dias.'));
    } else if (st.restante > 0 && st.diasComAvanco === 0) {
      msgs.push('Registre seu primeiro avanço pra ver a previsão de conclusão.');
    }
    if (st.sugestaoDiaria != null) {
      if (st.atrasado) {
        msgs.push('O prazo (' + matFmtDataBR(m.prazo) + ') já passou — faltam ' + u(st.restante) + '.');
      } else {
        msgs.push('Para concluir até ' + matFmtDataBR(m.prazo) + ', estude cerca de ' + u(Math.ceil(st.sugestaoDiaria)) + ' por dia.');
      }
    }
    return msgs;
  }
  function matFmtDataBR(k) {
    var d = matParseKey(k);
    if (!d) return '';
    return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  // Consultas usadas pelas páginas.
  function matPorDisciplina(discId) {
    return matLoad().filter(function (m) { return m && m.discId === discId; });
  }
  function matEmAndamento(discId) {
    return matLoad().filter(function (m) {
      if (!m || m.concluido) return false;
      return discId == null || m.discId === discId;
    });
  }
  // Posição atual em unidades de posição (página/minuto/% em que o aluno
  // parou). Segue o log em ordem: lançamentos com `ate` fixam a posição
  // exata; os demais (avanços avulsos) somam a quantidade. É a base da regra
  // "avanço da sessão = posição informada − última posição registrada".
  function matPosAtual(m) {
    if (!m) return 0;
    var log = Array.isArray(m.log) ? m.log : [];
    var pos = 0;
    for (var i = 0; i < log.length; i++) {
      var e = log[i]; if (!e) continue;
      var ate = parseFloat(e.ate);
      pos = isFinite(ate) ? ate : pos + matNum(e.qtd);
    }
    var total = matNum(m.total);
    return total > 0 ? Math.min(pos, total) : pos;
  }

  // Avanços de um dia ('YYYY-MM-DD') → [{material, qtd}] pro Histórico.
  function matAvancosDoDia(dataKey) {
    var out = [];
    matLoad().forEach(function (m) {
      if (!m || !Array.isArray(m.log)) return;
      var q = 0;
      m.log.forEach(function (e) { if (e && e.data === dataKey) q += matNum(e.qtd); });
      if (q > 0) out.push({ material: m, qtd: q });
    });
    return out;
  }

  // ---- Ritmo de estudo: velocidade real por recurso + projeções ---------
  // Usa os avanços registrados ao encerrar sessões (qtd + sessaoMin no log
  // dos materiais; fallback: recurso gravado no historicoEstudos) para
  // calcular a velocidade REAL do aluno por tipo de recurso — páginas/hora
  // de leitura, minutos de conteúdo consumidos por hora real de estudo (o
  // que embute velocidade de reprodução, pausas e retornos), itens/hora —
  // e projetar quanto tempo falta para concluir cada material.
  var RIT_CATS = {
    leitura:      { label: 'Leitura',      icon: '📖', tipos: ['livro','artigo','resumo'], unidade: 'paginas' },
    visualizacao: { label: 'Visualização', icon: '🎬', tipos: ['video','gravacao'],        unidade: 'minutos' },
    escuta:       { label: 'Escuta',       icon: '🎧', tipos: ['audio'],                   unidade: 'minutos' },
    outros:       { label: 'Outros',       icon: '📚', tipos: ['outro'],                   unidade: 'itens' }
  };
  function ritCatOf(tipo) {
    for (var k in RIT_CATS) { if (RIT_CATS[k].tipos.indexOf(tipo) >= 0) return k; }
    return 'outros';
  }
  // Amostras: cada sessão com avanço + tempo medidos → { data, ts, materialId,
  // tipo, unidade, qtd, min }. Fonte primária: log dos materiais (sessaoMin);
  // fallback: entradas do historicoEstudos com recurso + minutos (sessões
  // registradas antes do sessaoMin existir), deduplicadas por chave.
  function ritSamples() {
    var out = [], seen = {};
    matLoad().forEach(function (m) {
      if (!m || !Array.isArray(m.log)) return;
      m.log.forEach(function (e) {
        if (!e || !(matNum(e.qtd) > 0) || !(matNum(e.sessaoMin) > 0)) return;
        var s = { ts: e.ts || 0, data: e.data || '', materialId: m.id, tipo: m.tipo || 'outro',
                  unidade: m.unidade || 'paginas', qtd: matNum(e.qtd), min: matNum(e.sessaoMin) };
        out.push(s);
        seen[m.id + '|' + s.data + '|' + s.qtd] = true;
      });
    });
    var hist = jparse(lsGet('historicoEstudos'), []);
    if (Array.isArray(hist)) {
      var mats = {};
      matLoad().forEach(function (m) { if (m) mats[m.id] = m; });
      hist.forEach(function (r) {
        if (!r || !r.recurso || !(matNum(r.recurso.qtd) > 0) || !(matNum(r.minutos) > 0)) return;
        var dm = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(r.data || '');
        var dk = dm ? (dm[3] + '-' + dm[2] + '-' + dm[1]) : '';
        var key = (r.recurso.materialId || '') + '|' + dk + '|' + matNum(r.recurso.qtd);
        if (seen[key]) return;
        seen[key] = true;
        var m = mats[r.recurso.materialId];
        out.push({ ts: 0, data: dk, materialId: r.recurso.materialId || null,
                   tipo: (m && m.tipo) || r.recurso.tipo || 'outro',
                   unidade: (m && m.unidade) || r.recurso.unidade || 'paginas',
                   qtd: matNum(r.recurso.qtd), min: matNum(r.minutos) });
      });
    }
    out.sort(function (a, b) { return a.data === b.data ? (a.ts - b.ts) : (a.data < b.data ? -1 : 1); });
    return out;
  }
  function ritVelSimples(list) {
    var q = 0, mi = 0;
    list.forEach(function (s) { q += s.qtd; mi += s.min; });
    return mi > 0 ? q / mi * 60 : null;
  }
  // Velocidade média ponderada por recência (decaimento 0.8 por sessão — as
  // últimas sessões pesam mais, sem descartar o histórico). Uma sessão isolada
  // não vira verdade: com menos de 3 amostras a estimativa é `provisoria`.
  // Tendência: média simples das últimas ~3 sessões × das anteriores
  // (±8% = melhora/redução; no meio, estável).
  function ritVelocidade(samples) {
    var n = samples.length;
    if (!n) return null;
    var wq = 0, wm = 0, q = 0, mi = 0;
    for (var i = 0; i < n; i++) {
      var w = Math.pow(0.8, n - 1 - i);
      wq += samples[i].qtd * w;
      wm += samples[i].min * w;
      q += samples[i].qtd;
      mi += samples[i].min;
    }
    if (wm <= 0) return null;
    var porHora = wq / wm * 60;
    var trend = null;
    if (n >= 4) {
      var cut = Math.max(1, n - 3);
      var vr = ritVelSimples(samples.slice(cut));
      var va = ritVelSimples(samples.slice(0, cut));
      if (vr != null && va != null && va > 0) {
        var dp = Math.round((vr - va) / va * 100);
        trend = { pct: dp, dir: dp >= 8 ? 'melhora' : (dp <= -8 ? 'reducao' : 'estavel'), atual: vr, anterior: va };
      }
    }
    return { porHora: porHora, minPorUnidade: porHora > 0 ? 60 / porHora : null,
             n: n, provisoria: n < 3, trend: trend, totalQtd: q, totalMin: mi };
  }
  // Minutos dedicados por dia CORRIDO na janela recente (últimos 14 dias, ou
  // desde a 1ª sessão se mais curto) — base realista pra converter tempo
  // restante em dias de calendário.
  function ritMediaDiaria(samples) {
    if (!samples.length) return 0;
    var hoje = tzToday();
    var first = null;
    samples.forEach(function (s) { var d = matParseKey(s.data); if (d && (!first || d < first)) first = d; });
    var span = first ? Math.max(1, matDiffDias(first, hoje) + 1) : 1;
    var janela = Math.min(14, span);
    var ini = new Date(hoje.getTime() - (janela - 1) * MAT_DAY_MS);
    var min = 0;
    samples.forEach(function (s) {
      var d = matParseKey(s.data);
      if (d && d >= ini && d <= hoje) min += s.min;
    });
    return min / janela;
  }
  // Projeção completa de um material: velocidade (do próprio material ou, sem
  // amostras dele, da categoria), tempo restante, dias e data prevista.
  function ritMaterial(m, allSamples) {
    var st = matStats(m);
    var all = allSamples || ritSamples();
    var proprios = all.filter(function (s) { return s.materialId === m.id; });
    var vel = ritVelocidade(proprios);
    var fonte = vel ? 'material' : null;
    if (!vel) {
      var cat = ritCatOf(m.tipo);
      var daCat = all.filter(function (s) {
        return ritCatOf(s.tipo) === cat && s.unidade === m.unidade;
      });
      vel = ritVelocidade(daCat);
      if (vel) { fonte = 'categoria'; vel = Object.assign({}, vel, { provisoria: true }); }
    }
    var tempoInvestidoMin = 0;
    proprios.forEach(function (s) { tempoInvestidoMin += s.min; });
    var restanteMin = (vel && vel.porHora > 0 && st.restante > 0) ? st.restante / vel.porHora * 60 : null;
    var mediaDiaMin = ritMediaDiaria(proprios);
    var metaDiariaMin = matNum(m.metaDiariaMin) > 0 ? matNum(m.metaDiariaMin) : null;
    var baseDia = metaDiariaMin || mediaDiaMin;
    var dias = (restanteMin != null && baseDia > 0) ? Math.max(1, Math.ceil(restanteMin / baseDia)) : null;
    var dataPrevista = dias != null ? tzKeyOf(new Date(tzToday().getTime() + dias * MAT_DAY_MS)) : null;
    return { material: m, stats: st, samples: proprios, vel: vel, fonte: fonte,
             tempoInvestidoMin: tempoInvestidoMin, restanteMin: restanteMin,
             mediaDiaMin: mediaDiaMin, metaDiariaMin: metaDiariaMin,
             dias: dias, dataPrevista: dataPrevista };
  }
  // Médias agregadas por categoria de recurso (só amostras na unidade
  // canônica da categoria, pra não misturar páginas com minutos).
  function ritCategorias(allSamples) {
    var all = allSamples || ritSamples();
    var out = {};
    for (var k in RIT_CATS) {
      var c = RIT_CATS[k];
      var sc = all.filter(function (s) { return ritCatOf(s.tipo) === k && s.unidade === c.unidade; });
      var matIds = {};
      var totalMin = 0, totalQtd = 0;
      sc.forEach(function (s) { if (s.materialId) matIds[s.materialId] = 1; totalMin += s.min; totalQtd += s.qtd; });
      out[k] = { key: k, label: c.label, icon: c.icon, unidade: c.unidade,
                 vel: ritVelocidade(sc), nSessoes: sc.length,
                 nMateriais: Object.keys(matIds).length, totalMin: totalMin, totalQtd: totalQtd };
    }
    return out;
  }
  // Cenários "e se": dias pra concluir estudando X min/dia.
  function ritCenarios(restanteMin, minsPorDiaList) {
    return (minsPorDiaList || []).map(function (pd) {
      return { minDia: pd, dias: (restanteMin != null && pd > 0) ? Math.max(1, Math.ceil(restanteMin / pd)) : null };
    });
  }
  function ritSetMetaDiaria(id, minPorDia) {
    var m = matGet(id);
    if (!m) return null;
    var v = matNum(minPorDia);
    m.metaDiariaMin = v > 0 ? v : null;
    matUpsert(m);
    return m;
  }
  // "12,4 págs/h", "72 min/h", "3,5 itens/h"
  function ritFmtVel(porHora, unidade) {
    var v = Math.round(matNum(porHora) * 10) / 10;
    var num = (v % 1 === 0) ? String(v) : String(v).replace('.', ',');
    var ab = unidade === 'percentual' ? '%' : ((MAT_UNIDADES[unidade] || MAT_UNIDADES.paginas).abbr);
    return num + ' ' + ab + '/h';
  }

  window.TrackerMedRitmo = {
    CATS: RIT_CATS,
    catOf: ritCatOf,
    samples: ritSamples,
    velocidade: ritVelocidade,
    mediaDiaria: ritMediaDiaria,
    material: ritMaterial,
    categorias: ritCategorias,
    cenarios: ritCenarios,
    setMetaDiaria: ritSetMetaDiaria,
    fmtVel: ritFmtVel
  };

  // ---- Atividades e etapas: tempo, situação, estimativa, correções ------
  // Uma ATIVIDADE é o que a aluna quer concluir (ler o cap. 12, assistir a
  // aula X). Cada ETAPA dela (leitura, resumo, questões, revisão…) é um
  // material comum — mesma unidade, total, log e estatísticas de sempre —
  // ligado ao grupo por `atividadeId`. Materiais antigos, sem o campo, são
  // atividades de uma etapa só (o próprio id vira o id da atividade), então
  // nada precisa migrar. O tempo REALIZADO vem das sessões (blocos do
  // planejamento com materialId); o RESERVADO, das sessões ainda pendentes;
  // a ESTIMATIVA restante respeita a definida à mão e, sem ela, deriva do
  // ritmo medido (ou, sem ritmo, da proporção tempo gasto × avanço).
  var MAT_ETAPAS = {
    leitura:    { label: 'Leitura',           icon: '📖', unidade: 'paginas',    tipo: 'livro'  },
    video:      { label: 'Videoaula / áudio', icon: '🎬', unidade: 'minutos',    tipo: 'video'  },
    resumo:     { label: 'Resumo',            icon: '📝', unidade: 'paginas',    tipo: 'resumo' },
    questoes:   { label: 'Questões',          icon: '✅', unidade: 'questoes',   tipo: 'outro'  },
    flashcards: { label: 'Flashcards',        icon: '🃏', unidade: 'itens',      tipo: 'outro'  },
    revisao:    { label: 'Revisão',           icon: '🔁', unidade: 'percentual', tipo: 'outro'  },
    outro:      { label: 'Outra etapa',       icon: '📌', unidade: 'itens',      tipo: 'outro'  }
  };
  var MAT_SITUACAO_LBL = { 'nao-iniciada': 'Não iniciada', 'em-andamento': 'Em andamento', 'concluida': 'Concluída' };
  // Unidades de POSIÇÃO: a aluna informa onde parou e só a diferença conta.
  var MAT_POS_UNIDS = { paginas: 1, minutos: 1, percentual: 1 };

  function matEtapaKey(m) {
    if (m && m.etapa && MAT_ETAPAS[m.etapa]) return m.etapa;
    var t = m && m.tipo;
    if (t === 'video' || t === 'gravacao' || t === 'audio') return 'video';
    if (t === 'resumo') return 'resumo';
    if (m && m.unidade === 'questoes') return 'questoes';
    return 'leitura';
  }
  function matEtapaLabel(m) { return (m && m.etapaNome) || MAT_ETAPAS[matEtapaKey(m)].label; }
  function matEtapaIcon(m) { return MAT_ETAPAS[matEtapaKey(m)].icon; }
  function matAtividadeId(m) { return m ? (m.atividadeId || m.id) : null; }
  function matNum0(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function matHHMMtoMin(t) {
    if (!t || typeof t !== 'string') return NaN;
    var p = t.split(':');
    var h = parseInt(p[0], 10), mi = parseInt(p[1], 10);
    return (isNaN(h) || isNaN(mi)) ? NaN : h * 60 + mi;
  }
  // Mesma regra de todas as páginas: minutos planejados = b.minutos ou fim−ini;
  // estudados = minutosFeitos (ou o planejado, se marcado feito sem registro).
  function matPlannedMin(b) {
    if (!b) return 0;
    // Etapa de uma sessão dividida: vale o que o site reservou pra ela, mesmo 0
    // (o que passou do planejado não aumenta o planejado).
    if ((b.etapaDe || b.dividida) && b.minutos != null) return Math.max(0, Math.round(matNum0(b.minutos)));
    if (matNum0(b.minutos) > 0) return Math.round(matNum0(b.minutos));
    if (b.semHorario) return 0;   // sem horário e sem meta de tempo
    var mi = matHHMMtoMin(b.ini), mf = matHHMMtoMin(b.fim);
    if (!isNaN(mi) && !isNaN(mf)) return Math.max(0, Math.round(mf - mi));
    return 0;
  }
  function matStudiedMin(b) {
    if (!b) return 0;
    if (b.minutosFeitos != null) return Math.max(0, Math.round(matNum0(b.minutosFeitos)));
    return b.feito ? matPlannedMin(b) : 0;
  }

  // Agrupa os materiais em atividades (cada uma com suas etapas, na ordem
  // de criação). opts.incluirConcluidas: também as 100% concluídas.
  function matAtividades(opts) {
    opts = opts || {};
    var grupos = {}, ordem = [];
    matLoad().forEach(function (m) {
      if (!m) return;
      var aid = matAtividadeId(m);
      if (!grupos[aid]) {
        grupos[aid] = { id: aid, nome: m.nome, tipo: m.tipo, discId: m.discId || null, discNome: m.discNome || '',
                        conteudoId: m.conteudoId || null, conteudoNome: m.conteudoNome || '', prazo: m.prazo || null,
                        criadoEm: m.criadoEm || '', etapas: [] };
        ordem.push(aid);
      }
      var g = grupos[aid];
      if (!g.prazo && m.prazo) g.prazo = m.prazo;
      g.etapas.push(m);
    });
    var out = ordem.map(function (aid) {
      var g = grupos[aid];
      g.etapas.sort(function (a, b) {
        return (matNum0(a.ordem) - matNum0(b.ordem))
          || String(a.criadoEm || '').localeCompare(String(b.criadoEm || ''))
          || String(a.id).localeCompare(String(b.id));
      });
      g.concluida = g.etapas.every(function (m) { return !!m.concluido; });
      return g;
    });
    if (!opts.incluirConcluidas) out = out.filter(function (g) { return !g.concluida; });
    return out;
  }
  function matEtapasDe(atividadeId) {
    return matLoad().filter(function (m) { return m && matAtividadeId(m) === atividadeId; });
  }
  // Nova etapa numa atividade existente: herda nome, disciplina e conteúdo da
  // etapa-base; só etapa, unidade, total e estimativa são próprios.
  function matNovaEtapa(atividadeId, campos) {
    var base = matEtapasDe(atividadeId)[0];
    if (!base) return null;
    campos = campos || {};
    var key = campos.etapa && MAT_ETAPAS[campos.etapa] ? campos.etapa : 'outro';
    var def = MAT_ETAPAS[key];
    var unidade = campos.unidade || def.unidade;
    var total = matNum0(campos.total);
    if (!(total > 0) && unidade === 'percentual') total = 100;
    var est = matNum0(campos.estimativaMin);
    var m = {
      id: matUid(), nome: base.nome, tipo: campos.tipo || def.tipo,
      etapa: key, etapaNome: String(campos.etapaNome || '').trim() || null,
      unidade: unidade, total: total,
      atividadeId: atividadeId,
      discId: base.discId || null, discNome: base.discNome || null,
      conteudoId: base.conteudoId || null, conteudoNome: base.conteudoNome || null,
      prazo: campos.prazo || null, criadoEm: tzTodayKey(),
      ordem: matEtapasDe(atividadeId).length,
      concluido: false, concluidoEm: null, log: [],
      estimativaMin: est > 0 ? est : null, estimativaBaseMin: est > 0 ? 0 : null
    };
    if (!base.atividadeId) { base.atividadeId = atividadeId; matUpsert(base); }
    matUpsert(m);
    return m;
  }
  function matRemoverAtividade(atividadeId) {
    matSave(matLoad().filter(function (m) { return !(m && matAtividadeId(m) === atividadeId); }));
  }

  // Tempo da etapa a partir das sessões (blocos com materialId) + lançamentos
  // do log com tempo medido que não pertencem a nenhuma dessas sessões
  // (avanços antigos, registrados por outro caminho) — sem contar duas vezes.
  // items: [{ b, wk, date }] (ver TrackerMedSessoes.collectAll) ou [bloco].
  function matTempo(m, items) {
    var linked = {}, realizado = 0, reservado = 0, proximas = [], sessoes = [];
    (items || []).forEach(function (it) {
      var b = it && it.b ? it.b : it;
      if (!b || !m || b.materialId !== m.id) return;
      var date = (it && it.date) || b.data || null;
      var pl = matPlannedMin(b), st = matStudiedMin(b);
      linked[b.id] = 1;
      realizado += st;
      sessoes.push({ b: b, wk: it && it.wk, date: date, planned: pl, studied: st, feito: !!b.feito });
      if (!b.feito) {
        var falta = Math.max(0, pl - st);
        reservado += falta;
        proximas.push({ b: b, wk: it && it.wk, date: date, faltaMin: falta, planned: pl, studied: st });
      }
    });
    (m && Array.isArray(m.log) ? m.log : []).forEach(function (e) {
      if (!e) return;
      var sm = matNum0(e.sessaoMin);
      if (sm > 0 && (!e.blocoId || !linked[e.blocoId])) realizado += sm;
    });
    var byDate = function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); };
    proximas.sort(byDate);
    sessoes.sort(function (a, b) { return byDate(b, a); });
    return { realizadoMin: Math.round(realizado), reservadoMin: Math.round(reservado), proximas: proximas, sessoes: sessoes, nSessoes: sessoes.length };
  }
  function matSituacao(m, tempo) {
    if (!m) return 'nao-iniciada';
    if (m.concluido) return 'concluida';
    if (matPosAtual(m) > 0 || (tempo && tempo.realizadoMin > 0) || (Array.isArray(m.log) && m.log.length > 0)) return 'em-andamento';
    return 'nao-iniciada';
  }
  // Estimativa de tempo restante. fonte: 'manual' (a da aluna, descontando o
  // que ela estudou depois de defini-la) · 'ritmo' (velocidade medida) ·
  // 'proporcao' (tempo gasto × avanço, provisória) · null (sem dados).
  function matEstimativa(m, tempo, allSamples) {
    var st = matStats(m);
    if (m.concluido) return { min: 0, fonte: 'concluida' };
    var realizado = tempo ? matNum0(tempo.realizadoMin) : 0;
    if (matNum0(m.estimativaMin) > 0) {
      var gasto = Math.max(0, realizado - matNum0(m.estimativaBaseMin));
      return { min: Math.max(0, Math.round(matNum0(m.estimativaMin) - gasto)), fonte: 'manual', definida: matNum0(m.estimativaMin) };
    }
    if (st.restante <= 0 && matNum(m.total) > 0) return { min: 0, fonte: 'ritmo' };
    var ri = ritMaterial(m, allSamples);
    if (ri && ri.vel && ri.restanteMin != null) return { min: Math.max(0, Math.round(ri.restanteMin)), fonte: 'ritmo', vel: ri.vel, provisoria: !!ri.vel.provisoria };
    var pos = matPosAtual(m);
    if (realizado > 0 && pos > 0 && st.restante > 0) return { min: Math.max(0, Math.round(realizado * st.restante / pos)), fonte: 'proporcao', provisoria: true };
    return { min: null, fonte: null };
  }
  function matSetEstimativa(id, min, realizadoAtualMin) {
    var m = matGet(id);
    if (!m) return null;
    var v = matNum0(min);
    if (v > 0) { m.estimativaMin = Math.round(v); m.estimativaBaseMin = Math.round(matNum0(realizadoAtualMin)); }
    else { m.estimativaMin = null; m.estimativaBaseMin = null; }
    matUpsert(m);
    return m;
  }

  // Correção de lançamentos do log (os totais são derivados, então corrigir
  // um registro recalcula tudo). Atingiu o total → conclui; caiu abaixo →
  // reabre (a conclusão manual grava um lançamento até o total, então ela
  // só é desfeita se a aluna mexer nesse lançamento).
  function matRecalcConclusao(m) {
    var st = matStats(m);
    if (matNum(m.total) > 0 && st.restante <= 0) { if (!m.concluido) { m.concluido = true; m.concluidoEm = tzTodayKey(); } }
    else if (m.concluido) { m.concluido = false; m.concluidoEm = null; }
  }
  function matLogFind(m, ts) {
    var log = Array.isArray(m.log) ? m.log : [];
    for (var i = 0; i < log.length; i++) { if (log[i] && String(log[i].ts) === String(ts)) return i; }
    return -1;
  }
  function matLogEditar(id, ts, patch) {
    var m = matGet(id);
    if (!m) return null;
    var i = matLogFind(m, ts);
    if (i < 0) return null;
    var e = Object.assign({}, m.log[i]);
    var ateAntes = e.ate != null ? matNum0(e.ate) : null;
    patch = patch || {};
    if (patch.data) e.data = patch.data;
    if (patch.ate != null) {
      var ate = matNum0(patch.ate);
      e.ate = ate;
      if (e.de != null) e.qtd = Math.max(0, ate - matNum0(e.de));
    }
    if (patch.qtd != null) e.qtd = Math.max(0, matNum0(patch.qtd));
    if (patch.sessaoMin !== undefined) { if (matNum0(patch.sessaoMin) > 0) e.sessaoMin = matNum0(patch.sessaoMin); else delete e.sessaoMin; }
    if (patch.blocoId !== undefined) { if (patch.blocoId) e.blocoId = patch.blocoId; else delete e.blocoId; }
    m.log[i] = e;
    if (ateAntes != null && e.ate != null && matNum0(e.ate) !== ateAntes) matLogReencadear(m, i + 1, ateAntes, matNum0(e.ate));
    matRecalcConclusao(m);
    matUpsert(m);
    return m;
  }
  function matLogRemover(id, ts) {
    var m = matGet(id);
    if (!m) return null;
    var i = matLogFind(m, ts);
    if (i >= 0) {
      var rem = m.log[i];
      // Posição em que o log ficava ANTES do lançamento removido.
      var pos = 0;
      for (var k = 0; k < i; k++) { var p = m.log[k]; if (!p) continue; var a = parseFloat(p.ate); pos = isFinite(a) ? a : pos + matNum(p.qtd); }
      m.log.splice(i, 1);
      if (rem && rem.ate != null) matLogReencadear(m, i, matNum0(rem.ate), pos);
      matRecalcConclusao(m);
      matUpsert(m);
    }
    return m;
  }
  // Lançamentos de posição são encadeados (o "de" de um é o "ate" do anterior).
  // Corrigir ou remover um deles re-encadeia os seguintes enquanto a corrente
  // continuar (de === ate anterior), pra que o avanço de cada sessão continue
  // sendo a diferença real — a posição alcançada (último "ate") não muda.
  function matLogReencadear(m, from, ateAntigo, ateNovo) {
    var prevOld = ateAntigo, prevNew = ateNovo;
    for (var j = from; j < m.log.length; j++) {
      var e = m.log[j];
      if (!e || e.ate == null || e.de == null || matNum0(e.de) !== prevOld) break;
      var novo = Object.assign({}, e, { de: prevNew, qtd: Math.max(0, matNum0(e.ate) - prevNew) });
      m.log[j] = novo;
      prevOld = matNum0(e.ate); prevNew = matNum0(e.ate);
    }
  }
  // Lançamentos ligados a uma sessão (bloco), em qualquer material.
  function matLogPorBloco(blocoId) {
    var out = [];
    if (!blocoId) return out;
    matLoad().forEach(function (m) {
      (m && Array.isArray(m.log) ? m.log : []).forEach(function (e) { if (e && e.blocoId === blocoId) out.push({ material: m, entry: e }); });
    });
    return out;
  }
  // Tira de todos os materiais os lançamentos de uma sessão (ao trocar a
  // atividade de um registro ou excluir a sessão).
  function matLogDesvincularBloco(blocoId) {
    var mudou = [];
    if (!blocoId) return mudou;
    matLoad().forEach(function (m) {
      if (!m || !Array.isArray(m.log)) return;
      var antes = m.log.length;
      m.log = m.log.filter(function (e) { return !(e && e.blocoId === blocoId); });
      if (m.log.length !== antes) { matRecalcConclusao(m); matUpsert(m); mudou.push(m.id); }
    });
    return mudou;
  }
  // Avanço a partir do valor digitado: unidades de posição (página, minuto, %)
  // → diferença pra última posição; demais (questões, capítulos, itens) →
  // quantidade. Devolve { qtd, de, ate } ou { erro: 'menor'|'maior' }.
  function matAvancoDePosicao(m, valor) {
    var v = matNum0(valor);
    if (!(v > 0)) return null;
    if (MAT_POS_UNIDS[m.unidade]) {
      var pos = matPosAtual(m);
      if (v <= pos) return { erro: 'menor', pos: pos };
      var total = matNum(m.total);
      if (total > 0 && v > total) return { erro: 'maior', total: total };
      return { qtd: v - pos, de: pos, ate: v };
    }
    return { qtd: v, de: null, ate: null };
  }
  function matPergunta(unidade) {
    return ({ paginas: 'Parou em que página?', minutos: 'Parou em que minuto?', percentual: 'Em que % está agora?',
              capitulos: 'Capítulos concluídos', aulas: 'Aulas concluídas', questoes: 'Questões feitas', itens: 'Itens concluídos' })[unidade] || 'Quanto avançou?';
  }

  // ---- Sessões de todos os planos -------------------------------------
  // Blocos de estudo/revisão do plano em foco (chaves vivas) e dos demais
  // (snapshots), cada um com a data real — base do tempo por atividade e das
  // visões de dia/semana. Só leitura.
  function sessBlocoDate(wk, b) {
    if (b && b.data) return b.data;
    if (!wk || !b || b.dia == null) return null;
    var p = wk.split('-').map(Number);
    if (!p[0]) return null;
    var off = b.dia === 0 ? 6 : b.dia - 1;
    return tzKeyOf(new Date(p[0], p[1] - 1, p[2] + off));
  }
  function sessCollectAll() {
    var planos = ctxPlanos(), foco = ctxFocusId(), store = ctxSnapStore();
    var out = [], seenFoco = false;
    var addPlan = function (plan, p, isFoco) {
      if (!plan || typeof plan !== 'object') return;
      for (var wk in plan) {
        (plan[wk] || []).forEach(function (b) {
          if (!b) return;
          out.push({ b: b, wk: wk, date: sessBlocoDate(wk, b), planoId: p ? p.id : null, planoNome: p ? p.nome : '', foco: isFoco });
        });
      }
    };
    planos.forEach(function (p) {
      if (!p || !p.id) return;
      var isFoco = p.id === foco;
      if (isFoco) seenFoco = true;
      addPlan(isFoco ? jparse(lsGet(LIVE_KEYS.plan), {}) : jparse((store[p.id] || {}).plan, {}), p, isFoco);
    });
    if (!seenFoco) addPlan(jparse(lsGet(LIVE_KEYS.plan), {}), null, true);
    return out;
  }
  window.TrackerMedSessoes = {
    collectAll: sessCollectAll,
    blocoDate: sessBlocoDate,
    plannedMin: matPlannedMin,
    studiedMin: matStudiedMin
  };

  window.TrackerMedMateriais = {
    KEY: MAT_KEY,
    TIPOS: MAT_TIPOS,
    UNIDADES: MAT_UNIDADES,
    load: matLoad,
    save: matSave,
    uid: matUid,
    get: matGet,
    upsert: matUpsert,
    remove: matRemove,
    addAvanco: matAddAvanco,
    concluir: matConcluir,
    reabrir: matReabrir,
    stats: matStats,
    posAtual: matPosAtual,
    mensagens: matMensagens,
    porDisciplina: matPorDisciplina,
    emAndamento: matEmAndamento,
    avancosDoDia: matAvancosDoDia,
    fmtQtd: matFmtQtd,
    fmtUnid: matFmtUnid,
    fmtCurto: matFmtCurto,
    fmtDataBR: matFmtDataBR,
    unidadeLabel: matUnidLabel,
    tipoIcon: matTipoIcon,
    tipoLabel: matTipoLabel,
    // atividades e etapas
    ETAPAS: MAT_ETAPAS,
    SITUACAO_LBL: MAT_SITUACAO_LBL,
    POS_UNIDS: MAT_POS_UNIDS,
    etapaKey: matEtapaKey,
    etapaLabel: matEtapaLabel,
    etapaIcon: matEtapaIcon,
    atividadeId: matAtividadeId,
    atividades: matAtividades,
    etapasDe: matEtapasDe,
    novaEtapa: matNovaEtapa,
    removerAtividade: matRemoverAtividade,
    tempo: matTempo,
    situacao: matSituacao,
    estimativa: matEstimativa,
    setEstimativa: matSetEstimativa,
    logEditar: matLogEditar,
    logRemover: matLogRemover,
    logPorBloco: matLogPorBloco,
    logDesvincularBloco: matLogDesvincularBloco,
    avancoDePosicao: matAvancoDePosicao,
    pergunta: matPergunta,
    plannedMin: matPlannedMin,
    studiedMin: matStudiedMin
  };

  // ---- Conteúdos hierárquicos: Disciplina → Conteúdo/Área → Tópico ------
  // Motor compartilhado dos campos "Conteúdo (opcional)" nos modais de estudo
  // (historico.html e plannerstudy.html). As opções vêm do cadastro feito em
  // disciplinas.html (d.conteudos[].topicos[]): quando a disciplina tem
  // conteúdos cadastrados o aluno escolhe entre eles — o mesmo conteúdo nunca
  // é registrado com nomes diferentes; sem cadastro, ou em matéria avulsa, o
  // campo continua sendo texto livre.
  var HIER_OUTRO = '__outro__';
  function hierConteudosDe(discId) {
    if (!discId) return [];
    var list = jparse(lsGet(LIVE_KEYS.disciplinas), []);
    var d = null;
    for (var i = 0; i < list.length; i++) { if (list[i] && list[i].id === discId) { d = list[i]; break; } }
    return ((d && d.conteudos) || []).filter(function (c) { return c && c.id && c.nome; });
  }
  function hierRotulo(contNome, topNome) { return topNome ? contNome + ' — ' + topNome : (contNome || ''); }
  // Casa um texto livre antigo com o cadastro ("Cardiologia — SCA", "SCA"…),
  // pra registros anteriores à estrutura hierárquica pré-selecionarem certo.
  function hierAcharPorTexto(conteudos, texto) {
    function norm(s) { return String(s == null ? '' : s).trim().toLowerCase(); }
    var alvo = norm(texto);
    if (!alvo) return null;
    for (var i = 0; i < conteudos.length; i++) {
      var c = conteudos[i];
      var tops = c.topicos || [];
      for (var j = 0; j < tops.length; j++) {
        var t = tops[j];
        if (t && t.nome && (alvo === norm(hierRotulo(c.nome, t.nome)) || alvo === norm(t.nome))) {
          return { conteudoId: c.id, topicoId: t.id };
        }
      }
      if (alvo === norm(c.nome)) return { conteudoId: c.id, topicoId: null };
    }
    return null;
  }
  // Controlador de um par de selects dependentes + fallback de texto livre.
  // ids: { sel, topico, selWrap, livreWrap, livre, hint? } — ids de elementos.
  function hierCtrl(ids) {
    function el(k) { return ids[k] ? document.getElementById(ids[k]) : null; }
    function mostrar(elm, on) { if (elm) elm.style.display = on ? '' : 'none'; }
    var ctrl = { conteudos: [], soLivre: true };

    function topicosDe(cid) {
      for (var i = 0; i < ctrl.conteudos.length; i++) {
        if (ctrl.conteudos[i].id === cid) {
          return (ctrl.conteudos[i].topicos || []).filter(function (t) { return t && t.id && t.nome; });
        }
      }
      return [];
    }
    function renderTopicos(topicoId) {
      var top = el('topico');
      var cid = el('sel').value;
      if (!cid || cid === HIER_OUTRO) {
        top.innerHTML = '<option value="">' + (cid === HIER_OUTRO ? '—' : '— escolha o conteúdo —') + '</option>';
        top.disabled = true;
        return;
      }
      var tops = topicosDe(cid);
      if (!tops.length) {
        top.innerHTML = '<option value="">— sem tópicos cadastrados —</option>';
        top.disabled = true;
        return;
      }
      top.innerHTML = '<option value="">— nenhum —</option>' + tops.map(function (t) {
        return '<option value="' + escTxt(t.id) + '"' + (t.id === topicoId ? ' selected' : '') + '>' + escTxt(t.nome) + '</option>';
      }).join('');
      top.disabled = false;
    }

    // onchange do select de conteúdo: repovoa os tópicos daquele conteúdo e
    // alterna o texto livre (opção "Outro").
    ctrl.onConteudoChange = function () {
      var outro = el('sel').value === HIER_OUTRO;
      mostrar(el('livreWrap'), outro);
      mostrar(el('hint'), false);
      if (outro) { var lv = el('livre'); if (lv) lv.focus(); }
      renderTopicos(null);
    };

    // Monta os campos pra disciplina. pre = { conteudoId, topicoId, texto } —
    // valores já gravados no estudo aparecem pré-selecionados.
    ctrl.montar = function (discId, pre) {
      pre = pre || {};
      ctrl.conteudos = hierConteudosDe(discId);
      ctrl.soLivre = !ctrl.conteudos.length;
      el('livre').value = '';
      if (ctrl.soLivre) {
        mostrar(el('selWrap'), false);
        mostrar(el('livreWrap'), true);
        mostrar(el('hint'), !!discId); // disciplina sem cadastro: aponta pra disciplinas.html
        el('livre').value = pre.texto || '';
        return;
      }
      var conteudoId = pre.conteudoId || null, topicoId = pre.topicoId || null;
      var valido = false;
      for (var i = 0; i < ctrl.conteudos.length; i++) { if (ctrl.conteudos[i].id === conteudoId) { valido = true; break; } }
      if (!valido) { conteudoId = null; topicoId = null; }
      if (!conteudoId && pre.texto) {
        var m = hierAcharPorTexto(ctrl.conteudos, pre.texto);
        if (m) { conteudoId = m.conteudoId; topicoId = m.topicoId; }
      }
      var usarOutro = !conteudoId && !!String(pre.texto == null ? '' : pre.texto).trim();
      mostrar(el('selWrap'), true);
      mostrar(el('hint'), false);
      el('sel').innerHTML = '<option value="">— nenhum —</option>' + ctrl.conteudos.map(function (c) {
        return '<option value="' + escTxt(c.id) + '"' + (c.id === conteudoId ? ' selected' : '') + '>' + escTxt(c.nome) + '</option>';
      }).join('') + '<option value="' + HIER_OUTRO + '"' + (usarOutro ? ' selected' : '') + '>✎ Outro (texto livre)</option>';
      mostrar(el('livreWrap'), usarOutro);
      if (usarOutro) el('livre').value = pre.texto;
      renderTopicos(topicoId);
    };

    // Lê a escolha atual → { conteudoId, topicoId, conteudo (texto exibido) }.
    ctrl.ler = function () {
      if (ctrl.soLivre || el('sel').value === HIER_OUTRO) {
        return { conteudoId: null, topicoId: null, conteudo: (el('livre').value || '').trim() };
      }
      var cid = el('sel').value || null;
      var cont = null;
      for (var i = 0; i < ctrl.conteudos.length; i++) { if (ctrl.conteudos[i].id === cid) { cont = ctrl.conteudos[i]; break; } }
      if (!cont) return { conteudoId: null, topicoId: null, conteudo: '' };
      var top = el('topico');
      var t = null;
      if (!top.disabled && top.value) {
        var tops = topicosDe(cid);
        for (var j = 0; j < tops.length; j++) { if (tops[j].id === top.value) { t = tops[j]; break; } }
      }
      return { conteudoId: cont.id, topicoId: t ? t.id : null, conteudo: hierRotulo(cont.nome, t && t.nome) };
    };

    return ctrl;
  }

  window.TrackerMedConteudos = {
    OUTRO: HIER_OUTRO,
    daDisciplina: hierConteudosDe,
    rotulo: hierRotulo,
    acharPorTexto: hierAcharPorTexto,
    ctrl: hierCtrl
  };

  // ---- Agenda automática: afazeres que nascem do planejamento ------------
  // Cada matéria com sessão de ESTUDO planejada num dia gera o afazer "Estudo
  // de X"; cada matéria estudada no dia, ou com revisão programada nele, gera
  // "Revisão de X". Esses afazeres NÃO são gravados: são calculados a cada
  // desenho a partir do plano em foco (trackermed.plan.v1). Por isso não
  // duplicam entre aparelhos e acompanham sozinhos o que muda no Planejamento.
  // O estado (feito, tempo, modalidades, simulado) é o das próprias sessões:
  //   · "Estudo de X" = as sessões de estudo PLANEJADAS de X no dia (blocos sem
  //     `extra`). Fica feito quando todas estão encerradas. O previsto vem de
  //     `b.previsto`, guardado na primeira vez que a sessão recebe tempo ou é
  //     registrada (o registro muda data, horário e conteúdo do bloco); antes
  //     disso, do próprio bloco.
  //   · "Revisão de X" = as revisões espaçadas de X previstas pro dia (blocos
  //     de revisão programados — a data prevista é a da entrada do feed). Sem
  //     nenhuma, é uma revisão livre, feita quando há um registro de revisão de
  //     X naquele dia. Nunca dobra: a revisão programada É o afazer.
  // Único dado gravado aqui: a revisão livre dispensada num dia, um registro
  // de trackermed.tarefas.v1 com `dispensada: true` e id fixo (o mesmo em
  // qualquer aparelho, então a sincronização junta em vez de duplicar).
  //
  // Formato de um afazer automático (o que doDia devolve):
  //   { id: 'afz-AAAA-MM-DD-e|r-<matéria>', auto: true, tipo: 'estudo'|'revisao',
  //     data, key, discId, nome, texto, estado: 'pendente'|'parcial'|'feito'|'transferido',
  //     feito, previstoMin, feitoMin, livre (revisão sem programada), blocos: [
  //       { id, wk, b, prev, data, feitoMin, feito, transferido, sims } ],
  //     extrasMin, cedo }
  var AG_PLAN = 'trackermed.plan.v1';
  var AG_DISC = 'trackermed.disciplinas.v1';
  var AG_SIM = 'trackermed.simulados.v2';
  var AG_FEED = 'historicoEstudos';
  var AG_PEND = 'trackermed.planner.pendDispensados.v1';
  // "Revisão de X" também quando não há revisão programada de X no dia.
  var AG_REV_LIVRE = true;
  // Quantos dias pra trás o "ficou pendente" de hoje procura.
  var AG_PEND_DIAS = 7;
  // Modalidades de estudo de uma sessão (seleção múltipla no registro). As de
  // questões (`q`) não são gravadas no bloco: valem os registros de Simulados
  // ligados à sessão (sessaoBlocoId), que guardam os números.
  var AG_MODALIDADES = [
    { k: 'leitura',    icon: '📖', nome: 'Leitura' },
    { k: 'resumo',     icon: '✍️', nome: 'Elaboração de resumo' },
    { k: 'simulado',   icon: '📝', nome: 'Simulado', q: true },
    { k: 'questoes',   icon: '✅', nome: 'Bloco de questões', q: true },
    { k: 'video',      icon: '🎬', nome: 'Videoaula' },
    { k: 'flashcards', icon: '🃏', nome: 'Flashcards' },
    { k: 'mapa',       icon: '🧠', nome: 'Mapa mental' },
    { k: 'outro',      icon: '✦',  nome: 'Outra' }
  ];
  var AG_MOD = {};
  AG_MODALIDADES.forEach(function (m) { AG_MOD[m.k] = m; });

  function agPad(n) { return (n < 10 ? '0' : '') + n; }
  function agNorm(s) {
    var t = String(s == null ? '' : s);
    try { t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
    return t.toLowerCase().replace(/\s+/g, ' ').trim();
  }
  function agHash(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }
  function agParse(k) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : null;
  }
  function agKey(d) { return d.getFullYear() + '-' + agPad(d.getMonth() + 1) + '-' + agPad(d.getDate()); }
  function agMaisDias(k, n) { var d = agParse(k); if (!d) return null; d.setDate(d.getDate() + n); return agKey(d); }
  function agSemana(k) { var d = agParse(k); if (!d) return null; d.setDate(d.getDate() - (d.getDay() + 6) % 7); return agKey(d); }
  function agBrIso(br) { var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(br || ''); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; }
  function agMin(t) {
    var p = String(t || '').split(':'), h = parseInt(p[0], 10), m = parseInt(p[1], 10);
    return isFinite(h) ? h * 60 + (isFinite(m) ? m : 0) : NaN;
  }
  function agHHMM(min) { min = Math.max(0, Math.min(24 * 60 - 1, Math.round(min))); return agPad(Math.floor(min / 60)) + ':' + agPad(min % 60); }
  function agFmtMin(min) {
    min = Math.max(0, Math.round(min || 0));
    var h = Math.floor(min / 60), m = min % 60;
    return h > 0 ? h + 'h' + agPad(m) : m + 'min';
  }
  // ---- Sessão sem horário -------------------------------------------------
  // Matéria marcada num dia sem início nem término: `semHorario: true` com
  // `horaEstimada: true` (o resto do site já mostra "sem horário" pra isso) e
  // ini = fim = '00:00', só um marcador que não ocupa a grade e não quebra uma
  // versão antiga do site aberta em outro aparelho. `minutos` é a meta de tempo:
  // 0 = sem meta, é só a intenção de estudar a matéria no dia, e qualquer estudo
  // registrado nela conta como feito. Com meta, conta como uma sessão comum.
  // Registrada com o horário digitado, perde o `horaEstimada` e passa a aparecer
  // na grade, no horário em que foi feita; o previsto guarda `semHorario`.
  var AG_SH_HORA = '00:00';
  function agSemHorario(b) { return !!(b && b.semHorario); }
  function agSemMeta(b) { return agSemHorario(b) && !(parseInt(b.minutos, 10) > 0); }
  // Vai na faixa "sem horário" do dia (sem horário marcado nem registrado).
  function agNaFaixa(b) { return agSemHorario(b) && !!b.horaEstimada; }
  // Tira o horário de um bloco (muta e devolve): `meta` em minutos, 0 = sem meta.
  function agTirarHorario(b, meta) {
    b.semHorario = true; b.horaEstimada = true;
    b.ini = AG_SH_HORA; b.fim = AG_SH_HORA;
    b.minutos = Math.max(0, Math.round(Number(meta) || 0));
    delete b.horarioManual;
    return b;
  }
  // Dá um horário a um bloco sem horário (muta e devolve): o tempo planejado
  // passa a ser o do horário.
  function agPorHorario(b, ini, fim) {
    var era = agSemHorario(b);
    delete b.semHorario; delete b.horaEstimada;
    b.ini = ini; b.fim = fim;
    if (era && !(b.etapaDe || b.dividida) && !b.feito && !(Number(b.minutosFeitos) > 0)) delete b.minutos;
    return b;
  }
  function agPlanejado(b) {
    var m = parseInt(b && b.minutos, 10);
    if (m > 0 || (m === 0 && (b.etapaDe || b.dividida))) return m;
    if (agSemHorario(b)) return 0;
    var a = agMin(b && b.ini), z = agMin(b && b.fim);
    return (isFinite(a) && isFinite(z) && z > a) ? z - a : 0;
  }
  function agFeitoMin(b) {
    if (b && b.minutosFeitos != null && b.minutosFeitos !== '') return Math.max(0, Math.round(Number(b.minutosFeitos) || 0));
    return b && b.feito ? agPlanejado(b) : 0;
  }
  function agDataBloco(wk, b) {
    if (b && b.data) return b.data;
    if (!wk || !b || b.dia == null) return null;
    return agMaisDias(wk, b.dia === 0 ? 6 : b.dia - 1);
  }
  function agEhRev(b) { return !!(b && (b.tipo === 'revisao' || b.revisao)); }
  // Revisão espaçada que estava no calendário (não nasceu de um registro).
  function agProgramada(b) { return agEhRev(b) && !b.extra && !b.registroRev && !b.fromTimer; }
  // Sessão de estudo que veio do planejamento (gerada, reservada, transferida).
  function agPlanejada(b) { return !!(b && b.tipo === 'estudo' && !b.extra); }
  function agUid() { return 'b-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6); }

  function agDiscs() { var l = jparse(lsGet(AG_DISC), []); return Array.isArray(l) ? l.filter(function (d) { return d && d.id; }) : []; }
  // Índice das disciplinas: por id e pelo nome exato (sem acento/caixa). Nome
  // repetido não vale (não dá pra saber qual é).
  function agIndice(discs) {
    var porId = {}, porNome = {}, dup = {};
    (discs || agDiscs()).forEach(function (d) {
      porId[d.id] = d;
      var n = agNorm(d.nome);
      if (!n) return;
      if (porNome[n] && porNome[n].id !== d.id) dup[n] = 1;
      porNome[n] = d;
    });
    Object.keys(dup).forEach(function (n) { delete porNome[n]; });
    return { porId: porId, porNome: porNome };
  }
  function agDiscDe(b, ix) {
    if (b.discId && ix.porId[b.discId]) return ix.porId[b.discId];
    var n = agNorm(b.matNome);
    return n ? (ix.porNome[n] || null) : null;
  }
  function agChave(b, ix) {
    var d = agDiscDe(b, ix);
    if (d) return 'd' + d.id;
    if (b.discId) return 'd' + b.discId;
    return 'n' + agHash(agNorm(b.matNome || 'estudo'));
  }
  function agNome(b, ix) {
    var d = agDiscDe(b, ix);
    return d ? (d.nome || 'Sem nome') : (b.matNome || (agEhRev(b) ? 'Revisão' : 'Estudo'));
  }

  // O que estava planejado numa sessão de estudo.
  function agPrevistoDe(wk, b) {
    var p = b && b.previsto;
    if (p && p.data) return p;
    return {
      data: agDataBloco(wk, b), ini: b.horaEstimada ? '' : (b.ini || ''), fim: b.horaEstimada ? '' : (b.fim || ''),
      minutos: b.etapaDe ? agDur(b) : agPlanejado(b), conteudo: b.conteudo || '', conteudoId: b.conteudoId || null, topicoId: b.topicoId || null,
      discId: b.discId || null, matNome: b.matNome || null, semHorario: agSemHorario(b)
    };
  }
  // Guarda o previsto na primeira vez que a sessão planejada recebe tempo ou é
  // registrada. Muta e devolve o bloco (quem chama salva). Sessão que já tinha
  // tempo antes desta versão fica sem: o planejado dela já foi sobrescrito.
  // `forcar`: grava mesmo com tempo já registrado (quem chama sabe que os
  // minutos do bloco ainda são os planejados — ex.: reagendar o restante).
  function agGarantirPrevisto(b, wk, forcar) {
    if (!agPlanejada(b) || (b.previsto && b.previsto.data)) return b;
    if (!forcar && (b.feito || agFeitoMin(b) > 0)) return b;
    var p = agPrevistoDe(wk, b), out = { data: p.data, minutos: p.minutos };
    ['ini', 'fim', 'conteudo', 'conteudoId', 'topicoId', 'discId', 'matNome', 'semHorario'].forEach(function (k) { if (p[k]) out[k] = p[k]; });
    if (out.data) b.previsto = out;
    return b;
  }

  // ---- Sessão dividida em etapas ------------------------------------------
  // Uma sessão planejada pode ser cumprida em pedaços (parou no meio e deixou o
  // resto pra mais tarde): cada pedaço é uma ETAPA, com dia, horário, tempo e
  // atividade próprios, e o planejado continua um só.
  //   etapa 1 = o próprio bloco planejado (raiz), que ganha `dividida: true` e
  //             tem o plano da sessão inteira guardado em `previsto`;
  //   demais  = blocos comuns de estudo com `etapaDe: <id da raiz>`.
  // A ligação mora na etapa, não numa lista na raiz: na sincronização cada bloco
  // é um registro, então registrar a etapa 1 num aparelho e a 2 no outro não
  // sobrescreve nada. O tempo estudado é o de cada bloco (como sempre): somar os
  // blocos dá o total, uma vez só.
  // Outros campos: `modalidadesPrev`/`modalidadePrevOutra` (o que pretende fazer
  // numa etapa ainda não feita), `sessaoEncerradaEm` na raiz (encerrada sem
  // cumprir tudo) e `semEtapa` na raiz (a etapa 1 foi apagada ou foi pra outro
  // dia: ela só guarda o plano, com tempo zero, e não aparece nas listas).
  // `minutos` (reservado) das etapas é ajustado pra que a soma da sessão seja o
  // planejado: o que falta e ainda não tem horário fica na última etapa feita.
  // Sessão sem esses campos é uma etapa só: nada muda pras antigas.
  var AG_TOL = 5;   // diferença (min) que não conta como "faltou"

  function agIndiceEtapas(blocos) {
    var ie = { id: {}, filhos: {} };
    (blocos || []).forEach(function (x) { if (x && x.b && x.b.id) ie.id[x.b.id] = x; });
    (blocos || []).forEach(function (x) {
      var r = x && x.b ? agRaizX(x, ie) : null;
      if (r) (ie.filhos[r.b.id] = ie.filhos[r.b.id] || []).push(x);
    });
    return ie;
  }
  // A raiz de uma etapa (null se não é etapa ou se a sessão original sumiu —
  // aí ela segue como uma sessão comum). A continuação do "Reagendar" de antes
  // das etapas (`reagendadoDe`) também vale como etapa quando ficou no mesmo
  // dia do original: senão o previsto do dia contaria o restante duas vezes.
  function agRaizX(x, ie) {
    var r = null, y = x;
    for (var i = 0; i < 8; i++) {
      var pai = ie.id[y.b.etapaDe || y.b.reagendadoDe];
      if (!pai || pai === y || pai === x || !agPlanejada(pai.b) || !agPlanejada(y.b)) break;
      if (!y.b.etapaDe && (!(pai.b.previsto && pai.b.previsto.data) || agDataBloco(y.wk, y.b) !== pai.b.previsto.data)) break;
      r = y = pai;
    }
    return r;
  }
  function agIE(ctx) { return ctx._ie || (ctx._ie = agIndiceEtapas(ctx.blocos)); }
  function agPlanoIE(plan) {
    var l = [];
    Object.keys(plan || {}).forEach(function (wk) { if (Array.isArray(plan[wk])) plan[wk].forEach(function (b) { if (b && b.id) l.push({ wk: wk, b: b }); }); });
    return agIndiceEtapas(l);
  }
  function agDur(b) {
    var a = agMin(b.ini), z = agMin(b.fim);
    return (isFinite(a) && isFinite(z) && z > a) ? z - a : agPlanejado(b);
  }
  // A sessão a que o bloco pertence, com as etapas em ordem e as contas:
  //   { id, wk, b (raiz), data, ini, fim, conteudo, previstoMin, feitoMin,
  //     marcadoMin, semHorarioMin, faltaMin, alemMin, encerrada, fechada,
  //     etapas: [{ n, id, wk, b, data, dia, ini, fim, dur, feitoMin, feito, aberta, movida }] }
  // null pra sessão que não foi dividida.
  function agSessao(id, ie) {
    var x = ie.id[id];
    if (!x) return null;
    var r = agRaizX(x, ie) || x, filhos = ie.filhos[r.b.id] || [];
    if (!agPlanejada(r.b) || (!r.b.dividida && !filhos.length)) return null;
    var p = agPrevistoDe(r.wk, r.b);
    var etapas = [r].concat(filhos).filter(function (y) { return !y.b.semEtapa; }).map(function (y) {
      var b = y.b, feitoMin = agFeitoMin(b), movida = !b.feito && !!b.transferidoPara, data = agDataBloco(y.wk, b);
      // `dia`: o dia em que a etapa conta nos afazeres. A etapa 1 fica no dia da
      // sessão; as outras, no dia em que foram marcadas.
      return { id: b.id, wk: y.wk, b: b, raiz: y === r, data: data, dia: y === r ? p.data : (agPrevistoDe(y.wk, b).data || data),
               ini: b.horaEstimada ? '' : (b.ini || ''), fim: b.horaEstimada ? '' : (b.fim || ''),
               dur: agDur(b), feitoMin: feitoMin, feito: !!b.feito, movida: movida, aberta: !b.feito && !movida };
    });
    etapas.sort(function (a, b) {
      // Etapa registrada sem horário (o do bloco é só um lugar na grade) vai
      // depois das que têm, na ordem em que foi lançada.
      return String(a.data).localeCompare(String(b.data)) || ((a.b.horaEstimada ? 1 : 0) - (b.b.horaEstimada ? 1 : 0))
        || (a.b.horaEstimada ? String(a.b.criadoEm || '').localeCompare(String(b.b.criadoEm || '')) : (agMin(a.b.ini) || 0) - (agMin(b.b.ini) || 0)) || (a.raiz ? -1 : b.raiz ? 1 : 0);
    });
    var s = { id: r.b.id, wk: r.wk, b: r.b, prev: p, data: p.data, ini: p.ini || '', fim: p.fim || '', conteudo: p.conteudo || '', previstoMin: p.minutos || 0,
              feitoMin: 0, marcadoMin: 0, etapas: etapas, encerrada: !!r.b.sessaoEncerradaEm };
    var abertas = 0;
    etapas.forEach(function (e, i) {
      e.n = i + 1;
      s.feitoMin += e.feitoMin;
      if (!e.feito) s.marcadoMin += Math.max(0, e.dur - e.feitoMin);
      if (e.aberta) abertas++;
    });
    s.faltaMin = Math.max(0, s.previstoMin - s.feitoMin);
    s.alemMin = Math.max(0, s.feitoMin - s.previstoMin);
    s.semHorarioMin = s.encerrada ? 0 : Math.max(0, s.previstoMin - s.feitoMin - s.marcadoMin);
    if (s.semHorarioMin < AG_TOL) s.semHorarioMin = 0;
    s.fechada = s.encerrada || (!abertas && !s.semHorarioMin && s.feitoMin > 0 && !etapas.some(function (e) { return e.movida; }));
    return s;
  }
  function agSessaoDe(id, plan) { return agSessao(id, agPlanoIE(plan || agLerPlano())); }
  function agLerPlano() { var p = jparse(lsGet(AG_PLAN), {}); return p && typeof p === 'object' && !Array.isArray(p) ? p : {}; }
  function agGravarPlano(p) { lsSet(AG_PLAN, JSON.stringify(p)); agAvisar(); }

  // As funções abaixo mexem no objeto do plano recebido (quem chama grava).
  function agAchar(plan, id) {
    var wks = Object.keys(plan);
    for (var i = 0; i < wks.length; i++) {
      var arr = plan[wks[i]] || [];
      for (var j = 0; j < arr.length; j++) if (arr[j] && arr[j].id === id) return { wk: wks[i], i: j, b: arr[j] };
    }
    return null;
  }
  function agTirar(plan, id) { var f = agAchar(plan, id); if (f) plan[f.wk].splice(f.i, 1); return f; }
  // Põe o bloco num dia (e na semana certa) com o horário dado.
  function agPor(plan, b, data, ini, fim) {
    agTirar(plan, b.id);
    var wk = agSemana(data);
    b.data = data; b.dia = agParse(data).getDay();
    if (ini) b.ini = ini;
    if (fim) b.fim = fim;
    if (!Array.isArray(plan[wk])) plan[wk] = [];
    plan[wk].push(b);
    return b;
  }
  // id da sessão (raiz) de um bloco; o próprio, se não é etapa de outra.
  function agRaizId(plan, id) {
    var ie = agPlanoIE(plan), x = ie.id[id], r = x ? agRaizX(x, ie) : null;
    return r ? r.b.id : id;
  }
  // Marca a sessão como dividida (e congela o plano dela). Devolve a raiz.
  // Etapa cuja sessão original sumiu vira ela mesma uma sessão.
  function agDividir(plan, id) {
    var f = agAchar(plan, agRaizId(plan, id));
    if (!f || !agPlanejada(f.b) || (!f.b.feito && f.b.transferidoPara)) return null;
    delete f.b.etapaDe;
    if (!f.b.dividida) {
      agGarantirPrevisto(f.b, f.wk, true);
      f.b.dividida = true;
    }
    return f.b;
  }
  function agMods(b, mods, outra, campo, campoOutra) {
    var l = (mods || []).filter(function (k) { return AG_MOD[k]; });
    if (l.length) b[campo] = l; else delete b[campo];
    if (l.indexOf('outro') >= 0 && outra) b[campoOutra] = outra; else delete b[campoOutra];
  }
  // Etapa nova de uma sessão. e = { data, ini, fim, feita?, feitoMin?, mods?, outra? }
  function agNovaEtapa(plan, raizId, e) {
    var r = agDividir(plan, raizId);
    if (!r) return null;
    delete r.sessaoEncerradaEm;
    var b = { id: agUid(), tipo: 'estudo', etapaDe: r.id, discId: r.discId || null, conteudo: r.conteudo || '', conteudoId: r.conteudoId || null, topicoId: r.topicoId || null,
              feito: false, auto: false, manual: true, criadoEm: new Date().toISOString() };
    if (r.matNome) b.matNome = r.matNome;
    if (!b.conteudo && r.previsto && r.previsto.conteudo) { b.conteudo = r.previsto.conteudo; b.conteudoId = r.previsto.conteudoId || null; b.topicoId = r.previsto.topicoId || null; }
    agPor(plan, b, e.data, e.ini, e.fim);
    b.minutos = agDur(b);
    if (e.feita) agEtapaFeita(b, e);
    else agMods(b, e.mods, e.outra, 'modalidadesPrev', 'modalidadePrevOutra');
    return b;
  }
  function agEtapaFeita(b, e) {
    b.feito = true;
    b.minutosFeitos = e.feitoMin > 0 ? Math.round(e.feitoMin) : agDur(b);
    b.encerradoEm = new Date().toISOString();
    agMods(b, (e.mods || []).filter(function (k) { return AG_MOD[k] && !AG_MOD[k].q; }), e.outra, 'modalidades', 'modalidadeOutra');
    delete b.modalidadesPrev; delete b.modalidadePrevOutra; delete b.horaEstimada;
  }
  // Tira a etapa 1 da raiz, que passa a só guardar o plano da sessão.
  function agEsvaziarRaiz(plan, r) {
    var p = r.previsto || {};
    ['modalidades', 'modalidadeOutra', 'modalidadesPrev', 'modalidadePrevOutra', 'notas', 'recurso', 'encerradoEm', 'horaEstimada', 'horarioManual', 'transferidoPara', 'transferidoEm', 'reagendadoPara', 'revisar'].forEach(function (k) { delete r[k]; });
    r.materialId = null;
    r.feito = false; r.minutosFeitos = 0; r.minutos = 0; r.semEtapa = true;
    var ini = p.ini || r.ini || '00:00';
    agPor(plan, r, p.data || r.data, ini, ini);
  }
  // Move (ou muda o horário de) uma etapa. A etapa 1 ainda não feita que vai pra
  // outro dia vira uma etapa própria: o plano da sessão fica no dia original.
  // `semAjuste`: quem chama ainda vai mexer em outras etapas e ajusta no fim.
  function agMoverEtapa(plan, id, data, ini, fim, semAjuste) {
    var f = agAchar(plan, id);
    if (!f) return null;
    var b = f.b, r = b.dividida ? b : null;
    if (r && !b.feito && !agFeitoMin(b) && r.previsto && r.previsto.data && r.previsto.data !== data) {
      var nova = agNovaEtapa(plan, r.id, { data: data, ini: ini, fim: fim, mods: b.modalidadesPrev, outra: b.modalidadePrevOutra });
      if (b.materialId) nova.materialId = b.materialId;
      agEsvaziarRaiz(plan, r);
      b = nova;
    } else {
      agPor(plan, b, data, ini, fim);
      delete b.horaEstimada;
      if (!b.feito && !r && !agFeitoMin(b)) delete b.previsto;
    }
    if (!semAjuste) agAjustar(plan, b.id);
    return b;
  }
  // Arruma a sessão depois de uma mudança: reservado das etapas somando o
  // planejado, e sessão sem etapa nenhuma (volta ao plano original) ou só com a
  // primeira, por fazer e do tamanho do plano, deixa de ser dividida.
  function agAjustar(plan, id) {
    var s = agSessao(id, agPlanoIE(plan));
    if (!s) return null;
    var r = s.b;
    var unica = s.etapas.length === 1 ? s.etapas[0] : null;
    if (!s.etapas.length || (unica && unica.raiz && !unica.feito && !unica.feitoMin && !s.semHorarioMin)) {
      agDesfazerDivisao(plan, r, !unica);
      return null;
    }
    if (r.semEtapa) { r.minutos = 0; r.minutosFeitos = 0; }
    var saldo = s.previstoMin, sobra = Math.max(0, s.previstoMin - s.feitoMin - s.marcadoMin), ultima = null;
    s.etapas.forEach(function (e) {
      e.res = e.dur;
      if (!e.feito) return;
      e.res = Math.min(e.feitoMin, saldo);
      saldo -= e.res; ultima = e;
    });
    ultima = ultima || s.etapas.filter(function (e) { return e.raiz; })[0] || s.etapas[0];
    s.etapas.forEach(function (e) {
      if (e.movida) return;
      var m = e.res + (e === ultima ? sobra : 0);
      if (e.b.minutos !== m) e.b.minutos = m;
      if (e.feito && e.b.minutosFeitos == null) e.b.minutosFeitos = e.feitoMin;
    });
    return s;
  }
  function agDesfazerDivisao(plan, r, restaurar) {
    var p = r.previsto;
    ['dividida', 'semEtapa', 'sessaoEncerradaEm', 'minutosFeitos', 'modalidadesPrev', 'modalidadePrevOutra', 'encerradoEm', 'horarioManual'].forEach(function (k) { delete r[k]; });
    r.feito = false;
    if (!restaurar) { r.minutos = agDur(r); delete r.previsto; return; }
    if (p && p.data) {
      if (p.minutos) r.minutos = p.minutos; else delete r.minutos;
      if (p.conteudo) { r.conteudo = p.conteudo; r.conteudoId = p.conteudoId || null; r.topicoId = p.topicoId || null; }
      agPor(plan, r, p.data, p.ini || r.ini, p.fim || r.fim);
      if (!p.ini) r.horaEstimada = true;
      delete r.previsto;
    }
  }
  // Apaga uma etapa: só ela sai; o tempo dela volta a faltar.
  function agApagarEtapa(plan, id, semAjuste) {
    var f = agAchar(plan, id);
    if (!f) return false;
    var raizId = agRaizId(plan, id);
    agDividir(plan, raizId);
    if (raizId !== id) agTirar(plan, id); else agEsvaziarRaiz(plan, f.b);
    var r = agAchar(plan, raizId), s = agSessao(raizId, agPlanoIE(plan));
    if (r && s && !s.feitoMin) delete r.b.sessaoEncerradaEm;
    if (!semAjuste) agAjustar(plan, raizId);
    return true;
  }
  // Encerra a sessão com o que foi feito: as etapas marcadas e não começadas
  // saem da agenda. Devolve os ids que saíram.
  function agEncerrarSessao(plan, id) {
    var r = agDividir(plan, id);
    if (!r) return [];
    var s = agSessao(r.id, agPlanoIE(plan)), sairam = [];
    s.etapas.forEach(function (e) {
      if (!e.aberta) return;
      if (e.feitoMin > 0) { e.b.feito = true; return; }
      sairam.push(e.id);
      if (e.raiz) agEsvaziarRaiz(plan, r); else agTirar(plan, e.id);
    });
    r.sessaoEncerradaEm = new Date().toISOString();
    agAjustar(plan, r.id);
    return sairam;
  }
  // Reabre: sem o que falta, a última etapa volta a ficar em aberto (o tempo fica).
  function agReabrirSessao(plan, id) {
    var s = agSessao(id, agPlanoIE(plan));
    if (!s) return false;
    delete s.b.sessaoEncerradaEm;
    s = agSessao(id, agPlanoIE(plan));
    if (s.fechada) { var u = s.etapas[s.etapas.length - 1]; u.b.feito = false; if (u.b.minutosFeitos == null) u.b.minutosFeitos = u.feitoMin; }
    agAjustar(plan, s.id);
    return true;
  }
  // Traz pra um dia o que ficou sem fazer: etapas marcadas (mudam de dia, sem
  // perder a ligação) e o tempo que ainda não tinha horário (vira etapa).
  //   o = { etapas: [ids], semHorario: [ids de raiz] } → { n, cursor }
  function agTrazerEtapas(plan, o, destino, cursor) {
    var n = 0, ultima = {};   // última etapa trazida de cada sessão: { b, fim }
    function vaga(dur) {
      dur = Math.max(AG_TOL, Math.min(dur, 24 * 60 - 1));
      var ini = Math.max(0, Math.min(cursor, 24 * 60 - 1 - dur));
      cursor = ini + dur;
      return { ini: agHHMM(ini), fim: agHHMM(ini + dur) };
    }
    (o.etapas || []).forEach(function (id) {
      var f = agAchar(plan, id);
      if (!f || f.b.feito) return;
      var b = f.b, feitoMin = agFeitoMin(b), falta = agDur(b) - feitoMin, raizId = agRaizId(plan, id);
      if (falta <= 0) { b.feito = true; agAjustar(plan, raizId); return; }
      var v = vaga(falta);
      if (feitoMin > 0) {
        b.feito = true;
        b = agNovaEtapa(plan, raizId, { data: destino, ini: v.ini, fim: v.fim, mods: b.modalidadesPrev, outra: b.modalidadePrevOutra });
        agAjustar(plan, raizId);
      } else b = agMoverEtapa(plan, id, destino, v.ini, v.fim);
      ultima[raizId] = { b: b, fim: cursor };
      n++;
    });
    (o.semHorario || []).forEach(function (id) {
      var s = agSessao(id, agPlanoIE(plan));
      if (!s || s.fechada || !s.semHorarioMin) return;
      var u = ultima[id], v = vaga(s.semHorarioMin);
      // Logo depois de uma etapa da mesma sessão: é a mesma etapa, mais comprida.
      if (u && agMin(v.ini) === u.fim) u.b.fim = v.fim;
      else { agNovaEtapa(plan, id, { data: destino, ini: v.ini, fim: v.fim }); n++; }
      agAjustar(plan, id);
    });
    return { n: n, cursor: cursor };
  }
  // O que ficou por fazer antes de `hoje` nas sessões divididas (pra
  // transferência do Planejamento): uma linha por sessão.
  function agEtapasPendentes(plan, hoje, dispensados) {
    var ie = agPlanoIE(plan), out = [], vistos = {};
    dispensados = dispensados || {};
    Object.keys(ie.id).forEach(function (id) {
      var s = agSessao(id, ie);
      if (!s || vistos[s.id]) return;
      vistos[s.id] = 1;
      if (s.fechada) return;
      var ab = s.etapas.filter(function (e) { return e.aberta && e.data < hoje && !dispensados[e.id] && e.dur > e.feitoMin; });
      var semH = s.data < hoje && !dispensados[s.id] ? s.semHorarioMin : 0;
      var falta = ab.reduce(function (t, e) { return t + e.dur - e.feitoMin; }, 0) + semH;
      if (falta > 0) out.push({ sessao: s, data: s.data, faltaMin: falta, etapas: ab.map(function (e) { return e.id; }), semHorario: semH ? [s.id] : [] });
    });
    return out;
  }
  // 'etapa 2 de 3' ('etapa 1', se por enquanto só há uma) de um bloco, dado o plano a que ele pertence ('' se não é).
  function agRotuloEtapa(id, plan) {
    var s = agSessao(id, plan && plan.filhos ? plan : agPlanoIE(plan || agLerPlano()));
    if (!s) return '';
    var e = s.etapas.filter(function (y) { return y.id === id; })[0];
    return e ? 'etapa ' + e.n + (s.etapas.length > 1 ? ' de ' + s.etapas.length : '') : '';
  }
  // Tarefas ligadas a etapas que saíram passam pra sessão (não ficam órfãs).
  function agTarefasParaRaiz(ids, raizId) {
    var set = {}, mudou = false;
    (ids || []).forEach(function (id) { if (id !== raizId) set[id] = 1; });
    var arr = tarLoad();
    arr.forEach(function (t) {
      if (!t.vinculo || !set[t.vinculo.blocoId]) return;
      t.vinculo = Object.assign({}, t.vinculo, { blocoId: raizId });
      mudou = true;
    });
    if (mudou) tarSave(arr);
  }

  // Tudo o que as contas de um dia precisam, lido uma vez.
  function agContexto() {
    var plan = jparse(lsGet(AG_PLAN), {});
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) plan = {};
    var ix = agIndice();
    var feed = {};
    var fl = jparse(lsGet(AG_FEED), []);
    if (Array.isArray(fl)) fl.forEach(function (r) { if (r && r.id) feed[r.id] = r; });
    var sims = jparse(lsGet(AG_SIM), []);
    if (!Array.isArray(sims)) sims = [];
    var simsPorBloco = {};
    sims.forEach(function (s) {
      if (!s || !s.sessaoBlocoId || (s.status && s.status !== 'realizado')) return;
      (simsPorBloco[s.sessaoBlocoId] = simsPorBloco[s.sessaoBlocoId] || []).push(s);
    });
    var blocos = [];
    Object.keys(plan).forEach(function (wk) {
      var arr = plan[wk];
      if (!Array.isArray(arr)) return;
      arr.forEach(function (b) {
        if (!b || !b.id || (b.tipo !== 'estudo' && !agEhRev(b))) return;
        var data = agDataBloco(wk, b), prev = data;
        if (agPlanejada(b)) prev = agPrevistoDe(wk, b).data || data;
        else if (agProgramada(b)) {
          var r = b.revHistId ? feed[b.revHistId] : null;
          prev = (r && r.scheduled && agBrIso(r.data)) || data;
        }
        blocos.push({ wk: wk, b: b, data: data, prev: prev });
      });
    });
    var disp = {};
    tarLoad().forEach(function (t) { if (t && t.dispensada) disp[t.id] = 1; });
    var pd = jparse(lsGet(AG_PEND), []);
    var pendDisp = {};
    if (Array.isArray(pd)) pd.forEach(function (id) { pendDisp[id] = 1; });
    return { plan: plan, ix: ix, feed: feed, simsPorBloco: simsPorBloco, blocos: blocos, disp: disp, pendDisp: pendDisp, hoje: tzTodayKey() };
  }

  function agIdDe(D, tipo, key) { return 'afz-' + D + '-' + tipo + '-' + key; }
  function agDiaDoId(id) { var m = /^afz-(\d{4}-\d{2}-\d{2})-/.exec(id || ''); return m ? m[1] : null; }

  function agDoDia(D, ctx) {
    ctx = ctx || agContexto();
    var g = {}, ordem = [];
    function grupo(x) {
      var key = agChave(x.b, ctx.ix);
      if (!g[key]) {
        var d = agDiscDe(x.b, ctx.ix);
        g[key] = { key: key, nome: agNome(x.b, ctx.ix), discId: d ? d.id : (x.b.discId || null), matNome: d ? null : (x.b.matNome || null), est: [], prog: [], livres: [], extras: [], cedo: 24 * 60 + 1, cedoRev: 24 * 60 + 1 };
        ordem.push(key);
      }
      return g[key];
    }
    var soltas = [];
    ctx.blocos.forEach(function (x) {
      var b = x.b;
      if (agPlanejada(b)) {
        if (x.prev !== D) return;
        var pv = agPrevistoDe(x.wk, b), gr = grupo(x), ini = pv.semHorario ? -1 : agMin(pv.ini);
        gr.est.push(x);
        if (isFinite(ini)) gr.cedo = Math.min(gr.cedo, ini);
      } else if (b.tipo === 'estudo') {
        if (x.data === D) soltas.push(x);
      } else if (agProgramada(b)) {
        if (x.prev !== D) return;
        var gp = grupo(x), ir = agMin(b.ini);
        gp.prog.push(x);
        gp.cedoRev = Math.min(gp.cedoRev, isFinite(ir) ? ir : 24 * 60);
      } else if (x.data === D) soltas.push(x);
    });
    // Sessões avulsas (registradas sem planejamento) entram no realizado da
    // matéria só se ela tem afazer no dia.
    soltas.forEach(function (x) {
      var gr = g[agChave(x.b, ctx.ix)];
      if (!gr) return;
      if (agEhRev(x.b)) gr.livres.push(x); else gr.extras.push(x);
    });
    ordem.sort(function (a, b) {
      var ga = g[a], gb = g[b];
      var ka = ga.est.length ? ga.cedo : 24 * 60 + 2 + ga.cedoRev, kb = gb.est.length ? gb.cedo : 24 * 60 + 2 + gb.cedoRev;
      return (ka - kb) || String(ga.nome).localeCompare(String(gb.nome));
    });
    var out = [];
    ordem.forEach(function (key) {
      var gr = g[key];
      var est = gr.est.length ? agItemEstudo(gr, D, ctx) : null;
      if (est) out.push(est);
      // Revisão livre só acompanha estudo que ficou no dia (não o transferido).
      if (gr.prog.length || (AG_REV_LIVRE && est && est.estado !== 'transferido')) {
        var it = agItemRevisao(gr, D, ctx);
        if (!(it.livre && ctx.disp[it.id + '-x'])) out.push(it);
      }
    });
    return out;
  }
  // Sessão dividida do bloco (null se não foi dividida). Guardada no contexto.
  function agSess(id, ctx) {
    var ie = agIE(ctx), x = ie.id[id];
    if (!x) return null;
    var r = agRaizX(x, ie) || x, c = ctx._sess || (ctx._sess = {});
    if (!(r.b.id in c)) c[r.b.id] = agSessao(r.b.id, ie);
    return c[r.b.id];
  }
  // `faltaMin`: quanto deste bloco ainda está por fazer no dia dele. Na sessão
  // dividida a raiz responde também pelo tempo que ficou sem horário.
  function agBlocoInfo(x, ctx) {
    var b = x.b, s = agPlanejada(b) ? agSess(b.id, ctx) : null, e = null;
    if (s) e = s.etapas.filter(function (y) { return y.id === b.id; })[0] || null;
    var bi = { id: b.id, wk: x.wk, b: b, prev: agPlanejada(b) ? agPrevistoDe(x.wk, b) : null, data: x.data,
             feitoMin: agFeitoMin(b), feito: !!b.feito, transferido: !b.feito && !!b.transferidoPara,
             sims: ctx.simsPorBloco[b.id] || [], sessao: s, etapa: e, raiz: !!s && s.id === b.id };
    if (s) {
      bi.transferido = !!(e && e.movida);
      bi.faltaMin = s.fechada ? 0 : ((e && e.aberta ? Math.max(0, e.dur - e.feitoMin) : 0) + (bi.raiz ? s.semHorarioMin : 0));
      bi.aberto = !s.fechada && ((e && e.aberta) || (bi.raiz && s.semHorarioMin > 0));
    } else {
      bi.aberto = !bi.feito && !bi.transferido;
      bi.faltaMin = bi.aberto && bi.prev ? Math.max(0, (bi.prev.minutos || 0) - bi.feitoMin) : 0;
    }
    // Sem horário e sem meta: não tem "quanto falta"; aberta enquanto não for registrada.
    bi.semHorario = !!(bi.prev && bi.prev.semHorario);
    bi.semMeta = bi.semHorario && !(bi.prev.minutos > 0) && !s;
    return bi;
  }
  function agItemEstudo(gr, D, ctx) {
    var hora = function (bi) { return bi.prev.semHorario ? -1 : (agMin(bi.prev.ini) || 0); };
    var blocos = gr.est.map(function (x) { return agBlocoInfo(x, ctx); })
      .sort(function (a, b) { return hora(a) - hora(b); });
    // Sessão dividida: as etapas do dia dela somam no realizado, mas o previsto
    // é só o plano original. A que foi pra outro dia conta lá (com o tempo
    // dela), e aqui aparece como parte da sessão.
    var previstoMin = 0, feitoMin = 0, abertos = 0, feitos = 0, adiados = 0, feitoOutroDia = 0, sessoes = [], nSessoes = 0, semMetaN = 0;
    blocos.forEach(function (bi) {
      var s = bi.sessao, dela = !!s && !bi.raiz && s.data === D;
      if (!dela) { previstoMin += bi.prev.minutos || 0; nSessoes++; if (bi.semMeta) semMetaN++; }
      feitoMin += bi.feitoMin;
      if (bi.aberto) abertos++; else if (bi.feito && !bi.b.semEtapa) feitos++;
      if (s && bi.raiz) {
        sessoes.push(s);
        s.etapas.forEach(function (e) {
          if (e.dia === D) return;
          feitoOutroDia += e.feitoMin;
          if (e.aberta) adiados++;
        });
        if (s.fechada) feitos++;
      }
    });
    var estado = abertos ? (feitoMin > 0 ? 'parcial' : 'pendente') : adiados ? (feitos ? 'parcial' : 'transferido') : (feitos ? 'feito' : 'transferido');
    var extrasMin = gr.extras.reduce(function (s, x) { return s + agFeitoMin(x.b); }, 0);
    return { id: agIdDe(D, 'e', gr.key), auto: true, tipo: 'estudo', data: D, key: gr.key, discId: gr.discId, matNome: gr.matNome, nome: gr.nome,
             texto: 'Estudo de ' + gr.nome, estado: estado, feito: estado === 'feito', previstoMin: previstoMin, feitoMin: feitoMin,
             feitoOutroDiaMin: feitoOutroDia, sessoes: sessoes, nSessoes: nSessoes, semMetaN: semMetaN, aberto: abertos > 0, livre: false, blocos: blocos, extras: gr.extras.map(function (x) { return agBlocoInfo(x, ctx); }), extrasMin: extrasMin };
  }
  function agItemRevisao(gr, D, ctx) {
    var livre = !gr.prog.length;
    var blocos = (livre ? gr.livres : gr.prog).map(function (x) { return agBlocoInfo(x, ctx); });
    var previstoMin = 0, feitoMin = 0, feitos = 0;
    blocos.forEach(function (bi) {
      if (!livre) previstoMin += agPlanejado(bi.b) || 0;
      feitoMin += bi.feitoMin;
      if (bi.feito || (livre && bi.feitoMin > 0)) feitos++;
    });
    var estado;
    if (livre) estado = feitos ? 'feito' : 'pendente';
    else estado = feitos === blocos.length ? 'feito' : (feitoMin > 0 || feitos ? 'parcial' : 'pendente');
    // Sugestão pra revisão livre: o conteúdo estudado no dia.
    var sugestao = '';
    gr.est.forEach(function (x) { if (!sugestao) sugestao = x.b.conteudo || agPrevistoDe(x.wk, x.b).conteudo || ''; });
    return { id: agIdDe(D, 'r', gr.key), auto: true, tipo: 'revisao', data: D, key: gr.key, discId: gr.discId, matNome: gr.matNome, nome: gr.nome,
             texto: 'Revisão de ' + gr.nome, estado: estado, feito: estado === 'feito', previstoMin: previstoMin, feitoMin: feitoMin,
             livre: livre, blocos: blocos, sugestao: sugestao, extras: [], extrasMin: 0 };
  }
  // Afazeres automáticos de dias anteriores que ficaram por fazer: estudo com
  // sessão aberta (não transferida nem dispensada no Planejamento) e revisão
  // programada pendente. Revisão livre não passa pra frente.
  function agPendentesAntes(D, ctx) {
    ctx = ctx || agContexto();
    var out = [];
    // Revisão programada atrasada não some depois de 7 dias: as de antes
    // disso entram primeiro, da mais antiga pra mais recente.
    var limite = agMaisDias(D, -AG_PEND_DIAS), antigas = {};
    ctx.blocos.forEach(function (x) { if (agProgramada(x.b) && !x.b.feito && x.prev < limite) antigas[x.prev] = 1; });
    Object.keys(antigas).sort().forEach(function (dk) {
      agDoDia(dk, ctx).forEach(function (it) {
        if (it.tipo === 'revisao' && !it.feito && !it.livre && it.estado !== 'transferido') out.push(it);
      });
    });
    // 7 dias de estudo: folga e férias não gastam a janela (nem somem com o de antes delas).
    var F = window.TrackerMedFolgas, dias = [];
    for (var i = 1, n = 0; n < AG_PEND_DIAS && i < 400; i++) {
      var d = agMaisDias(D, -i);
      dias.unshift(d);
      if (!(F && F.em(d))) n++;
    }
    dias.forEach(function (dk) {
      agDoDia(dk, ctx).forEach(function (it) {
        if (it.feito || it.estado === 'transferido' || it.livre) return;
        if (it.tipo === 'estudo' && !it.blocos.some(function (bi) { return bi.aberto && !ctx.pendDisp[bi.id] && (bi.faltaMin > 0 || bi.semMeta); })) return;
        out.push(it);
      });
    });
    return out;
  }
  function agItemPorId(id) {
    var D = agDiaDoId(id);
    if (!D) return null;
    var l = agDoDia(D);
    for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i];
    return null;
  }
  function agResumoDia(itens) {
    var prev = 0, feito = 0, n = 0, f = 0, sm = 0;
    itens.forEach(function (it) {
      prev += it.previstoMin || 0;
      feito += (it.feitoMin || 0) + (it.extrasMin || 0);
      sm += it.semMetaN || 0;
      n++; if (it.feito) f++;
    });
    return { previstoMin: prev, feitoMin: feito, total: n, feitos: f, semMeta: sm };
  }

  // Traz pra outro dia (normalmente hoje) o que faltou das sessões abertas de
  // um "Estudo de X": a mesma transferência do Planejamento — a sessão
  // original fica no dia dela, marcada como transferida, e uma nova (só com o
  // que faltava) entra no dia de destino, depois da última sessão (ou às 19h).
  // Nada é contado duas vezes. Devolve quantas sessões foram transferidas.
  // Sessão dividida em etapas não vira outra sessão: a etapa que faltou muda de
  // dia (ou o tempo sem horário ganha uma) e segue ligada ao mesmo plano.
  function agTransferir(item, destino) {
    if (!item || item.tipo !== 'estudo' || !destino) return 0;
    var plan = jparse(lsGet(AG_PLAN), {});
    if (!plan || typeof plan !== 'object') return 0;
    var wkT = agSemana(destino), dT = agParse(destino), dia = dT.getDay();
    var pendDisp = {};
    (jparse(lsGet(AG_PEND), []) || []).forEach(function (id) { pendDisp[id] = 1; });
    var cursor = 19 * 60;
    var fimMax = -1;
    Object.keys(plan).forEach(function (wk) {
      (plan[wk] || []).forEach(function (b) {
        if (!b || agNaFaixa(b) || agDataBloco(wk, b) !== destino) return;
        var f = agMin(b.fim);
        if (isFinite(f)) fimMax = Math.max(fimMax, f);
      });
    });
    if (fimMax >= 0) cursor = Math.max(7 * 60, fimMax);
    var ids = {}, et = { etapas: [], semHorario: [] };
    item.blocos.forEach(function (bi) {
      if (!bi.aberto || pendDisp[bi.id]) return;
      if (!bi.sessao) { ids[bi.id] = 1; return; }
      if (bi.etapa && bi.etapa.aberta) et.etapas.push(bi.id);
      if (bi.raiz && bi.sessao.semHorarioMin > 0) et.semHorario.push(bi.id);
    });
    var tr = agTrazerEtapas(plan, et, destino, cursor);
    cursor = tr.cursor;
    var n = tr.n, agora = new Date().toISOString();
    if (!Array.isArray(plan[wkT])) plan[wkT] = [];
    var novos = [];
    Object.keys(plan).forEach(function (wk) {
      plan[wk] = (plan[wk] || []).map(function (b) {
        if (!b || !ids[b.id]) return b;
        var falta = agPlanejado(b) - agFeitoMin(b);
        // Sem horário continua sem horário no dia de destino, com o que falta da
        // meta (ou sem meta) e sem empurrar o horário das outras.
        if (agSemHorario(b) && (falta > 0 || agSemMeta(b))) {
          novos.push(agTirarHorario({
            id: agUid(), tipo: 'estudo', discId: b.discId || null, matNome: b.matNome || null,
            conteudo: b.conteudo || '', conteudoId: b.conteudoId || null, topicoId: b.topicoId || null,
            dia: dia, feito: false, auto: false, inicio: b.inicio || undefined, transferidoDe: b.id, transferidoDeData: agDataBloco(wk, b)
          }, Math.max(0, falta)));
          n++;
          return Object.assign({}, b, { transferidoPara: wkT + '#' + dia, transferidoEm: agora });
        }
        if (falta <= 0) return b;
        var dur = Math.max(1, Math.round(falta));   // exatamente o que falta, no minuto
        var ini = Math.min(cursor, 24 * 60 - dur);
        var fim = Math.min(24 * 60 - 1, ini + dur);
        cursor = fim;
        novos.push({
          id: agUid(), tipo: 'estudo', discId: b.discId || null, matNome: b.matNome || null,
          conteudo: b.conteudo || '', conteudoId: b.conteudoId || null, topicoId: b.topicoId || null,
          dia: dia, ini: agHHMM(ini), fim: agHHMM(fim), feito: false, auto: false,
          inicio: b.inicio || undefined, transferidoDe: b.id, transferidoDeData: agDataBloco(wk, b)
        });
        n++;
        return Object.assign({}, b, { transferidoPara: wkT + '#' + dia, transferidoEm: agora });
      });
    });
    if (!n) return 0;
    plan[wkT] = plan[wkT].concat(novos);
    lsSet(AG_PLAN, JSON.stringify(plan));
    agAvisar();
    return n;
  }
  // "Não vou fazer": tira as sessões abertas do "ficou pendente" — a mesma
  // lista de dispensadas da transferência do Planejamento.
  function agDispensarPendente(item) {
    if (!item || item.tipo !== 'estudo') return;
    var l = jparse(lsGet(AG_PEND), []);
    if (!Array.isArray(l)) l = [];
    item.blocos.forEach(function (bi) { if (bi.aberto && l.indexOf(bi.id) < 0) l.push(bi.id); });
    lsSet(AG_PEND, JSON.stringify(l));
    agAvisar();
  }
  function agVoltarPendente(item) {
    if (!item) return;
    var ids = {};
    item.blocos.forEach(function (bi) { ids[bi.id] = 1; });
    var l = (jparse(lsGet(AG_PEND), []) || []).filter(function (id) { return !ids[id]; });
    lsSet(AG_PEND, JSON.stringify(l));
    agAvisar();
  }
  // Revisão livre dispensada no dia (e o desfazer).
  function agDispensarRevisao(item, voltar) {
    if (!item || !item.livre) return;
    var id = item.id + '-x';
    var arr = tarLoad().filter(function (t) { return t.id !== id; });
    if (!voltar) arr.push({ id: id, data: item.data, texto: item.texto + ' (dispensada)', feito: true, dispensada: true, criadoEm: new Date().toISOString(), feitoEm: new Date().toISOString(), ordem: 0 });
    tarSave(arr);
  }
  function agAvisar() { try { window.dispatchEvent(new CustomEvent('tmagenda')); } catch (e) {} }

  // ---- Quando começa cada conteúdo ou subtema (tela em inicios.js) ----
  // O início agendado é a própria sessão do plano, com `inicio: true` e
  // conteudoId/topicoId: mudou a sessão de dia, mudou a data do início.
  // Chave de um assunto: 'disciplina|conteúdo|tópico' ('' no conteúdo inteiro).
  function agChaveAssunto(discId, conteudoId, topicoId) { return discId + '|' + conteudoId + '|' + (topicoId || ''); }
  // De que assunto é um bloco ou registro: pelo id; texto antigo, pelo nome.
  function agAssunto(r, conteudos) {
    if (r.conteudoId && conteudos.some(function (c) { return c && c.id === r.conteudoId; })) return { conteudoId: r.conteudoId, topicoId: r.topicoId || null };
    return r.conteudo ? hierAcharPorTexto(conteudos, r.conteudo) : null;
  }
  // { chave: dia do primeiro estudo }: do plano e do Histórico. Estudar um
  // tópico também começa o conteúdo dele.
  function agComecados(plan) {
    var conts = {}, out = {}, discs = jparse(lsGet(AG_DISC), []), feed = jparse(lsGet(AG_FEED), []);
    (Array.isArray(discs) ? discs : []).forEach(function (d) { if (d && d.id) conts[d.id] = (d.conteudos || []).filter(function (c) { return c && c.id && c.nome; }); });
    function viu(r, dia) {
      var a = dia && conts[r.discId] ? agAssunto(r, conts[r.discId]) : null;
      if (!a) return;
      [agChaveAssunto(r.discId, a.conteudoId, a.topicoId), agChaveAssunto(r.discId, a.conteudoId)].forEach(function (k) { if (!out[k] || dia < out[k]) out[k] = dia; });
    }
    plan = plan || agLerPlano();
    Object.keys(plan).forEach(function (wk) {
      if (Array.isArray(plan[wk])) plan[wk].forEach(function (b) { if (b && b.tipo === 'estudo' && !b.semEtapa && (b.feito || agFeitoMin(b) > 0)) viu(b, agDataBloco(wk, b)); });
    });
    (Array.isArray(feed) ? feed : []).forEach(function (r) { if (r && !r.scheduled) viu(r, r.concluidoEm || agBrIso(r.data)); });
    return out;
  }
  // É um início que ainda vale: não estudado, não transferido, e o assunto não
  // foi começado por outro caminho. `com` = agComecados().
  function agEhInicio(b, com) {
    if (!b || !b.inicio || b.feito || b.transferidoPara || b.semEtapa || agFeitoMin(b) > 0) return false;
    return !(com && com[agChaveAssunto(b.discId, b.conteudoId, b.topicoId)]);
  }
  function agCom(ctx) { return ctx._com || (ctx._com = agComecados(ctx.plan)); }

  // Revisões que nasceram sem a disciplina (o feed do Histórico não guardava o
  // discId): completa quando o nome bate exatamente com uma disciplina do
  // plano em foco. Só acrescenta o discId — nada mais muda. Devolve quantos
  // registros mudaram.
  function agCompletarDisciplinas() {
    var ix = agIndice();
    if (!Object.keys(ix.porNome).length) return 0;
    var n = 0;
    var plan = jparse(lsGet(AG_PLAN), {});
    var mudouPlan = false;
    if (plan && typeof plan === 'object' && !Array.isArray(plan)) {
      Object.keys(plan).forEach(function (wk) {
        if (!Array.isArray(plan[wk])) return;
        plan[wk] = plan[wk].map(function (b) {
          if (!b || b.discId || !agEhRev(b)) return b;
          var d = ix.porNome[agNorm(b.matNome)];
          if (!d) return b;
          mudouPlan = true; n++;
          return Object.assign({}, b, { discId: d.id });
        });
      });
    }
    var feed = jparse(lsGet(AG_FEED), []);
    var mudouFeed = false;
    if (Array.isArray(feed)) {
      feed = feed.map(function (r) {
        if (!r || r.discId || !r.revisar) return r;
        var d = ix.porNome[agNorm(r.materia)];
        if (!d) return r;
        mudouFeed = true; n++;
        return Object.assign({}, r, { discId: d.id });
      });
    }
    if (mudouPlan) lsSet(AG_PLAN, JSON.stringify(plan));
    if (mudouFeed) lsSet(AG_FEED, JSON.stringify(feed));
    return n;
  }
  function agDiscIdPorNome(nome) { var d = agIndice().porNome[agNorm(nome)]; return d ? d.id : null; }

  // Linha curta (HTML escapado) das modalidades de uma sessão de estudo:
  // as marcadas no bloco + simulados/blocos de questões ligados a ela.
  function agFmtSim(s) {
    var q = Math.max(0, Math.round(Number(s.questoes) || 0)), a = Math.min(q, Math.max(0, Math.round(Number(s.acertos) || 0)));
    var t = s.tipo === 'questoes' ? AG_MOD.questoes : AG_MOD.simulado;
    var tm = /^(\d{1,2}):(\d{2})$/.exec(String(s.tempo || ''));
    var min = tm ? (+tm[1]) * 60 + (+tm[2]) : 0;
    return t.icon + ' ' + t.nome + ' ' + a + '/' + q + (q > 0 ? ' (' + Math.round(a / q * 100) + '%)' : '') + (min > 0 ? ' · ⏱ ' + agFmtMin(min) : '');
  }
  function agModalidadesHTML(b, sims, cls) {
    cls = cls || 'tm-mod';
    var out = [];
    var mods = Array.isArray(b && b.modalidades) ? b.modalidades : [];
    AG_MODALIDADES.forEach(function (m) {
      if (m.q || mods.indexOf(m.k) < 0) return;
      var nome = m.k === 'outro' && b.modalidadeOutra ? b.modalidadeOutra : m.nome;
      out.push('<span class="' + cls + '">' + m.icon + ' ' + escTxt(nome) + '</span>');
    });
    (sims || []).forEach(function (s) { out.push('<span class="' + cls + '">' + escTxt(agFmtSim(s)) + '</span>'); });
    return out.join('');
  }

  // O que se pretende fazer numa etapa marcada.
  function agPrevModsHTML(b, cls) {
    var mods = Array.isArray(b && b.modalidadesPrev) ? b.modalidadesPrev : [];
    return AG_MODALIDADES.filter(function (m) { return mods.indexOf(m.k) >= 0; }).map(function (m) {
      return '<span class="' + (cls || 'tm-mod') + '">' + m.icon + ' ' + escTxt(m.k === 'outro' && b.modalidadePrevOutra ? b.modalidadePrevOutra : m.nome) + '</span>';
    }).join('');
  }

  window.TrackerMedAgenda = {
    MODALIDADES: AG_MODALIDADES,
    MOD: AG_MOD,
    REV_LIVRE: AG_REV_LIVRE,
    contexto: agContexto,
    doDia: agDoDia,
    pendentesAntes: agPendentesAntes,
    itemPorId: agItemPorId,
    resumoDia: agResumoDia,
    previstoDe: agPrevistoDe,
    garantirPrevisto: agGarantirPrevisto,
    planejada: agPlanejada,
    programada: agProgramada,
    transferir: agTransferir,
    dispensarPendente: agDispensarPendente,
    voltarPendente: agVoltarPendente,
    dispensarRevisao: agDispensarRevisao,
    completarDisciplinas: agCompletarDisciplinas,
    discIdPorNome: agDiscIdPorNome,
    modalidadesHTML: agModalidadesHTML,
    fmtSim: agFmtSim,
    fmtMin: agFmtMin,
    norm: agNorm,
    // etapas de uma sessão (ver "Sessão dividida em etapas")
    sessao: agSessaoDe,
    sessaoCtx: agSess,
    indice: agPlanoIE,
    indiceDe: agIndiceEtapas,
    sessaoIE: agSessao,
    rotuloEtapa: agRotuloEtapa,
    raizId: agRaizId,
    lerPlano: agLerPlano,
    gravarPlano: agGravarPlano,
    achar: agAchar,
    por: agPor,
    definirMods: agMods,
    tarefasParaRaiz: agTarefasParaRaiz,
    dividir: agDividir,
    novaEtapa: agNovaEtapa,
    moverEtapa: agMoverEtapa,
    etapaFeita: agEtapaFeita,
    ajustarSessao: agAjustar,
    apagarEtapa: agApagarEtapa,
    encerrarSessao: agEncerrarSessao,
    reabrirSessao: agReabrirSessao,
    trazerEtapas: agTrazerEtapas,
    etapasPendentes: agEtapasPendentes,
    prevModsHTML: agPrevModsHTML,
    barraHTML: agBarraEtapas,
    AG_TOL: AG_TOL,
    duracao: agDur,
    planejado: agPlanejado,
    // sessão sem horário (ver "Sessão sem horário")
    SH_HORA: AG_SH_HORA,
    semHorario: agSemHorario,
    semMeta: agSemMeta,
    naFaixa: agNaFaixa,
    tirarHorario: agTirarHorario,
    porHorario: agPorHorario,
    parteDaSessao: function (b) { return !!(b && (b.etapaDe || b.dividida)); },
    // início agendado de conteúdos e subtemas (ver "Quando começa cada conteúdo")
    chaveAssunto: agChaveAssunto,
    assunto: agAssunto,
    comecados: agComecados,
    ehInicio: agEhInicio
  };

  // ---- Afazeres do dia (lista de tarefas) --------------------------------
  // Lista simples de tarefas por dia, separada das sessões de estudo: texto
  // livre, feita/não feita e data. Mora no Histórico (segue o dia selecionado)
  // e aparece também na tela inicial do app (sempre "hoje"). Chave
  // trackermed.* — entra na sincronização da nuvem, no backup e no "Recomeçar
  // do zero" sem configuração extra. Shape de uma tarefa:
  // { id:'t-…', data:'YYYY-MM-DD', texto, feito:false, criadoEm:ISO,
  //   feitoEm:ISO|null, ordem:n, movidaDe:'YYYY-MM-DD'? }
  var TAR_KEY = 'trackermed.tarefas.v1';
  var TAR_MAX = 200;
  function tarLoad() {
    var a = jparse(lsGet(TAR_KEY), []);
    return Array.isArray(a) ? a.filter(function (t) { return t && t.id && typeof t.texto === 'string' && t.data; }) : [];
  }
  function tarSave(arr) {
    lsSet(TAR_KEY, JSON.stringify(arr));
    try { window.dispatchEvent(new CustomEvent('tmtarefas')); } catch (e) {}
  }
  function tarUid() { return 't-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7); }
  // Pendentes primeiro (na ordem em que foram criadas), concluídas por último
  // (na ordem em que foram concluídas) — o que falta fica sempre à vista.
  function tarOrdenar(list) {
    return list.slice().sort(function (a, b) {
      if (!!a.feito !== !!b.feito) return a.feito ? 1 : -1;
      if (a.feito) return String(a.feitoEm || '').localeCompare(String(b.feitoEm || ''));
      return ((a.ordem || 0) - (b.ordem || 0)) || String(a.criadoEm || '').localeCompare(String(b.criadoEm || ''));
    });
  }
  // Registro de revisão livre dispensada (agenda automática): não é tarefa.
  function tarVisivel(t) { return t && !t.dispensada; }
  // Dia em que a tarefa aparece: o dela, ou — se for parte de uma sessão e
  // ainda não estiver feita — o dia em que a sessão está agora.
  function tarDoDia(dataKey) {
    var ctx = tarCtx();
    return tarOrdenar(tarLoad().filter(function (t) { return tarVisivel(t) && tarDiaDe(t, ctx) === dataKey; }));
  }
  // Tarefas de dias ANTERIORES que ficaram sem concluir — pra trazer pra frente.
  function tarPendentesAntes(dataKey) {
    var ctx = tarCtx();
    return tarLoad().filter(function (t) { return tarVisivel(t) && !t.feito && tarDiaDe(t, ctx) < dataKey; })
      .sort(function (a, b) { return String(tarDiaDe(a, ctx)).localeCompare(String(tarDiaDe(b, ctx))) || ((a.ordem || 0) - (b.ordem || 0)); });
  }

  // ---- Vínculo de uma tarefa com uma sessão (planejamento ou Histórico) ----
  // t.vinculo = { blocoId, tipo: 'estudo'|'revisao', nome, conteudo, data,
  //               ini?, revHistId?, junto }
  // `junto`: a tarefa é parte da sessão (sessão ainda não feita, ou do mesmo
  // dia da tarefa). Aparece dentro do card "Estudo/Revisão de X" e, enquanto
  // não for feita, acompanha a sessão: mudou de dia, veio pra hoje (→ hoje),
  // foi reagendada. Sem `junto` é uma tarefa SOBRE um registro já feito de
  // outro dia: fica no dia dela, em "Suas tarefas", com a etiqueta 🔗.
  // Nome, conteúdo e data ficam guardados pra etiqueta seguir legível; sessão
  // apagada não apaga a tarefa (volta solta, com aviso).
  function tarCtx() { try { return agContexto(); } catch (e) { return null; } }
  function tarIndiceBlocos(ctx) {
    if (ctx._ib) return ctx._ib;
    var ib = { id: {}, transfDe: {}, reagDe: {} };
    ctx.blocos.forEach(function (x) {
      ib.id[x.b.id] = x;
      if (x.b.transferidoDe && !ib.transfDe[x.b.transferidoDe]) ib.transfDe[x.b.transferidoDe] = x;
      if (x.b.reagendadoDe && !ib.reagDe[x.b.reagendadoDe]) ib.reagDe[x.b.reagendadoDe] = x;
    });
    ctx._ib = ib;
    return ib;
  }
  // Sessão dividida: feita a etapa em que a tarefa estava, ela segue pra próxima
  // etapa aberta (pode ser em outro dia).
  // → { x: entrada do bloco (atual, depois de transferências/reagendamentos), apagado }
  function tarResolverVinculo(t, ctx) {
    var v = t && t.vinculo;
    if (!v || !v.blocoId || !ctx) return null;
    var ib = tarIndiceBlocos(ctx);
    var x = ib.id[v.blocoId];
    if (!x) return { x: null, apagado: true };
    if (!t.feito && v.junto) {
      for (var i = 0; i < 8; i++) {
        var prox = null;
        if (!x.b.feito && x.b.transferidoPara) prox = ib.transfDe[x.b.id];
        else if (x.b.reagendadoPara) prox = ib.reagDe[x.b.id];
        if (!prox || prox === x) break;
        x = prox;
      }
      var s = agPlanejada(x.b) ? agSess(x.b.id, ctx) : null;
      if (s && !s.fechada && (x.b.feito || x.b.semEtapa)) {
        var ab = s.etapas.filter(function (e) { return e.aberta; })[0];
        x = ib.id[s.semHorarioMin > 0 && !(ab && ab.dia === s.data) ? s.id : (ab ? ab.id : s.id)] || x;
      }
    }
    return { x: x, apagado: false };
  }
  function tarDiaDe(t, ctx) {
    if (t.vinculo && t.vinculo.junto && !t.feito && ctx) {
      var r = tarResolverVinculo(t, ctx);
      if (r && r.x && r.x.prev) return r.x.prev;
    }
    return t.data;
  }
  // Monta o vínculo com a sessão `x` (entrada de agContexto().blocos).
  function tarVinculoDe(x, ctx, diaTarefa) {
    var b = x.b, rev = agEhRev(b);
    var p = agPlanejada(b) ? agPrevistoDe(x.wk, b) : null;
    var dia = x.prev || x.data, s = p ? agSess(b.id, ctx) : null;
    var v = { blocoId: b.id, tipo: rev ? 'revisao' : 'estudo', nome: agNome(b, ctx.ix), conteudo: b.conteudo || (p && p.conteudo) || '',
              data: dia, junto: !(s ? s.fechada : b.feito) || dia === diaTarefa };
    var ini = p ? p.ini : (b.horaEstimada ? '' : (b.ini || ''));
    if (ini) v.ini = ini;
    if (b.revHistId) v.revHistId = b.revHistId;
    return v;
  }
  // Vincula (ou, com null, desvincula). Parte da sessão → vai pro dia dela.
  function tarVincular(id, vinculo) {
    return tarPatch(id, function (t) {
      if (vinculo) {
        t.vinculo = vinculo;
        if (vinculo.junto && vinculo.data && vinculo.data !== t.data) { t.movidaDe = t.movidaDe || t.data; t.data = vinculo.data; }
      } else delete t.vinculo;
      return t;
    });
  }
  // Marca/desmarca. Marcada, fica no dia em que apareceu (não anda mais com a sessão).
  function tarMarcar(id, feito, dia) {
    return tarPatch(id, function (t) {
      var f = feito == null ? !t.feito : !!feito;
      if (f && dia) t.data = dia;
      t.feito = f; t.feitoEm = f ? new Date().toISOString() : null;
      return t;
    });
  }
  // Tarefas que são parte de uma sessão (pro registro dela). Numa sessão
  // dividida valem pra ela inteira: aparecem no registro de qualquer etapa.
  function tarDaSessao(blocoId, ctx) {
    ctx = ctx || tarCtx();
    if (!ctx || !blocoId) return [];
    var s = agSess(blocoId, ctx), ids = {};
    ids[blocoId] = 1;
    if (s) { ids[s.id] = 1; s.etapas.forEach(function (e) { ids[e.id] = 1; }); }
    return tarOrdenar(tarLoad().filter(function (t) {
      if (!tarVisivel(t) || !t.vinculo || !t.vinculo.junto) return false;
      var r = tarResolverVinculo(t, ctx);
      return !!(r && r.x && ids[r.x.b.id]);
    }));
  }
  // Onde cada tarefa aparece no dia D: solta ("Suas tarefas"), pendente de um
  // dia anterior, ou dentro do card de um afazer automático (`hosts`: os do
  // dia e os pendentes mostrados).
  function tarColocar(D, ctx, hosts) {
    var mapa = {}, ninho = {}, livres = [], pend = [], info = {};
    (hosts || []).forEach(function (it) {
      it.blocos.concat(it.extras || []).forEach(function (bi) { if (!mapa[bi.id]) mapa[bi.id] = it; });
    });
    tarLoad().forEach(function (t) {
      if (!tarVisivel(t)) return;
      var r = ctx ? tarResolverVinculo(t, ctx) : null;
      var segue = !!(t.vinculo && t.vinculo.junto && r && r.x);
      var dia = (segue && !t.feito && r.x.prev) ? r.x.prev : t.data;
      var host = segue ? mapa[r.x.b.id] : null;
      if (host && host.data !== dia) host = null;
      info[t.id] = { r: r, dia: dia };
      if (host) (ninho[host.id] = ninho[host.id] || []).push(t);
      else if (dia === D) livres.push(t);
      else if (!t.feito && dia < D) pend.push(t);
    });
    Object.keys(ninho).forEach(function (k) { ninho[k] = tarOrdenar(ninho[k]); });
    pend.sort(function (a, b) { return String(info[a.id].dia).localeCompare(String(info[b.id].dia)) || ((a.ordem || 0) - (b.ordem || 0)); });
    return { livres: tarOrdenar(livres), pend: pend, ninho: ninho, info: info };
  }
  function tarProxOrdem(arr, dataKey) {
    return arr.reduce(function (m, t) { return t.data === dataKey ? Math.max(m, t.ordem || 0) : m; }, 0) + 1;
  }
  function tarAdd(dataKey, texto, vinculo) {
    texto = String(texto == null ? '' : texto).trim().slice(0, TAR_MAX);
    if (!texto || !dataKey) return null;
    var arr = tarLoad();
    if (vinculo && vinculo.junto && vinculo.data) dataKey = vinculo.data;
    var t = { id: tarUid(), data: dataKey, texto: texto, feito: false, criadoEm: new Date().toISOString(), feitoEm: null, ordem: tarProxOrdem(arr, dataKey) };
    if (vinculo) t.vinculo = vinculo;
    arr.push(t);
    tarSave(arr);
    return t;
  }
  function tarPatch(id, fn) {
    var arr = tarLoad(), hit = null;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].id === id) { hit = fn(arr[i]) || arr[i]; arr[i] = hit; break; }
    }
    if (hit) tarSave(arr);
    return hit;
  }
  function tarToggle(id, feito) {
    return tarPatch(id, function (t) {
      var f = feito == null ? !t.feito : !!feito;
      t.feito = f; t.feitoEm = f ? new Date().toISOString() : null;
      return t;
    });
  }
  function tarEditar(id, texto) {
    texto = String(texto == null ? '' : texto).trim().slice(0, TAR_MAX);
    if (!texto) return null;
    return tarPatch(id, function (t) { t.texto = texto; return t; });
  }
  function tarRemover(id) {
    var arr = tarLoad();
    var novo = arr.filter(function (t) { return t.id !== id; });
    if (novo.length !== arr.length) tarSave(novo);
  }
  // Move tarefas pra outro dia (guarda de onde vieram). Usado pra trazer as
  // pendentes de ontem/anteontem pra hoje.
  function tarMoverPara(ids, dataKey) {
    if (!dataKey || !ids || !ids.length) return;
    var set = {}; ids.forEach(function (id) { set[id] = 1; });
    var arr = tarLoad(), ordem = tarProxOrdem(arr, dataKey) - 1, mudou = false;
    arr.forEach(function (t) {
      if (!set[t.id]) return;
      // Trazida à mão: deixa de acompanhar a sessão (o vínculo vira etiqueta).
      if (t.vinculo && t.vinculo.junto) { t.vinculo = Object.assign({}, t.vinculo, { junto: false }); mudou = true; }
      if (t.data === dataKey) return;
      t.movidaDe = t.movidaDe || t.data; t.data = dataKey; t.ordem = ++ordem; mudou = true;
    });
    if (mudou) tarSave(arr);
  }
  // `ids` (opcional): só essas (o widget passa as soltas do dia, não as que
  // estão dentro dos cards das sessões).
  function tarLimparConcluidas(dataKey, ids) {
    var set = null;
    if (ids) { set = {}; ids.forEach(function (id) { set[id] = 1; }); }
    var arr = tarLoad();
    var novo = arr.filter(function (t) { return !(tarVisivel(t) && t.feito && t.data === dataKey && (!set || set[t.id])); });
    if (novo.length !== arr.length) tarSave(novo);
  }
  function tarStats(dataKey) {
    var ctx = tarCtx();
    var l = tarLoad().filter(function (t) { return tarVisivel(t) && tarDiaDe(t, ctx) === dataKey; });
    var f = l.filter(function (t) { return t.feito; }).length;
    return { total: l.length, feitas: f, pendentes: l.length - f };
  }

  // ---- Widget: a lista pronta, pra qualquer página montar num <div> --------
  // TrackerMedTarefas.render(el, 'YYYY-MM-DD', { compact, placeholder, onChange })
  // desenha (ou redesenha) a lista dentro de `el`. Os eventos ficam no próprio
  // elemento, e o widget se redesenha sozinho depois de cada ação, quando outra
  // aba mexe na lista e quando a nuvem traz dados novos.
  var TAR_CSS = [
    '.tm-todo{font-family:inherit;color:var(--text,var(--ink))}',
    '.tm-todo-add{display:flex;gap:8px}',
    '.tm-todo-add input{flex:1;min-width:0;padding:11px 13px;border:1px solid var(--line,#EFDBDD);background:var(--paper,#FAF0EE);color:var(--text,var(--ink));font-family:inherit;font-size:14px;border-radius:9px;transition:border-color .2s,box-shadow .2s}',
    '.tm-todo-add input:focus{outline:none;border-color:var(--cobalt,#C2255C);box-shadow:var(--ring,0 0 0 3px rgba(194,37,92,.3))}',
    '.tm-todo-add button{flex:none;background-image:var(--grad-brand,var(--grad,none));background-color:var(--cobalt,#C2255C);color:#fff;border:none;border-radius:9px;padding:0 16px;min-height:42px;font-family:inherit;font-size:13px;font-weight:600;letter-spacing:.02em;cursor:pointer;box-shadow:var(--sh-glow,0 8px 26px rgba(194,37,92,.34));transition:transform .2s,box-shadow .2s;white-space:nowrap}',
    '.tm-todo-add button:hover{transform:translateY(-2px)}',
    '.tm-todo-prog{display:flex;align-items:center;gap:10px;margin:12px 0 8px;font-size:11.5px;color:var(--muted,#7E6577)}',
    '.tm-todo-prog .bar{flex:1;height:6px;background:rgba(43,15,38,.10);border-radius:999px;overflow:hidden}',
    '.tm-todo-prog .bar i{display:block;height:100%;background-image:var(--grad-brand,var(--grad,none));background-color:var(--cobalt,#C2255C);border-radius:999px;transition:width .35s}',
    '.tm-todo-prog.done .bar i{background-image:none;background-color:#43A047}',
    '.tm-todo-prog .lbl{white-space:nowrap;font-weight:600}',
    '.tm-todo-clear{background:transparent;border:none;color:var(--cobalt,#C2255C);font-family:inherit;font-size:11.5px;font-weight:600;cursor:pointer;padding:2px 4px}',
    '.tm-todo-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}',
    '.tm-todo-item{display:flex;align-items:center;gap:10px;padding:9px 12px;background:var(--paper,#FAF0EE);border:1px solid var(--line,#EFDBDD);border-left:3px solid var(--cobalt,#C2255C);border-radius:0 8px 8px 0;transition:background-color .2s,opacity .2s}',
    '.tm-todo-item.done{opacity:.62;border-left-color:#43A047;background:#E8F5E9}',
    '.tm-todo-item.done .tm-todo-txt{text-decoration:line-through;color:var(--muted,#7E6577)}',
    '.tm-todo-item.late{border-left-color:var(--amber,#F4A72F);background:#FFF8E1}',
    '.tm-todo-check{position:relative;flex:none;width:22px;height:22px;cursor:pointer;margin:0}',
    '.tm-todo-check input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}',
    '.tm-todo-check span{position:absolute;inset:0;border:2px solid var(--cobalt,#C2255C);border-radius:7px;background:var(--card,#fff);transition:background-color .15s,border-color .15s}',
    '.tm-todo-check input:checked+span{background:#43A047;border-color:#43A047}',
    '.tm-todo-check input:checked+span::after{content:"";position:absolute;left:6px;top:2px;width:5px;height:10px;border:solid #fff;border-width:0 2.5px 2.5px 0;transform:rotate(45deg)}',
    '.tm-todo-check input:focus-visible+span{box-shadow:var(--ring,0 0 0 3px rgba(194,37,92,.3))}',
    '.tm-todo-txt{flex:1;min-width:0;font-size:14px;font-weight:500;line-height:1.35;cursor:pointer;overflow-wrap:anywhere}',
    '.tm-todo-edit{flex:1;min-width:0;padding:6px 9px;border:1px solid var(--cobalt,#C2255C);border-radius:7px;background:var(--card,#fff);color:var(--text,var(--ink));font-family:inherit;font-size:14px}',
    '.tm-todo-edit:focus{outline:none;box-shadow:var(--ring,0 0 0 3px rgba(194,37,92,.3))}',
    '.tm-todo-dia{flex:none;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#8D5A00;background:rgba(244,167,47,.18);padding:3px 7px;border-radius:999px;white-space:nowrap}',
    '.tm-todo-acts{flex:none;display:flex;gap:2px}',
    '.tm-todo-acts button{background:transparent;border:none;color:#b5b5b5;font-size:13px;cursor:pointer;padding:6px;min-width:32px;min-height:32px;border-radius:7px;font-family:inherit;line-height:1}',
    '.tm-todo-acts button:hover{color:var(--cobalt,#C2255C);background:rgba(194,37,92,.08)}',
    '.tm-todo-acts button[data-act="remover"]:hover{color:var(--rose,#FF5B5B)}',
    '.tm-todo-acts button[data-act="trazer"]{color:var(--cobalt,#C2255C);font-weight:700;font-size:11.5px;white-space:nowrap}',
    '.tm-todo-empty{font-size:12.5px;color:var(--muted,#7E6577);padding:14px 4px 4px}',
    '.tm-todo-pend{margin-top:14px;padding-top:12px;border-top:1px dashed var(--line,#EFDBDD)}',
    '.tm-todo-pend-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:12px;font-weight:600;color:#8D5A00;margin-bottom:8px}',
    '.tm-todo-pend-head button{background:transparent;border:1px solid var(--cobalt,#C2255C);color:var(--cobalt,#C2255C);border-radius:999px;padding:5px 11px;font-family:inherit;font-size:11.5px;font-weight:600;cursor:pointer}',
    '.tm-todo-pend-head button:hover{background:var(--cobalt,#C2255C);color:#fff}',
    '.tm-todo.compact .tm-todo-add input{padding:10px 12px;font-size:13.5px}',
    '.tm-todo.compact .tm-todo-add button{min-height:40px;padding:0 13px}',
    '.tm-todo.compact .tm-todo-txt{font-size:13.5px}',
    '[data-theme="dark"] .tm-todo-add input,[data-theme="dark"] .tm-todo-edit{background:var(--surface-soft,#2A1327);color:var(--text,#F6EDF1)}',
    '[data-theme="dark"] .tm-todo-item{background:var(--surface-soft,#2A1327)}',
    '[data-theme="dark"] .tm-todo-item.done{background:rgba(67,160,71,.16)}',
    '[data-theme="dark"] .tm-todo-item.late{background:rgba(244,167,47,.14)}',
    '[data-theme="dark"] .tm-todo-check span{background:var(--surface,#33182F)}',
    '[data-theme="dark"] .tm-todo-prog .bar{background:rgba(250,240,238,.14)}',
    '[data-theme="dark"] .tm-todo-dia,[data-theme="dark"] .tm-todo-pend-head{color:#F4C77A}',
    '.tm-auto-sec{display:flex;align-items:baseline;justify-content:space-between;gap:6px 12px;flex-wrap:wrap;margin:2px 0 8px;font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted,#7E6577)}',
    '.tm-auto-sec .tot{letter-spacing:0;text-transform:none;font-size:12px;font-weight:600;color:var(--text,var(--ink))}',
    '.tm-auto-sec .tot b{color:var(--cobalt,#C2255C)}',
    '.tm-auto-sec2{margin-top:16px}',
    '.tm-auto-atr{margin:0 0 16px;padding:12px 12px 4px;border-radius:12px;border:1px solid rgba(224,72,72,.45);background:rgba(224,72,72,.06)}',
    '.tm-auto-atr-head{display:flex;align-items:baseline;justify-content:space-between;gap:4px 10px;flex-wrap:wrap;margin-bottom:8px;font-size:13px;font-weight:700;color:#D93636}',
    '.tm-auto-atr-head small{font-size:11px;font-weight:500;color:var(--muted,#7E6577)}',
    '.tm-todo-item.tm-auto.late.atr{border-left-color:#E04848;background:#FFF1F0}',
    '.tm-todo-dia.atr{color:#fff;background:#E04848}',
    '[data-theme="dark"] .tm-auto-atr-head{color:#FF8A8A}',
    '[data-theme="dark"] .tm-todo-item.tm-auto.late.atr{background:rgba(224,72,72,.14)}',
    '[data-theme="dark"] .tm-todo-dia.atr{color:#fff}',
    '.tm-todo-item.tm-auto{align-items:flex-start}',
    '.tm-todo-item.tm-auto .tm-todo-check{margin-top:1px}',
    '.tm-todo-item.tm-auto.rev{border-left-color:#FB8C00;background:#FFF8EF}',
    '.tm-todo-item.tm-auto.rev .tm-todo-check span{border-color:#FB8C00}',
    '.tm-todo-item.tm-auto.done{opacity:1;border-left-color:#43A047;background:#E8F5E9}',
    '.tm-todo-item.tm-auto.done .tm-todo-check span{border-color:#43A047}',
    '.tm-todo-item.tm-auto.parcial{border-left-color:var(--amber,#F4A72F)}',
    '.tm-todo-item.tm-auto.transf{opacity:.7}',
    '.tm-todo-item.tm-auto.late{border-left-color:var(--amber,#F4A72F);background:#FFF8E1}',
    '.tm-todo-check input:disabled{cursor:not-allowed}',
    '.tm-todo-check input:disabled+span{opacity:.45}',
    '.tm-auto-body{flex:1;min-width:0}',
    '.tm-auto-t{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px}',
    '.tm-auto-nome{font-size:14px;font-weight:600;line-height:1.35;cursor:pointer;overflow-wrap:anywhere}',
    '.tm-auto-nome:hover{color:var(--cobalt,#C2255C)}',
    '.tm-auto-tag{flex:none;font-size:9.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:2px 7px;border-radius:999px;background:rgba(194,37,92,.10);color:var(--cobalt,#C2255C)}',
    '.tm-auto.rev .tm-auto-tag{background:rgba(251,140,0,.14);color:#B85F00}',
    '.tm-auto-l{font-size:12px;line-height:1.5;color:var(--muted,#7E6577);margin-top:3px;overflow-wrap:anywhere}',
    '.tm-auto-l b{color:var(--text,var(--ink));font-weight:600}',
    '.tm-comeca{display:inline-block;background:var(--cobalt,#C2255C);color:#fff;font-size:9.5px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;line-height:1;border-radius:999px;padding:3px 7px;margin-right:6px;vertical-align:1px}',
    '.tm-auto-l.ok{color:#2E7D32;font-weight:500}',
    '.tm-mod{display:inline-block;background:var(--card,#fff);border:1px solid var(--line,#EFDBDD);border-radius:999px;padding:1px 8px;margin:3px 3px 0 0;font-size:11.5px;font-weight:500;color:var(--text,var(--ink));white-space:nowrap}',
    '.tm-auto-bar{height:5px;background:rgba(43,15,38,.10);border-radius:999px;overflow:hidden;margin-top:7px;max-width:320px}',
    '.tm-auto-bar i{display:block;height:100%;background:#43A047;border-radius:999px}',
    '.tm-auto.parcial .tm-auto-bar i{background:var(--amber,#F4A72F)}',
    '.tm-auto-r{flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:4px;text-align:right}',
    '.tm-auto-pct{font-size:12.5px;font-weight:700;color:var(--cobalt,#C2255C);white-space:nowrap;line-height:1.2}',
    '.tm-auto.done .tm-auto-pct{color:#2E7D32}',
    '.tm-auto-pct small{display:block;font-size:10.5px;font-weight:500;color:var(--muted,#7E6577)}',
    '.tm-auto .tm-todo-acts button[data-act="auto-trazer"],.tm-auto .tm-todo-acts button[data-act="auto-abrir"]{color:var(--cobalt,#C2255C);font-weight:700;font-size:11.5px;white-space:nowrap}',
    '[data-theme="dark"] .tm-todo-item.tm-auto.rev{background:rgba(251,140,0,.12)}',
    '[data-theme="dark"] .tm-todo-item.tm-auto.done{background:rgba(67,160,71,.16)}',
    '[data-theme="dark"] .tm-todo-item.tm-auto.late{background:rgba(244,167,47,.14)}',
    '[data-theme="dark"] .tm-mod{background:var(--surface,#33182F);color:var(--text,#F6EDF1)}',
    '[data-theme="dark"] .tm-auto-l.ok{color:#81C784}',
    '[data-theme="dark"] .tm-auto.done .tm-auto-pct{color:#81C784}',
    '[data-theme="dark"] .tm-auto.rev .tm-auto-tag{color:#F4C77A}',
    '.tm-todo-add .tm-todo-vbtn{background:var(--card,#fff);background-image:none;color:var(--cobalt,#C2255C);border:1px solid var(--line,#EFDBDD);box-shadow:none;padding:0 12px}',
    '.tm-todo-add .tm-todo-vbtn:hover{transform:none;border-color:var(--cobalt,#C2255C)}',
    '.tm-todo-add .tm-todo-vbtn.on{border-color:var(--cobalt,#C2255C);background:rgba(194,37,92,.08)}',
    '.tm-vnovo{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:8px 0 0;font-size:12px;color:var(--muted,#7E6577)}',
    '.tm-vnovo b{color:var(--text,var(--ink));font-weight:600}',
    '.tm-vnovo button{background:transparent;border:none;color:var(--muted,#7E6577);cursor:pointer;font-size:12px;padding:2px 6px;border-radius:6px}',
    '.tm-vnovo button:hover{color:var(--cobalt,#C2255C);background:rgba(194,37,92,.08)}',
    '.tm-todo-main{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:3px}',
    '.tm-todo-main .tm-todo-txt{flex:none;width:100%}',
    '.tm-vinc{display:inline-flex;align-items:center;max-width:100%;font-size:11.5px;font-weight:600;color:var(--cobalt,#C2255C);background:rgba(194,37,92,.07);border:1px solid rgba(194,37,92,.22);border-radius:999px;padding:2px 9px;cursor:pointer;overflow-wrap:anywhere}',
    '.tm-vinc:hover{background:rgba(194,37,92,.14)}',
    '.tm-vinc.apagado{color:#8D5A00;background:rgba(244,167,47,.16);border-color:rgba(244,167,47,.45)}',
    '.tm-todo-item.done .tm-vinc{opacity:.8}',
    '.tm-auto-sub{margin:8px 0 2px;padding:7px 10px 6px;background:var(--card,#fff);border:1px dashed var(--line,#E3C6CE);border-radius:8px;max-width:560px}',
    '.tm-auto-sub-h{display:flex;justify-content:space-between;gap:8px;font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted,#7E6577);margin-bottom:2px}',
    '.tm-auto-sub-h b{color:var(--cobalt,#C2255C);letter-spacing:0}',
    '.tm-sub-list{list-style:none;margin:0;padding:0}',
    '.tm-sub-item{display:flex;align-items:center;gap:8px;padding:2px 0}',
    '.tm-sub-item .tm-todo-check{width:18px;height:18px}',
    '.tm-sub-item .tm-todo-check span{border-radius:5px}',
    '.tm-sub-item .tm-todo-check input:checked+span::after{left:4px;top:1px;width:4px;height:8px}',
    '.tm-sub-item .tm-todo-txt{font-size:13px}',
    '.tm-sub-item.done .tm-todo-txt{text-decoration:line-through;color:var(--muted,#7E6577)}',
    '.tm-sub-item .tm-todo-acts button{min-width:28px;min-height:28px;padding:4px;font-size:12px}',
    // o card fechado (verde) não risca nem pinta as tarefas que ainda estão em aberto
    '.tm-todo-item.tm-auto .tm-sub-item .tm-todo-check input:not(:checked)+span{border-color:var(--cobalt,#C2255C)}',
    '.tm-sub-item:not(.done) .tm-todo-txt{text-decoration:none;color:inherit}',
    '.tm-et{margin-top:6px;display:flex;flex-direction:column;gap:4px;font-size:12.5px}',
    '.tm-et div{display:flex;gap:3px 8px;align-items:center;flex-wrap:wrap}',
    '.tm-et .tm-mod{margin:0}',
    '.tm-et .n{font-weight:700;min-width:52px}',
    '.tm-et .h{color:var(--muted,#7E6577);font-variant-numeric:tabular-nums}',
    '.tm-et .s{color:var(--muted,#7E6577)}',
    '.tm-et .s.ok{color:#2E7D32;font-weight:600}',
    '.tm-et-bar{display:flex;height:6px;max-width:320px;margin-top:8px;border-radius:999px;overflow:hidden;background:rgba(43,15,38,.10)}',
    '.tm-et-bar .f{background:#43A047}',
    '.tm-et-bar .m{background:repeating-linear-gradient(45deg,var(--cobalt,#C2255C) 0 4px,#E9A9BF 4px 8px)}',
    '[data-theme="dark"] .tm-et .s.ok{color:#81C784}',
    '[data-theme="dark"] .tm-et-bar{background:rgba(255,255,255,.12)}',
    '.tm-vsel{margin:10px 0 4px;background:var(--card,#fff);border:1px solid var(--line,#E3C6CE);border-radius:12px;box-shadow:0 10px 30px rgba(43,15,38,.12);padding:12px 14px;font-size:13px}',
    '.tm-vsel-h{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}',
    '.tm-vsel-h b{font-size:13.5px;overflow-wrap:anywhere}',
    '.tm-vsel-h button{background:transparent;border:none;color:var(--muted,#7E6577);cursor:pointer;font-size:14px;padding:2px 6px}',
    '.tm-vsel-sub{font-size:11.5px;color:var(--muted,#7E6577);line-height:1.45;margin:2px 0 6px}',
    '.tm-vsel-g{font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted,#7E6577);margin:10px 0 4px}',
    '.tm-vopt{display:flex;gap:10px;align-items:flex-start;width:100%;text-align:left;background:transparent;border:1px solid transparent;border-radius:8px;padding:7px 8px;font-family:inherit;color:var(--text,var(--ink));cursor:pointer}',
    '.tm-vopt:hover{background:rgba(194,37,92,.04)}',
    '.tm-vopt.sel{background:rgba(194,37,92,.07);border-color:rgba(194,37,92,.32)}',
    '.tm-vopt .rd{width:15px;height:15px;border:2px solid #C9A9B4;border-radius:50%;flex:none;margin-top:2px}',
    '.tm-vopt.sel .rd{border-color:var(--cobalt,#C2255C);background:var(--cobalt,#C2255C);box-shadow:inset 0 0 0 3px var(--card,#fff)}',
    '.tm-vopt .t{display:block;font-size:13px;font-weight:600;overflow-wrap:anywhere}',
    '.tm-vopt small{display:block;font-size:11.5px;color:var(--muted,#7E6577);margin-top:1px;overflow-wrap:anywhere}',
    '.tm-vopt small .ok{color:#2E7D32;font-weight:600}',
    '.tm-vsel-busca{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--line,#EFDBDD);border-radius:8px;background:var(--paper,#FAF0EE);color:var(--text,var(--ink));font-family:inherit;font-size:13px;margin-bottom:4px}',
    '.tm-vsel-busca:focus{outline:none;border-color:var(--cobalt,#C2255C);box-shadow:var(--ring,0 0 0 3px rgba(194,37,92,.3))}',
    '.tm-vsel-vazio{font-size:12px;color:var(--muted,#7E6577);padding:4px 8px}',
    '.tm-vsel-acts{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:6px;margin-top:10px}',
    '.tm-vsel-acts button{background:transparent;border:1px solid var(--line,#EFDBDD);color:var(--text,var(--ink));border-radius:8px;padding:7px 12px;font-family:inherit;font-size:12.5px;font-weight:600;cursor:pointer}',
    '.tm-vsel-acts button.p{background:var(--cobalt,#C2255C);border-color:var(--cobalt,#C2255C);color:#fff}',
    '.tm-vsel-acts button:disabled{opacity:.45;cursor:not-allowed}',
    '[data-theme="dark"] .tm-todo-add .tm-todo-vbtn,[data-theme="dark"] .tm-auto-sub,[data-theme="dark"] .tm-vsel{background:var(--surface,#33182F);border-color:var(--border,#4A2742)}',
    '[data-theme="dark"] .tm-vsel-busca{background:var(--surface-soft,#2A1327);color:var(--text,#F6EDF1)}',
    '[data-theme="dark"] .tm-vsel-acts button{color:var(--text,#F6EDF1);border-color:var(--border,#4A2742)}',
    '[data-theme="dark"] .tm-vsel-acts button.p{color:#fff}',
    '[data-theme="dark"] .tm-vinc{color:#F48FB1;background:rgba(244,143,177,.10);border-color:rgba(244,143,177,.3)}',
    '[data-theme="dark"] .tm-vinc.apagado{color:#F4C77A}',
    '[data-theme="dark"] .tm-vopt small .ok{color:#81C784}',
    '.tm-todo.compact .tm-todo-vbtn span,.tm-todo-vbtn span{display:inline}',
    '.tm-todo.compact .tm-todo-vbtn span{display:none}',
    '@media (max-width:640px){.tm-todo-add button{padding:0 12px}.tm-todo-item{padding:8px 10px;gap:8px}.tm-todo-prog .lbl{white-space:normal}.tm-auto-pct small{display:none}.tm-todo-vbtn span{display:none}.tm-auto-sub{padding:6px 8px}.tm-sub-item{gap:6px}.tm-sub-item .tm-todo-acts{gap:0}.tm-sub-item .tm-todo-acts button{min-width:26px;padding:3px}}'
  ].join('\n');
  function tarInjectCss() {
    if (document.getElementById('tm-todo-css')) return;
    var s = document.createElement('style');
    s.id = 'tm-todo-css';
    s.textContent = TAR_CSS;
    (document.head || document.documentElement).appendChild(s);
  }
  // 'YYYY-MM-DD' → 'sáb 01/11'
  function tarFmtDia(key) {
    var p = String(key || '').split('-');
    if (p.length !== 3) return key || '';
    var d = new Date(+p[0], +p[1] - 1, +p[2], 12);
    try { return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace(/\./g, ''); }
    catch (e) { return p[2] + '/' + p[1]; }
  }
  // Etiqueta 🔗 de uma tarefa solta com vínculo (registro de outro dia, sessão
  // sem afazer no dia ou apagada).
  function tarChipHTML(t, inf, ctx) {
    var v = t.vinculo;
    if (!v) return '';
    if (inf && inf.r && inf.r.apagado) return '<span class="tm-vinc apagado" data-act="vincular" title="Vincular de novo ou deixar a tarefa solta">🔗 a sessão vinculada foi apagada</span>';
    var x = inf && inf.r && inf.r.x;
    var dia = x ? (x.prev || x.data) : v.data;
    var nome = (x && ctx) ? agNome(x.b, ctx.ix) : v.nome;
    var partes = [(v.tipo === 'revisao' ? 'Revisão de ' : '') + nome, tarFmtDia(dia)];
    if (v.conteudo) partes.push(v.conteudo);
    return '<span class="tm-vinc" data-act="vinc-abrir" title="Abrir a sessão">🔗 ' + escTxt(partes.join(' · ')) + '</span>';
  }
  function tarItemHTML(t, pendente, inf, ctx) {
    var txt = '<span class="tm-todo-txt" data-act="toggle-txt" title="' + (t.feito ? 'Desmarcar' : 'Marcar como concluída') + '">' + escTxt(t.texto) + '</span>';
    var chip = tarChipHTML(t, inf, ctx);
    var dia = (inf && inf.dia) || t.data;
    return '<li class="tm-todo-item' + (t.feito ? ' done' : '') + (pendente ? ' late' : '') + '" data-id="' + escTxt(t.id) + '">'
      + '<label class="tm-todo-check"><input type="checkbox" data-act="toggle"' + (t.feito ? ' checked' : '') + ' aria-label="' + (t.feito ? 'Desmarcar' : 'Concluir') + ': ' + escTxt(t.texto) + '"><span></span></label>'
      + (chip ? '<span class="tm-todo-main">' + txt + chip + '</span>' : txt)
      + (pendente ? '<span class="tm-todo-dia" title="Ficou pendente nesse dia">' + escTxt(tarFmtDia(dia)) + '</span>' : '')
      + '<span class="tm-todo-acts">'
      + (pendente ? '<button type="button" data-act="trazer" title="Trazer pra hoje">→ hoje</button>' : '')
      + '<button type="button" data-act="vincular" title="' + (t.vinculo ? 'Trocar ou tirar o vínculo' : 'Vincular a uma sessão do planejamento ou a um registro do Histórico') + '" aria-label="Vínculo da tarefa">🔗</button>'
      + '<button type="button" data-act="editar" title="Editar" aria-label="Editar tarefa">✎</button>'
      + '<button type="button" data-act="remover" title="Excluir" aria-label="Excluir tarefa">🗑</button>'
      + '</span></li>';
  }
  // ---- Afazeres automáticos no widget (agenda) -----------------------------
  function agUniq(a) { var s = {}, o = []; a.forEach(function (x) { if (x && !s[x]) { s[x] = 1; o.push(x); } }); return o; }
  function agDataTransf(b) {
    var m = /^(\d{4}-\d{2}-\d{2})#(\d)$/.exec(String(b && b.transferidoPara || ''));
    if (!m) return null;
    var dia = +m[2];
    return agMaisDias(m[1], dia === 0 ? 6 : dia - 1);
  }
  function agRevAtividades(r) {
    if (!r) return '';
    var RV = window.TrackerMedRevisoes, out = [];
    if (RV && RV.rotuloAtividades && Array.isArray(r.atividades)) {
      RV.rotuloAtividades(r.atividades, r.atividadeOutra, true).forEach(function (t) { out.push('<span class="tm-mod">' + escTxt(t) + '</span>'); });
    }
    var q = parseInt(r.questoes, 10), a = parseInt(r.acertos, 10);
    if (q > 0 && a >= 0) out.push('<span class="tm-mod">📝 ' + a + '/' + q + ' (' + Math.round(a / q * 100) + '%)</span>');
    return out.join('');
  }
  // Barra de uma sessão dividida: feito (cheio) e marcado (listrado).
  function agBarraEtapas(feito, marcado, previsto, cls) {
    var tot = Math.max(previsto, feito + marcado) || 1;
    return '<div class="' + (cls || 'tm-et-bar') + '"><i class="f" style="width:' + (feito / tot * 100).toFixed(1) + '%"></i><i class="m" style="width:' + (marcado / tot * 100).toFixed(1) + '%"></i></div>';
  }
  // As etapas de uma sessão, uma por linha (dentro do card do afazer).
  function agEtapasHTML(s, D, ctx) {
    return '<div class="tm-et">' + s.etapas.map(function (e) {
      var hor = e.ini && e.fim ? e.ini + '–' + e.fim : '';
      return '<div><span class="n">Etapa ' + e.n + '</span>'
        + '<span class="h">' + escTxt((e.data !== D ? tarFmtDia(e.data) + ' ' : '') + hor) + '</span>'
        + (e.feito ? agModalidadesHTML(e.b, ctx.simsPorBloco[e.id]) : agPrevModsHTML(e.b))
        + (e.feito ? '<span class="s ok">✓ ' + agFmtMin(e.feitoMin) + '</span>'
          : e.movida ? '<span class="s">transferida</span>'
          : '<span class="s">' + (e.feitoMin > 0 ? agFmtMin(e.feitoMin) + ' de ' + agFmtMin(e.dur) : agFmtMin(e.dur) + ' por fazer') + '</span>') + '</div>';
    }).join('') + (s.semHorarioMin > 0 ? '<div><span class="n">Falta</span><span class="s">' + agFmtMin(s.semHorarioMin) + ' sem horário ainda</span></div>' : '') + '</div>';
  }
  function agLinhas(it, ctx) {
    var l = [];
    if (it.tipo === 'estudo') {
      // Etapa do dia da própria sessão não é outra sessão: o previsto é o do plano.
      var proprias = it.blocos.filter(function (bi) { return !bi.sessao || bi.raiz || bi.sessao.data !== it.data; });
      var prev = proprias.map(function (bi) { return bi.prev; });
      var semH = prev.filter(function (x) { return x.semHorario; }).length;
      var p = [it.previstoMin > 0 || !semH ? 'Previsto: <b>' + agFmtMin(it.previstoMin) + '</b>' : 'Previsto: <b>sem horário</b>'];
      var hor = prev.filter(function (x) { return x.ini && x.fim && !x.semHorario; }).map(function (x) { return x.ini + '–' + x.fim; });
      if (hor.length) p.push(escTxt(hor.join(', ')));
      if (semH && (it.previstoMin > 0 || hor.length)) p.push(semH === prev.length ? 'sem horário' : (semH === 1 ? '1 sem horário' : semH + ' sem horário'));
      if (it.semMetaN) p.push(it.previstoMin > 0 ? '+ ' + it.semMetaN + ' sem meta' : 'sem meta de tempo');
      var contsPrev = agUniq(prev.map(function (x) { return x.conteudo; }));
      // Assunto que começa neste dia: em destaque, na linha de cima.
      var inis = agUniq(proprias.filter(function (bi) { return bi.b.inicio && agEhInicio(bi.b, agCom(ctx)); }).map(function (bi) { return bi.b.conteudo; }));
      if (inis.length) {
        l.push('<div class="tm-auto-l"><span class="tm-comeca">começa</span><b>' + escTxt(inis.join(', ')) + '</b></div>');
        contsPrev = contsPrev.filter(function (c) { return inis.indexOf(c) < 0; });
      }
      if (contsPrev.length) p.push(escTxt(contsPrev.join(', ')));
      if (proprias.length > 1) p.push(proprias.length + ' sessões');
      var ie = agIE(ctx);
      proprias.forEach(function (bi) { if (bi.sessao && !bi.raiz) p.push(agRotuloEtapa(bi.id, ie) + ' da sessão de ' + escTxt(tarFmtDia(bi.sessao.data))); });
      l.push('<div class="tm-auto-l">' + p.join(' · ') + '</div>');
      var feitos = it.blocos.filter(function (bi) { return bi.feito || bi.feitoMin > 0; });
      if (feitos.length || it.extrasMin > 0 || it.feitoOutroDiaMin > 0) {
        var r = [(it.feito ? 'Realizado: ' : 'Realizado até agora: ') + '<b>' + agFmtMin(it.feitoMin) + '</b>'];
        var dias = agUniq(feitos.map(function (bi) { return bi.data; }).filter(function (d) { return d && d !== it.data; }));
        if (dias.length) r.push('em ' + escTxt(dias.map(tarFmtDia).join(', ')));
        var normPrev = contsPrev.map(agNorm);
        var contsFeitos = agUniq(feitos.map(function (bi) { return bi.b.conteudo; })).filter(function (c) { return normPrev.indexOf(agNorm(c)) < 0; });
        if (contsFeitos.length) r.push('estudou: ' + escTxt(contsFeitos.join(', ')));
        if (it.feitoOutroDiaMin > 0) r.push('+ <b>' + agFmtMin(it.feitoOutroDiaMin) + '</b> em outro dia');
        if (it.extrasMin > 0) r.push('+ ' + agFmtMin(it.extrasMin) + ' fora do planejado');
        it.sessoes.forEach(function (s) {
          if (s.encerrada && s.faltaMin >= AG_TOL) r.push('encerrada com ' + agFmtMin(s.feitoMin) + ' de ' + agFmtMin(s.previstoMin));
          else if (!s.fechada && s.faltaMin > 0) r.push('falta <b>' + agFmtMin(s.faltaMin) + '</b>' + (it.sessoes.length > 1 && s.ini ? ' da sessão das ' + escTxt(s.ini) : ''));
          else if (s.alemMin >= AG_TOL) r.push('+' + agFmtMin(s.alemMin) + ' além do planejado');
        });
        // as da sessão dividida aparecem na linha de cada etapa
        var pills = feitos.map(function (bi) { return bi.sessao && bi.sessao.data === it.data ? '' : agModalidadesHTML(bi.b, bi.sims); }).join('')
          + it.extras.map(function (bi) { return agModalidadesHTML(bi.b, bi.sims); }).join('');
        l.push('<div class="tm-auto-l ok">' + r.join(' · ') + (pills ? ' ' + pills : '') + '</div>');
      }
      it.sessoes.forEach(function (s) { l.push(agEtapasHTML(s, it.data, ctx)); });
      var reag = agUniq(it.blocos.map(function (bi) { return bi.sessao ? '' : bi.b.reagendadoPara; }));
      if (reag.length) l.push('<div class="tm-auto-l">Restante reagendado pra ' + escTxt(reag.map(tarFmtDia).join(', ')) + '</div>');
      var transf = proprias.filter(function (bi) { return bi.transferido; });
      if (transf.length) {
        var para = agUniq(transf.map(function (bi) { return agDataTransf(bi.b); }));
        l.push('<div class="tm-auto-l">' + (proprias.length > 1 ? transf.length + ' de ' + proprias.length + ' sessões transferidas' : 'Transferido') + (para.length ? ' pra ' + escTxt(para.map(tarFmtDia).join(', ')) : '') + '</div>');
      }
    } else if (!it.livre) {
      var n = it.blocos.length;
      var desc;
      if (n === 1) {
        var b = it.blocos[0].b;
        desc = 'revisão programada' + (b.revisaoOrdem ? ' ' + b.revisaoOrdem + '/' + (b.revisaoTotal || '?') : '') + (b.revisaoOffset ? ' (' + escTxt(b.revisaoOffset) + ')' : '') + (b.conteudo ? ' · ' + escTxt(b.conteudo) : '');
      } else {
        desc = n + ' revisões programadas: ' + it.blocos.map(function (bi) {
          return escTxt(bi.b.conteudo || it.nome) + (bi.b.revisaoOrdem ? ' (' + bi.b.revisaoOrdem + '/' + (bi.b.revisaoTotal || '?') + ')' : '') + (bi.feito ? ' ✓' : '');
        }).join(', ');
      }
      l.push('<div class="tm-auto-l">Previsto: <b>' + agFmtMin(it.previstoMin) + '</b> · ' + desc + '</div>');
      var fr = it.blocos.filter(function (bi) { return bi.feito || bi.feitoMin > 0; });
      if (fr.length) {
        var rr = [(it.feito ? 'Realizado: ' : 'Realizado até agora: ') + '<b>' + agFmtMin(it.feitoMin) + '</b>'];
        var dd = agUniq(fr.map(function (bi) { return bi.data; }).filter(function (d) { return d && d !== it.data; }));
        if (dd.length) rr.push('em ' + escTxt(dd.map(tarFmtDia).join(', ')));
        var atv = fr.map(function (bi) { return agRevAtividades(ctx.feed[bi.b.revHistId]); }).join('');
        l.push('<div class="tm-auto-l ok">' + rr.join(' · ') + (atv ? ' ' + atv : '') + '</div>');
      }
    } else if (it.feito) {
      var fl = it.blocos.filter(function (bi) { return bi.feito || bi.feitoMin > 0; });
      var rl = ['Realizado: <b>' + agFmtMin(it.feitoMin) + '</b>', 'revisão livre'];
      var oq = agUniq(fl.map(function (bi) { var r = ctx.feed[bi.b.revHistId]; return (r && (r.sessaoConteudo || r.conteudo)) || bi.b.conteudo; }));
      if (oq.length) rl.push(escTxt(oq.join(', ')));
      var atl = fl.map(function (bi) { return agRevAtividades(ctx.feed[bi.b.revHistId]); }).join('');
      l.push('<div class="tm-auto-l ok">' + rl.join(' · ') + (atl ? ' ' + atl : '') + '</div>');
    } else {
      l.push('<div class="tm-auto-l">Sem revisão programada de ' + escTxt(it.nome) + (it.data === ctx.hoje ? ' hoje' : ' nesse dia')
        + ': ao marcar, você registra uma revisão livre' + (it.sugestao ? ' (sugestão: o que estudou, ' + escTxt(it.sugestao) + ')' : '') + '.</div>');
    }
    return l.join('');
  }
  // Tarefas que são parte da sessão, dentro do card do afazer automático.
  function tarSubHTML(t) {
    return '<li class="tm-sub-item' + (t.feito ? ' done' : '') + '" data-id="' + escTxt(t.id) + '">'
      + '<label class="tm-todo-check"><input type="checkbox" data-act="sub-toggle"' + (t.feito ? ' checked' : '') + ' aria-label="' + (t.feito ? 'Desmarcar' : 'Concluir') + ': ' + escTxt(t.texto) + '"><span></span></label>'
      + '<span class="tm-todo-txt" data-act="sub-toggle-txt" title="' + (t.feito ? 'Desmarcar' : 'Marcar como concluída') + '">' + escTxt(t.texto) + '</span>'
      + '<span class="tm-todo-acts"><button type="button" data-act="editar" title="Editar" aria-label="Editar tarefa">✎</button>'
      + '<button type="button" data-act="vincular" title="Trocar ou tirar o vínculo" aria-label="Vínculo da tarefa">🔗</button>'
      + '<button type="button" data-act="remover" title="Excluir" aria-label="Excluir tarefa">🗑</button></span></li>';
  }
  function tarSubListaHTML(tarefas) {
    if (!tarefas || !tarefas.length) return '';
    var f = tarefas.filter(function (t) { return t.feito; }).length;
    return '<div class="tm-auto-sub"><div class="tm-auto-sub-h"><span>Tarefas desta sessão</span><b>' + f + ' de ' + tarefas.length + '</b></div>'
      + '<ul class="tm-sub-list">' + tarefas.map(tarSubHTML).join('') + '</ul></div>';
  }
  // ---- Seletor "Vincular a…" ----
  // Sessões do dia (estudo planejado, revisão, registro) e, na busca, as de 14
  // dias antes e 14 depois. A sessão que seguiu pra outro dia (transferida)
  // não aparece: vale a nova.
  function tarSelOpcoes(D, ctx) {
    var ini = agMaisDias(D, -14), fim = agMaisDias(D, 14), dia = [], outros = [];
    ctx.blocos.forEach(function (x) {
      var b = x.b;
      if (b.transferidoPara && !b.feito) return;
      // Sessão dividida: uma opção só pra ela; à parte, só a etapa de outro dia.
      var s = agPlanejada(b) ? agSess(b.id, ctx) : null;
      if (s && s.id !== b.id && (x.prev || x.data) === s.data) return;
      if (s && s.id === b.id && b.semEtapa && !s.etapas.some(function (e) { return e.dia === s.data; }) && !s.semHorarioMin) return;
      var d = x.prev || x.data;
      if (!d) return;
      if (d === D || x.data === D) dia.push(x);
      else if (d >= ini && d <= fim) outros.push(x);
    });
    var hora = function (x) { var p = agPlanejada(x.b) ? agPrevistoDe(x.wk, x.b) : x.b; return (p.ini && !x.b.horaEstimada) ? p.ini : '99:99'; };
    dia.sort(function (a, b) { return hora(a).localeCompare(hora(b)); });
    var t0 = agParse(D).getTime();
    var dist = function (x) { return Math.abs(agParse(x.prev || x.data).getTime() - t0); };
    outros.sort(function (a, b) { return (dist(a) - dist(b)) || String(b.prev || b.data).localeCompare(String(a.prev || a.data)) || hora(a).localeCompare(hora(b)); });
    return { dia: dia, outros: outros };
  }
  function tarSelOpcaoHTML(x, ctx, comDia, sel) {
    var b = x.b, rev = agEhRev(b), d = x.prev || x.data;
    var p = agPlanejada(b) ? agPrevistoDe(x.wk, b) : null;
    var ini = p ? p.ini : (b.horaEstimada ? '' : b.ini), fim = p ? p.fim : (b.horaEstimada ? '' : b.fim);
    var nome = agNome(b, ctx.ix);
    var hTxt = ini && fim && !(p && p.semHorario) ? ' · ' + ini + '–' + fim : (p && p.semHorario ? ' · sem horário' : '');
    var tit = comDia ? tarFmtDia(d) + ' · ' + nome + (rev ? ' (revisão)' : '') + hTxt
                     : (rev ? 'Revisão de ' : 'Estudo de ') + nome + hTxt;
    var sub = [];
    if (agProgramada(b) && b.revisaoOrdem) sub.push(escTxt('revisão programada ' + b.revisaoOrdem + '/' + (b.revisaoTotal || '?') + (b.revisaoOffset ? ' (' + b.revisaoOffset + ')' : '')));
    var cont = b.conteudo || (p && p.conteudo) || '';
    if (cont) sub.push(escTxt(cont));
    var s = p ? agSess(b.id, ctx) : null, raiz = s && s.id === b.id;
    if (raiz) sub.push('dividida em ' + s.etapas.length + (s.etapas.length === 1 ? ' etapa' : ' etapas'));
    else if (s) sub.push(escTxt(agRotuloEtapa(b.id, agIE(ctx)) + ' de ' + tarFmtDia(s.data)));
    var fm = raiz ? s.feitoMin : agFeitoMin(b), est;
    if (raiz ? s.fechada : b.feito) est = '<span class="ok">' + ((agPlanejada(b) || agProgramada(b)) ? 'feito' : 'registrado no Histórico') + '</span>';
    else if (fm > 0) est = 'em andamento';
    else est = d < ctx.hoje ? 'não feito' : 'em aberto';
    sub.push(est);
    if (fm > 0) sub.push(agFmtMin(fm));
    return '<button type="button" class="tm-vopt' + (sel ? ' sel' : '') + '" role="radio" aria-checked="' + (sel ? 'true' : 'false') + '" data-act="vsel-opt" data-bloco="' + escTxt(b.id) + '">'
      + '<span class="rd"></span><span><span class="t">' + (rev ? '🔁 ' : '📚 ') + escTxt(tit) + '</span><small>' + sub.join(' · ') + '</small></span></button>';
  }
  function tarSelOutrosHTML(outros, ctx, s) {
    var q = agNorm(s.q || '');
    var l = outros.filter(function (x) { return !q || agNorm(agNome(x.b, ctx.ix) + ' ' + (x.b.conteudo || '') + ' ' + tarFmtDia(x.prev || x.data)).indexOf(q) >= 0; });
    var max = q ? 10 : 6, vis = l.slice(0, max);
    if (s.sel && !vis.some(function (x) { return x.b.id === s.sel; })) {
      var xs = outros.filter(function (x) { return x.b.id === s.sel; })[0];
      if (xs) vis.unshift(xs);
    }
    if (!vis.length) return '<div class="tm-vsel-vazio">' + (q ? 'Nada encontrado com “' + escTxt(s.q) + '”.' : 'Nenhuma sessão nesses dias.') + '</div>';
    return vis.map(function (x) { return tarSelOpcaoHTML(x, ctx, true, s.sel === x.b.id); }).join('')
      + (l.length > max ? '<div class="tm-vsel-vazio">+ ' + (l.length - max) + (q ? ' · refine a busca' : ' · busque pela matéria ou pelo conteúdo') + '</div>' : '');
  }
  function tarSelHTML(el, ctx) {
    var s = el._tmSel;
    if (!s || !ctx) return '';
    var D = el._tmTodoDia;
    var t = s.tarefaId ? tarLoad().filter(function (x) { return x.id === s.tarefaId; })[0] : null;
    if (s.tarefaId && !t) { el._tmSel = null; return ''; }
    var o = tarSelOpcoes(D, ctx);
    var titulo = t ? 'Vincular “' + t.texto + '” a…' : 'Vincular a nova tarefa a…';
    var h = '<div class="tm-vsel" role="dialog" aria-label="Vincular a uma sessão">'
      + '<div class="tm-vsel-h"><b>' + escTxt(titulo) + '</b><button type="button" data-act="vsel-fechar" aria-label="Fechar">✕</button></div>'
      + '<div class="tm-vsel-sub">Uma sessão do planejamento ou um registro do Histórico. Sessão ainda não feita: a tarefa entra no card dela e acompanha a sessão. Registro já feito de outro dia: a tarefa fica no dia dela, com a etiqueta 🔗.</div>'
      + '<div class="tm-vsel-g">' + (D === ctx.hoje ? 'Hoje' : 'Neste dia · ' + escTxt(tarFmtDia(D))) + '</div>'
      + (o.dia.length ? o.dia.map(function (x) { return tarSelOpcaoHTML(x, ctx, false, s.sel === x.b.id); }).join('') : '<div class="tm-vsel-vazio">Nenhuma sessão neste dia.</div>')
      + '<div class="tm-vsel-g">Outros dias (14 antes e 14 depois)</div>'
      + '<input type="search" class="tm-vsel-busca" placeholder="Buscar matéria ou conteúdo" value="' + escTxt(s.q || '') + '" aria-label="Buscar sessão por matéria ou conteúdo" enterkeyhint="search">'
      + '<div class="tm-vsel-outros">' + tarSelOutrosHTML(o.outros, ctx, s) + '</div>'
      + '<div class="tm-vsel-acts">'
      + (((t && t.vinculo) || (!t && el._tmVincNovo)) ? '<button type="button" data-act="vsel-sem">Tirar o vínculo</button>' : '')
      + '<button type="button" data-act="vsel-fechar">Cancelar</button>'
      + '<button type="button" class="p" data-act="vsel-ok"' + (s.sel ? '' : ' disabled') + '>Vincular</button></div></div>';
    return h;
  }
  function tarVincNovoHTML(el, ctx) {
    if (!el._tmVincNovo || !ctx) return '';
    var x = tarIndiceBlocos(ctx).id[el._tmVincNovo];
    if (!x) { el._tmVincNovo = null; return ''; }
    var v = tarVinculoDe(x, ctx, el._tmTodoDia);
    var alvo = (v.tipo === 'revisao' ? 'Revisão de ' : 'Estudo de ') + v.nome;
    return '<div class="tm-vnovo">🔗 ' + (v.junto ? 'vai dentro de' : 'vinculada a') + ' <b>' + escTxt(alvo) + '</b> · ' + escTxt(tarFmtDia(v.data)) + (v.conteudo ? ' · ' + escTxt(v.conteudo) : '')
      + '<button type="button" data-act="vnovo-x" aria-label="Tirar o vínculo da nova tarefa" title="Tirar o vínculo">✕</button></div>';
  }
  // Marcou uma tarefa de sessão: se a sessão ainda está aberta e todas as
  // tarefas dela ficaram feitas, oferece registrar.
  function tarAvisoSessao(el, id) {
    var UI = window.TrackerMedUI;
    if (!UI || !UI.toast) return;
    var ctx = tarCtx();
    if (!ctx) return;
    var t = tarLoad().filter(function (x) { return x.id === id; })[0];
    if (!t || !t.feito || !t.vinculo) return;
    var r = tarResolverVinculo(t, ctx);
    if (!r || !r.x) return;
    var it = null;
    agDoDia(t.data, ctx).forEach(function (i) { if (!it && i.blocos.some(function (bi) { return bi.id === r.x.b.id; })) it = i; });
    if (!it || it.livre || it.feito || it.estado === 'transferido' || it.data > ctx.hoje) return;
    var ids = {};
    it.blocos.forEach(function (bi) { ids[bi.id] = 1; });
    var todas = tarLoad().filter(function (x) {
      if (!tarVisivel(x) || !x.vinculo || !x.vinculo.junto) return false;
      var rx = tarResolverVinculo(x, ctx);
      return !!(rx && rx.x && ids[rx.x.b.id]);
    });
    if (!todas.length || todas.some(function (x) { return !x.feito; })) return;
    UI.toast('Tarefas de "' + it.texto + '" feitas. Registrar ' + (it.tipo === 'estudo' ? 'o estudo' : 'a revisão') + '?', { acao: { rotulo: 'Registrar', fn: function () { agAcionar(el, it.id, 'concluir'); } } });
  }
  function agEtiquetaAtraso(it, ctx) {
    if (it.tipo !== 'revisao') return '<span class="tm-todo-dia" title="Ficou pendente nesse dia">' + escTxt(tarFmtDia(it.data)) + '</span>';
    var n = Math.round((new Date(ctx.hoje + 'T12:00:00') - new Date(it.data + 'T12:00:00')) / 86400000);
    return '<span class="tm-todo-dia atr" title="Era pra ' + escTxt(tarFmtDia(it.data)) + '">atrasada há ' + n + (n === 1 ? ' dia' : ' dias') + '</span>';
  }
  function agItemHTML(it, ctx, pendente, tarefas) {
    var futuro = it.data > ctx.hoje;
    var total = it.feitoMin + (it.feitoOutroDiaMin || 0), div = it.sessoes && it.sessoes.length;
    var pct = it.previstoMin > 0 ? Math.round(total / it.previstoMin * 100) : null;
    var dir;
    if (it.estado === 'transferido') dir = '⇢<small>' + (div ? 'outro dia' : 'transferido') + '</small>';
    else if (pct != null) dir = pct + '%<small>do previsto</small>';
    else if (it.semMetaN) dir = it.feito || total > 0 ? (it.feito ? '✓' : agFmtMin(total)) + '<small>' + (it.feito ? agFmtMin(total) + ' estudadas' : 'até agora') + '</small>' : '—<small>sem meta de tempo</small>';
    else dir = (it.feito ? '✓' : '—') + '<small>sem tempo previsto</small>';
    var cls = 'tm-todo-item tm-auto' + (it.tipo === 'revisao' ? ' rev' : '') + (it.feito ? ' done' : '') + (it.estado === 'parcial' ? ' parcial' : '') + (it.estado === 'transferido' ? ' transf' : '') + (pendente ? ' late' : '') + (pendente && it.tipo === 'revisao' ? ' atr' : '');
    var bloq = futuro || it.estado === 'transferido';
    var tituloCk = futuro ? 'Esse dia ainda não chegou' : (it.estado === 'transferido' ? 'Transferido pra outro dia' : (it.feito ? 'Reabrir' : (it.tipo === 'estudo' ? 'Registrar e concluir' : 'Registrar a revisão')));
    var acts = '';
    if (pendente) {
      if (it.tipo === 'estudo') acts = '<button type="button" data-act="auto-trazer" title="' + (div ? 'Trazer o que faltou pra hoje, ainda como etapa da mesma sessão' : 'Trazer o que faltou pra hoje (a sessão original fica no dia dela, marcada como transferida)') + '">→ hoje</button>'
        + '<button type="button" data-act="auto-dispensar-pend" title="Não vou fazer: tira da lista de pendentes">✕</button>';
      else acts = '<button type="button" data-act="auto-abrir" title="Registrar esta revisão">registrar</button>';
    } else if (it.livre && !it.feito && !futuro) {
      acts = '<button type="button" data-act="auto-dispensar" title="Dispensar esta revisão ' + (it.data === ctx.hoje ? 'hoje' : 'nesse dia') + '">✕</button>';
    }
    var barra = div ? agBarraEtapas(total, it.sessoes.reduce(function (t, s) { return t + (s.fechada ? 0 : s.marcadoMin); }, 0), it.previstoMin)
      : (pct != null && it.feitoMin > 0) ? '<div class="tm-auto-bar"><i style="width:' + Math.min(100, pct) + '%"></i></div>' : '';
    return '<li class="' + cls + '" data-auto="' + escTxt(it.id) + '">'
      + '<label class="tm-todo-check" title="' + escTxt(tituloCk) + '"><input type="checkbox" data-act="auto-toggle"' + (it.feito ? ' checked' : '') + (bloq ? ' disabled' : '') + ' aria-label="' + escTxt(tituloCk + ': ' + it.texto) + '"><span></span></label>'
      + '<div class="tm-auto-body">'
      + '<div class="tm-auto-t"><span class="tm-auto-nome" data-act="auto-abrir" title="' + (futuro ? 'Planejado' : 'Abrir o registro') + '">' + escTxt(it.texto) + '</span>'
      + '<span class="tm-auto-tag">' + (it.tipo === 'estudo' ? 'estudo' : (it.livre ? 'revisão livre' : 'revisão')) + '</span>'
      + (pendente ? agEtiquetaAtraso(it, ctx) : '') + '</div>'
      + agLinhas(it, ctx) + barra + tarSubListaHTML(tarefas)
      + '</div>'
      + '<div class="tm-auto-r"><span class="tm-auto-pct">' + dir + '</span>' + (acts ? '<span class="tm-todo-acts">' + acts + '</span>' : '') + '</div>'
      + '</li>';
  }
  function agSecaoHTML(itens, pend, ctx, ninho) {
    ninho = ninho || {};
    var h = '';
    var revAtr = pend.filter(function (it) { return it.tipo === 'revisao'; });
    pend = pend.filter(function (it) { return it.tipo !== 'revisao'; });
    if (revAtr.length) {
      h += '<div class="tm-auto-atr"><div class="tm-auto-atr-head"><span>⚠ ' + revAtr.length + (revAtr.length === 1 ? ' revisão atrasada' : ' revisões atrasadas') + '</span>'
        + '<small>da mais antiga pra mais recente</small></div>'
        + '<ul class="tm-todo-list">' + revAtr.map(function (it) { return agItemHTML(it, ctx, true, ninho[it.id]); }).join('') + '</ul></div>';
    }
    if (itens.length) {
      var rs = agResumoDia(itens);
      h += '<div class="tm-auto-sec"><span>Do planejamento</span><span class="tot">'
        + (rs.previstoMin > 0 ? 'previsto <b>' + agFmtMin(rs.previstoMin) + '</b>' + (rs.semMeta ? ' + ' + rs.semMeta + ' sem meta' : '') + ' · ' : (rs.semMeta ? rs.semMeta + ' sem meta de tempo · ' : ''))
        + 'feito <b>' + agFmtMin(rs.feitoMin) + '</b> · ' + rs.feitos + ' de ' + rs.total + ' ' + (rs.total === 1 ? 'concluído' : 'concluídos') + '</span></div>';
      h += '<ul class="tm-todo-list tm-auto-list">' + itens.map(function (it) { return agItemHTML(it, ctx, false, ninho[it.id]); }).join('') + '</ul>';
    }
    if (pend.length) {
      h += '<div class="tm-todo-pend tm-auto-pend"><div class="tm-todo-pend-head"><span>' + pend.length
        + (pend.length === 1 ? ' estudo do planejamento ficou pendente' : ' estudos do planejamento ficaram pendentes') + ' (últimos ' + AG_PEND_DIAS + ' dias)</span></div>'
        + '<ul class="tm-todo-list">' + pend.map(function (it) { return agItemHTML(it, ctx, true, ninho[it.id]); }).join('') + '</ul></div>';
    }
    if (h) h += '<div class="tm-auto-sec tm-auto-sec2"><span>Suas tarefas</span></div>';
    return h;
  }
  // Ação num afazer automático. As que abrem um registro são da página (o
  // Histórico abre o modal certo; sem quem trate, vai pro Histórico com o
  // afazer no endereço). Trazer pra hoje e dispensar se resolvem aqui.
  function agAcionar(el, id, acao) {
    var it = agItemPorId(id);
    if (!it) { tarRefresh(el); return; }
    var UI = window.TrackerMedUI;
    if (acao === 'dispensar') {
      agDispensarRevisao(it);
      tarRefresh(el);
      if (UI && UI.toast) UI.toast('"' + it.texto + '" dispensada ' + (it.data === tzTodayKey() ? 'hoje' : 'nesse dia'), { acao: { rotulo: 'Desfazer', fn: function () { agDispensarRevisao(it, true); tarRefreshMounted(); } } });
      return;
    }
    if (acao === 'trazer') {
      var n = agTransferir(it, tzTodayKey());
      tarRefresh(el);
      if (n && UI && UI.toast && it.blocos.every(function (bi) { return bi.sessao; })) { UI.toast('O que faltou de "' + it.texto + '" veio pra hoje, ainda como etapa da mesma sessão'); return; }
      if (UI && UI.toast) UI.toast(n ? '"' + it.texto + '" veio pra hoje · a sessão de ' + tarFmtDia(it.data) + ' ficou marcada como transferida' : 'Nada pra transferir (a sessão já foi feita ou transferida).');
      return;
    }
    if (acao === 'dispensar-pend') {
      agDispensarPendente(it);
      tarRefresh(el);
      if (UI && UI.toast) UI.toast('"' + it.texto + '" saiu dos pendentes', { acao: { rotulo: 'Desfazer', fn: function () { agVoltarPendente(it); tarRefreshMounted(); } } });
      return;
    }
    var opts = el._tmTodoOpts || {};
    if (typeof opts.onAuto === 'function') {
      try { opts.onAuto(it, acao); } catch (e) { console.error(e); }
      return;
    }
    location.href = 'historico.html?afazer=' + encodeURIComponent(it.id) + '&acao=' + encodeURIComponent(acao);
  }

  var tarMounted = [];
  function tarRender(el, dataKey, opts) {
    if (!el) return;
    if (opts) el._tmTodoOpts = opts; else opts = el._tmTodoOpts || {};
    tarInjectCss();
    dataKey = dataKey || el._tmTodoDia || tzTodayKey();
    el._tmTodoDia = dataKey;
    // Não atropela uma edição em andamento; o rascunho do campo "nova tarefa"
    // sobrevive ao redesenho (a página redesenha de tempos em tempos).
    var editando = el.querySelector('.tm-todo-edit');
    if (editando && document.activeElement === editando) return;
    var buscando = el.querySelector('.tm-vsel-busca');
    if (buscando && el._tmSel && document.activeElement === buscando) return;   // fechou o seletor: redesenha
    var addOld = el.querySelector('.tm-todo-add input');
    var rascunho = addOld ? addOld.value : '';
    var tinhaFoco = !!(addOld && document.activeElement === addOld);
    var ehHoje = dataKey === tzTodayKey();
    var agCtx = null, agItens = [], agPend = [];
    if (opts.auto !== false) {
      try { agCtx = agContexto(); agItens = agDoDia(dataKey, agCtx); agPend = ehHoje ? agPendentesAntes(dataKey, agCtx) : []; }
      catch (e) { console.error(e); agCtx = null; agItens = []; agPend = []; }
    }
    // Onde cada tarefa entra: solta, pendente ou dentro do card da sessão.
    var col = tarColocar(dataKey, agCtx, agItens.concat(agPend));
    var lista = col.livres;
    var feitas = lista.filter(function (t) { return t.feito; }).length;
    var pend = ehHoje ? col.pend : [];
    el._tmTodoLivres = lista.map(function (t) { return t.id; });
    el._tmTodoPend = pend.map(function (t) { return t.id; });
    el._tmTodoInfo = col.info;
    var pct = lista.length ? Math.round(feitas / lista.length * 100) : 0;
    var placeholder = opts.placeholder || (ehHoje ? 'Nova tarefa pra hoje — ex: ler cap. 12, fazer 30 questões…' : 'Nova tarefa pra ' + tarFmtDia(dataKey) + '…');
    var h = '<div class="tm-todo' + (opts.compact ? ' compact' : '') + '">';
    if (agCtx) h += agSecaoHTML(agItens, agPend, agCtx, col.ninho);
    h += '<form class="tm-todo-add" autocomplete="off"><input type="text" maxlength="' + TAR_MAX + '" placeholder="' + escTxt(placeholder) + '" aria-label="Nova tarefa" enterkeyhint="done">'
      + (agCtx ? '<button type="button" class="tm-todo-vbtn' + (el._tmVincNovo ? ' on' : '') + '" data-act="vnovo" title="Vincular a nova tarefa a uma sessão do planejamento ou a um registro do Histórico" aria-label="Vincular a nova tarefa a uma sessão">🔗<span> Vincular</span></button>' : '')
      + '<button type="submit">+ Adicionar</button></form>';
    if (agCtx) h += tarVincNovoHTML(el, agCtx) + tarSelHTML(el, agCtx);
    if (lista.length) {
      h += '<div class="tm-todo-prog' + (pct === 100 ? ' done' : '') + '"><div class="bar"><i style="width:' + pct + '%"></i></div>'
        + '<span class="lbl">' + feitas + ' de ' + lista.length + ' ' + (lista.length === 1 ? 'concluída' : 'concluídas') + (pct === 100 ? ' · dia fechado ✓' : '') + '</span>'
        + (feitas ? '<button type="button" class="tm-todo-clear" data-act="limpar" title="Apaga as tarefas já concluídas deste dia">limpar concluídas</button>' : '')
        + '</div>';
      h += '<ul class="tm-todo-list">' + lista.map(function (t) { return tarItemHTML(t, false, col.info[t.id], agCtx); }).join('') + '</ul>';
    } else {
      h += '<div class="tm-todo-empty">' + escTxt(opts.vazio || ((agItens.length || agPend.length) ? 'Nenhuma tarefa sua ' + (ehHoje ? 'pra hoje' : 'nesse dia') + '. Anota aí em cima o que mais precisa sair do papel.' : (ehHoje ? 'Nenhuma tarefa pra hoje ainda. Anota aí em cima o que precisa sair do papel.' : 'Nenhuma tarefa nesse dia.'))) + '</div>';
    }
    if (pend.length) {
      h += '<div class="tm-todo-pend"><div class="tm-todo-pend-head"><span>' + pend.length + (pend.length === 1 ? ' tarefa de um dia anterior ficou pendente' : ' tarefas de dias anteriores ficaram pendentes') + '</span>'
        + '<button type="button" data-act="trazer-todas">trazer todas pra hoje</button></div>'
        + '<ul class="tm-todo-list">' + pend.map(function (t) { return tarItemHTML(t, true, col.info[t.id], agCtx); }).join('') + '</ul></div>';
    }
    h += '</div>';
    el.innerHTML = h;
    var addNew = el.querySelector('.tm-todo-add input');
    if (addNew && rascunho) addNew.value = rascunho;
    if (addNew && tinhaFoco) { try { addNew.focus(); addNew.setSelectionRange(addNew.value.length, addNew.value.length); } catch (e) {} }
    if (!el._tmTodoBound) { el._tmTodoBound = true; tarMounted.push(el); tarBind(el); }
  }
  function tarRefresh(el) {
    tarRender(el, el._tmTodoDia, null);
    var cb = el._tmTodoOpts && el._tmTodoOpts.onChange;
    if (typeof cb === 'function') { try { cb(); } catch (e) {} }
  }
  function tarIdDe(node) {
    var li = node && node.closest ? node.closest('.tm-sub-item, .tm-todo-item') : null;
    return li ? li.getAttribute('data-id') : null;
  }
  function tarComecarEdicao(el, li) {
    var id = li.getAttribute('data-id');
    var t = tarLoad().filter(function (x) { return x.id === id; })[0];
    var txt = li.querySelector('.tm-todo-txt');
    if (!t || !txt) return;
    var inp = document.createElement('input');
    inp.type = 'text'; inp.className = 'tm-todo-edit'; inp.maxLength = TAR_MAX; inp.value = t.texto;
    inp.setAttribute('aria-label', 'Editar tarefa');
    var fechado = false;
    function salvar() {
      if (fechado) return; fechado = true;
      var v = inp.value.trim();
      if (v && v !== t.texto) tarEditar(id, v);
      inp.remove();
      tarRefresh(el);
    }
    function cancelar() { if (fechado) return; fechado = true; inp.remove(); tarRefresh(el); }
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); salvar(); }
      else if (e.key === 'Escape') { e.preventDefault(); cancelar(); }
    });
    inp.addEventListener('blur', salvar);
    txt.replaceWith(inp);
    try { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } catch (e) {}
  }
  function tarDiaInfo(el, id) { var i = el._tmTodoInfo && el._tmTodoInfo[id]; return i ? i.dia : null; }
  function tarSelPintarEscolha(el) {
    var s = el._tmSel;
    el.querySelectorAll('.tm-vopt').forEach(function (b) {
      var on = !!(s && b.getAttribute('data-bloco') === s.sel);
      b.classList.toggle('sel', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    var ok = el.querySelector('[data-act="vsel-ok"]');
    if (ok) ok.disabled = !(s && s.sel);
  }
  function tarSelAbrir(el, alvo) {
    var sel = null;
    if (alvo.tarefaId) {
      var t = tarLoad().filter(function (x) { return x.id === alvo.tarefaId; })[0];
      if (!t) return;
      var ctx = tarCtx(), r = t.vinculo && ctx ? tarResolverVinculo(t, ctx) : null;
      sel = (r && r.x) ? r.x.b.id : null;
    } else sel = el._tmVincNovo || null;
    el._tmSel = { tarefaId: alvo.tarefaId || null, sel: sel, q: '' };
    tarRender(el, el._tmTodoDia, null);
    var box = el.querySelector('.tm-vsel');
    if (box && box.scrollIntoView) { try { box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { box.scrollIntoView(); } }
  }
  function tarSelAplicar(el) {
    var s = el._tmSel;
    if (!s || !s.sel) return;
    var ctx = tarCtx();
    var x = ctx ? tarIndiceBlocos(ctx).id[s.sel] : null;
    if (!x) { el._tmSel = null; tarRefresh(el); return; }
    var UI = window.TrackerMedUI;
    if (!s.tarefaId) {
      el._tmVincNovo = s.sel; el._tmSel = null;
      tarRender(el, el._tmTodoDia, null);
      var inp = el.querySelector('.tm-todo-add input');
      if (inp) { try { inp.focus(); } catch (e) {} }
      return;
    }
    var t = tarLoad().filter(function (y) { return y.id === s.tarefaId; })[0];
    el._tmSel = null;
    if (!t) { tarRefresh(el); return; }
    var v = tarVinculoDe(x, ctx, t.feito ? t.data : (tarDiaInfo(el, t.id) || t.data));
    if (t.feito) v.junto = v.data === t.data;   // feita não muda de dia
    tarVincular(t.id, v);
    tarRefresh(el);
    if (UI && UI.toast) {
      var alvo = (v.tipo === 'revisao' ? 'Revisão de ' : 'Estudo de ') + v.nome;
      UI.toast(v.junto ? '"' + t.texto + '" agora faz parte de ' + alvo + (v.data !== el._tmTodoDia ? ' (' + tarFmtDia(v.data) + ')' : '') : '"' + t.texto + '" vinculada a ' + alvo + ' de ' + tarFmtDia(v.data));
    }
  }
  function tarBind(el) {
    el.addEventListener('submit', function (e) {
      var form = e.target && e.target.closest ? e.target.closest('.tm-todo-add') : null;
      if (!form) return;
      e.preventDefault();
      var inp = form.querySelector('input');
      var v = inp ? inp.value.trim() : '';
      if (!v) { if (inp) inp.focus(); return; }
      var vinc = null;
      if (el._tmVincNovo) {
        var ctx = tarCtx(), x = ctx ? tarIndiceBlocos(ctx).id[el._tmVincNovo] : null;
        if (x) vinc = tarVinculoDe(x, ctx, el._tmTodoDia);
      }
      var nova = tarAdd(el._tmTodoDia, v, vinc);
      el._tmVincNovo = null;
      if (el._tmSel && !el._tmSel.tarefaId) el._tmSel = null;
      if (inp) inp.value = '';
      tarRefresh(el);
      var again = el.querySelector('.tm-todo-add input');
      if (again) { try { again.focus(); } catch (e2) {} }
      var UI = window.TrackerMedUI;
      if (nova && vinc && vinc.junto && nova.data !== el._tmTodoDia && UI && UI.toast) {
        UI.toast('"' + nova.texto + '" entrou em ' + (vinc.tipo === 'revisao' ? 'Revisão de ' : 'Estudo de ') + vinc.nome + ', ' + tarFmtDia(nova.data));
      }
    });
    el.addEventListener('input', function (e) {
      var inp = e.target;
      if (!inp || !inp.classList || !inp.classList.contains('tm-vsel-busca') || !el._tmSel) return;
      el._tmSel.q = inp.value;
      var ctx = tarCtx(), box = el.querySelector('.tm-vsel-outros');
      if (ctx && box) box.innerHTML = tarSelOutrosHTML(tarSelOpcoes(el._tmTodoDia, ctx).outros, ctx, el._tmSel);
    });
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && el._tmSel && e.target && e.target.closest && e.target.closest('.tm-vsel')) { el._tmSel = null; tarRender(el, el._tmTodoDia, null); }
    });
    el.addEventListener('change', function (e) {
      var cb = e.target;
      if (cb && cb.getAttribute('data-act') === 'auto-toggle') {
        var li = cb.closest('.tm-auto');
        var marcou = cb.checked;
        cb.checked = !marcou;   // o estado é o das sessões: só muda quando o registro for salvo
        if (li) agAcionar(el, li.getAttribute('data-auto'), marcou ? 'concluir' : 'reabrir');
        return;
      }
      var act = cb && cb.getAttribute('data-act');
      if (act !== 'toggle' && act !== 'sub-toggle') return;
      var id = tarIdDe(cb);
      if (!id) return;
      tarMarcar(id, cb.checked, tarDiaInfo(el, id));
      tarRefresh(el);
      if (cb.checked) tarAvisoSessao(el, id);
    });
    el.addEventListener('click', function (e) {
      var node = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
      if (!node || node.tagName === 'INPUT') return;
      var act = node.getAttribute('data-act');
      // Seletor "Vincular a…" e o vínculo da nova tarefa
      if (act === 'vnovo') { e.preventDefault(); if (el._tmSel && !el._tmSel.tarefaId) { el._tmSel = null; tarRender(el, el._tmTodoDia, null); } else tarSelAbrir(el, {}); return; }
      if (act === 'vnovo-x') { el._tmVincNovo = null; tarRender(el, el._tmTodoDia, null); return; }
      if (act === 'vsel-opt') { if (el._tmSel) { el._tmSel.sel = node.getAttribute('data-bloco'); tarSelPintarEscolha(el); } return; }
      if (act === 'vsel-ok') { tarSelAplicar(el); return; }
      if (act === 'vsel-fechar') { el._tmSel = null; tarRender(el, el._tmTodoDia, null); return; }
      if (act === 'vsel-sem') {
        var s = el._tmSel;
        el._tmSel = null;
        if (s && s.tarefaId) { tarVincular(s.tarefaId, null); tarRefresh(el); }
        else { el._tmVincNovo = null; tarRender(el, el._tmTodoDia, null); }
        return;
      }
      // Tarefa dentro do card de uma sessão
      var sub = node.closest('.tm-sub-item');
      if (sub) {
        var sid = sub.getAttribute('data-id');
        if (act === 'sub-toggle-txt') {
          var st0 = tarLoad().filter(function (x) { return x.id === sid; })[0];
          tarMarcar(sid, st0 ? !st0.feito : null, tarDiaInfo(el, sid));
          tarRefresh(el);
          if (st0 && !st0.feito) tarAvisoSessao(el, sid);
        }
        else if (act === 'editar') { e.preventDefault(); tarComecarEdicao(el, sub); }
        else if (act === 'vincular') tarSelAbrir(el, { tarefaId: sid });
        else if (act === 'remover') {
          var ts = tarLoad().filter(function (x) { return x.id === sid; })[0];
          if (!ts) return;
          if (!ts.feito && !confirm('Excluir a tarefa "' + ts.texto + '"?')) return;
          tarRemover(sid); tarRefresh(el);
        }
        return;
      }
      var auto = node.closest('.tm-auto');
      if (auto) {
        var aid = auto.getAttribute('data-auto');
        if (act === 'auto-abrir') { e.preventDefault(); agAcionar(el, aid, 'abrir'); }
        else if (act === 'auto-dispensar') agAcionar(el, aid, 'dispensar');
        else if (act === 'auto-trazer') agAcionar(el, aid, 'trazer');
        else if (act === 'auto-dispensar-pend') agAcionar(el, aid, 'dispensar-pend');
        return;
      }
      var li = node.closest('.tm-todo-item');
      var id = li ? li.getAttribute('data-id') : null;
      if (act === 'toggle-txt' && id) {
        var t0 = tarLoad().filter(function (x) { return x.id === id; })[0];
        tarMarcar(id, t0 ? !t0.feito : null, tarDiaInfo(el, id));
        tarRefresh(el);
        if (t0 && !t0.feito) tarAvisoSessao(el, id);
      }
      else if (act === 'editar' && li) { e.preventDefault(); tarComecarEdicao(el, li); }
      else if (act === 'vincular' && id) tarSelAbrir(el, { tarefaId: id });
      else if (act === 'vinc-abrir' && id) {
        var inf = el._tmTodoInfo && el._tmTodoInfo[id];
        var bx = inf && inf.r && inf.r.x;
        if (!bx) { tarSelAbrir(el, { tarefaId: id }); return; }
        var op = el._tmTodoOpts || {};
        if (typeof op.onVinculo === 'function') { try { op.onVinculo(bx.b.id, agEhRev(bx.b)); } catch (err) { console.error(err); } }
        else location.href = 'historico.html?bloco=' + encodeURIComponent(bx.b.id);
      }
      else if (act === 'remover' && id) {
        var t = tarLoad().filter(function (x) { return x.id === id; })[0];
        if (!t) return;
        if (!t.feito && !confirm('Excluir a tarefa "' + t.texto + '"?')) return;
        tarRemover(id); tarRefresh(el);
      }
      else if (act === 'trazer' && id) { tarMoverPara([id], el._tmTodoDia); tarRefresh(el); }
      else if (act === 'trazer-todas') {
        tarMoverPara((el._tmTodoPend || []).slice(), el._tmTodoDia);
        tarRefresh(el);
      }
      else if (act === 'limpar') {
        var livres = {};
        (el._tmTodoLivres || []).forEach(function (x) { livres[x] = 1; });
        var feitasL = tarLoad().filter(function (x) { return livres[x.id] && x.feito; }).length;
        if (!feitasL) return;
        if (!confirm('Apagar ' + (feitasL === 1 ? 'a tarefa concluída' : 'as ' + feitasL + ' tarefas concluídas') + ' deste dia?')) return;
        tarLimparConcluidas(el._tmTodoDia, el._tmTodoLivres || []); tarRefresh(el);
      }
    });
  }
  // Outra aba mexeu na lista, ou a nuvem trouxe dados novos: redesenha os
  // widgets que ainda estão na página.
  function tarRefreshMounted() {
    tarMounted = tarMounted.filter(function (el) { return el && document.contains(el); });
    tarMounted.forEach(function (el) { tarRender(el, el._tmTodoDia, null); });
  }
  // A lista também mostra os afazeres que nascem do planejamento: redesenha
  // quando o plano, as revisões, os simulados ou as disciplinas mudam.
  var TAR_VIGIA = [TAR_KEY, AG_PLAN, AG_FEED, AG_SIM, AG_DISC, AG_PEND];
  window.addEventListener('storage', function (e) { if (e && (e.key === null || TAR_VIGIA.indexOf(e.key) >= 0)) tarRefreshMounted(); });
  window.addEventListener('tmsync', function (e) { if (e && e.detail && e.detail.applied) tarRefreshMounted(); });
  ['tmagenda', 'tmsimulados', 'tmrevisoes'].forEach(function (ev) { window.addEventListener(ev, function () { tarRefreshMounted(); }); });

  window.TrackerMedTarefas = {
    KEY: TAR_KEY,
    load: tarLoad,
    save: tarSave,
    doDia: tarDoDia,
    pendentesAntes: tarPendentesAntes,
    add: tarAdd,
    toggle: tarToggle,
    editar: tarEditar,
    remover: tarRemover,
    moverPara: tarMoverPara,
    limparConcluidas: tarLimparConcluidas,
    stats: tarStats,
    vincular: tarVincular,
    marcar: tarMarcar,
    daSessao: tarDaSessao,
    diaDe: function (t) { return tarDiaDe(t, tarCtx()); },
    render: tarRender,
    fmtDia: tarFmtDia
  };

  // ---- Casca do painel: perfil, busca rápida, menu no celular e avisos -----
  // Tudo que é comum às páginas com barra lateral (.app > .sidebar) e não
  // depende de dados da página: o cartão de perfil no pé da barra, o modal de
  // perfil (nome, aparência, conta, recomeçar do zero), a busca rápida
  // (Ctrl/⌘+K ou "/"), a barra de abas + gaveta do menu no celular e os avisos
  // (toasts). O HTML do menu lateral é estático em cada página; a lista NAV
  // abaixo é o espelho dele pra busca e pra barra de abas — manter em sincronia.
  var NOME_KEY = 'trackermed.nome.v1';
  var NAV = [
    { g: 'Visão geral', itens: [
      { href: 'index.html', nome: 'Home', ico: 'home', dica: 'Seu dia, provas no radar e planos' },
      { href: 'dashboard.html', nome: 'Dashboard', ico: 'dash', dica: 'Resumo consolidado e laudo' }
    ] },
    { g: 'Organização', itens: [
      { href: 'planos.html', nome: 'Planos', ico: 'planos', dica: 'Semestres, provas e objetivos' },
      { href: 'disciplinas.html', nome: 'Disciplinas', ico: 'disc', dica: 'Matérias, aulas, metas e provas' },
      { href: 'plannerstudy.html', nome: 'Planejamento', ico: 'plan', dica: 'Calendário geral e grade da semana' }
    ] },
    { g: 'Estudo', itens: [
      { href: 'historico.html', nome: 'Histórico', ico: 'hist', dica: 'Estudo de hoje, cronômetro e afazeres' },
      { href: 'revisoes.html', nome: 'Revisões', ico: 'rev', dica: 'Revisão espaçada' }
    ] },
    { g: 'Desempenho', itens: [
      { href: 'graficos.html', nome: 'Gráficos', ico: 'graf', dica: 'Horas, matérias e ritmo' },
      { href: 'simulados.html', nome: 'Simulados', ico: 'sim', dica: 'Resultados por banca e conteúdo' }
    ] }
  ];

  function uiPagina() { return (location.pathname.split('/').pop() || 'index.html').toLowerCase(); }
  function uiNome() { var n = lsGet(NOME_KEY); return n ? String(n).trim() : ''; }
  function uiNorm(s) {
    s = String(s == null ? '' : s).toLowerCase();
    try { s = s.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) {}
    return s;
  }
  function uiIco(nome) { return '<i class="tm-ico" data-ico="' + nome + '" aria-hidden="true"></i>'; }

  // -- Avisos (toasts): uiToast('texto', { acao: { rotulo, fn }, tipo, ms }) --
  function uiToast(msg, opts) {
    opts = opts || {};
    if (!document.body) return function () {};
    var host = document.querySelector('.tm-toasts');
    if (!host) {
      host = document.createElement('div');
      host.className = 'tm-toasts';
      host.setAttribute('role', 'status');
      host.setAttribute('aria-live', 'polite');
      document.body.appendChild(host);
    }
    while (host.children.length >= 3) host.removeChild(host.firstChild);
    var t = document.createElement('div');
    t.className = 'tm-toast' + (opts.tipo ? ' ' + opts.tipo : '');
    var span = document.createElement('span');
    span.textContent = msg;
    t.appendChild(span);
    var timer = null;
    var fechar = function () {
      clearTimeout(timer);
      t.classList.remove('show');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 260);
    };
    if (opts.acao && typeof opts.acao.fn === 'function') {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = opts.acao.rotulo || 'Desfazer';
      b.addEventListener('click', function () { fechar(); opts.acao.fn(); });
      t.appendChild(b);
    }
    host.appendChild(t);
    setTimeout(function () { t.classList.add('show'); }, 20);
    timer = setTimeout(fechar, opts.ms || (opts.acao ? 7000 : 4200));
    return fechar;
  }

  // -- Modal próprio da casca (um por vez; Esc e clique fora fecham) ----------
  var uiModalAtual = null;
  function uiModal(cls, html, rotulo) {
    if (uiModalAtual) uiModalAtual.fechar();
    var back = document.createElement('div');
    back.className = 'tm-modal-back';
    back.innerHTML = '<div class="tm-modal ' + cls + '" role="dialog" aria-modal="true" aria-label="' + escTxt(rotulo || '') + '">' + html + '</div>';
    var anterior = document.activeElement;
    var ref = { el: back.firstChild, fechar: null };
    var onKey = function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ref.fechar(); } };
    ref.fechar = function () {
      document.removeEventListener('keydown', onKey, true);
      if (back.parentNode) back.parentNode.removeChild(back);
      if (uiModalAtual === ref) uiModalAtual = null;
      if (anterior && anterior.focus) { try { anterior.focus(); } catch (e) {} }
    };
    back.addEventListener('mousedown', function (e) { if (e.target === back) ref.fechar(); });
    back.addEventListener('click', function (e) {
      var x = e.target.closest ? e.target.closest('[data-x]') : null;
      if (x) ref.fechar();
    });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(back);
    uiModalAtual = ref;
    return ref;
  }

  // -- Perfil: cartão no pé da barra lateral + modal --------------------------
  // Com a conta conectada, a linha de baixo do cartão mostra o estado da
  // sincronização em todas as páginas (antes só aparecia na tela Conta do app).
  function uiSyncStatus() {
    var S = window.TrackerMedSync;
    if (!S || !S.conectado || !S.conectado()) return null;
    var st = S.state ? S.state() : '';
    if (st === 'signedout') return null;
    var n = S.pendentes ? S.pendentes() : 0;
    var sem = typeof navigator !== 'undefined' && navigator.onLine === false;
    var off = sem || st === 'offline' || st === 'indisponivel';
    var alt = n === 1 ? '1 alteração' : n + ' alterações';
    if (off && n > 0) return { cor: '#F7C77A', txt: '⏳ ' + alt + ' esperando internet', dica: 'Ficou tudo salvo neste aparelho; sobe pra nuvem quando a internet voltar.' };
    if (off) return { cor: 'rgba(250,240,238,0.6)', txt: 'sem internet · nada pendente', dica: 'Tudo o que você fez aqui já está na nuvem.' };
    if (st === 'erro') return { cor: '#FFB4A9', txt: '⚠ erro ao sincronizar', dica: 'Vou tentar de novo sozinho. Se continuar, abra Conta e sincronização.' };
    if (st === 'aguardando-escolha') return { cor: '#FFB4A9', txt: '⚠ falta escolher no app', dica: 'Abra Conta e sincronização no app pra terminar a primeira sincronização.' };
    if (n > 0 || st === 'sincronizando' || st === 'carregando') return { cor: 'rgba(250,240,238,0.7)', txt: '↻ sincronizando…', dica: n ? alt + ' subindo pra nuvem.' : '' };
    if (st === 'ok') return { cor: '#5FE3B0', txt: '✓ sincronizado', dica: S.last && S.last() ? 'Última sincronização: ' + new Date(S.last()).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '' };
    return null;
  }
  function uiAtualizaSyncPerfil() {
    var small = document.querySelector('.sidebar .tm-profile .tm-profile-txt small');
    if (!small) return;
    var s = uiSyncStatus();
    if (!s) {
      small.textContent = uiNome() ? 'perfil e aparência' : 'diga como te chamar';
      small.style.color = '';
      small.removeAttribute('title');
      return;
    }
    small.textContent = s.txt;
    small.style.color = s.cor;
    if (s.dica) small.title = s.dica; else small.removeAttribute('title');
  }
  function uiRenderPerfil() {
    var foot = document.querySelector('.sidebar .sidebar-foot');
    if (!foot) return;
    var old = foot.querySelector('.tm-profile');
    if (old) old.remove();
    var nome = uiNome();
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tm-profile';
    btn.setAttribute('data-tm', 'perfil');
    btn.title = 'Perfil, aparência e conta';
    btn.innerHTML = '<span class="tm-avatar" aria-hidden="true">' + escTxt((nome || '♥').charAt(0).toUpperCase()) + '</span>'
      + '<span class="tm-profile-txt"><b>' + escTxt(nome || 'Seu perfil') + '</b><small>' + (nome ? 'perfil e aparência' : 'diga como te chamar') + '</small></span>'
      + uiIco('ajustes');
    foot.insertBefore(btn, foot.firstChild);
    uiAtualizaSyncPerfil();
  }

  function uiPerfil() {
    uiFecharGaveta();
    var nome = uiNome();
    var S = window.TrackerMedSync;
    var conta = S && S.user ? S.user() : null;
    var m = uiModal('tm-perfil',
      '<button type="button" class="tm-x" data-x aria-label="Fechar">×</button>'
      + '<div class="tm-modal-kicker">Personalização</div>'
      + '<h2>Seu <i>perfil</i></h2>'
      + '<label class="tm-lbl" for="tmNome">Como você quer ser chamada?</label>'
      + '<input type="text" id="tmNome" class="tm-input" maxlength="40" autocomplete="given-name" placeholder="Seu nome ou apelido" value="' + escTxt(nome) + '">'
      + '<div class="tm-lbl">Aparência</div>'
      + '<div class="tm-seg" role="group" aria-label="Tema">'
      + '<button type="button" data-tema="light">☀ Claro</button>'
      + '<button type="button" data-tema="dark">☾ Escuro</button>'
      + '<button type="button" data-tema="auto">◐ Automático</button>'
      + '</div>'
      + '<div class="tm-lbl">Conta e dados</div>'
      + '<a class="tm-row" href="app.html#/sync"><span>↻ Conta, sincronização e backup</span><small>' + (conta && conta.email ? escTxt(conta.email) : 'entrar ou exportar') + ' ›</small></a>'
      + (window.TrackerMedCopias ? '<button type="button" class="tm-row" data-copias><span>🛟 Cópias de segurança</span><small>automáticas, neste aparelho ›</small></button>' : '')
      + '<button type="button" class="tm-row danger" data-reset><span>🗑 Recomeçar do zero</span><small>apaga tudo, com confirmação dupla</small></button>'
      + '<div class="tm-modal-actions"><button type="button" class="tm-btn ghost" data-x>Fechar</button><button type="button" class="tm-btn" data-salvar>Salvar</button></div>',
      'Seu perfil');
    var el = m.el;
    var marcaTema = function () {
      var atual = mode();
      Array.prototype.forEach.call(el.querySelectorAll('[data-tema]'), function (b) {
        b.classList.toggle('active', b.getAttribute('data-tema') === atual);
      });
    };
    marcaTema();
    var salvar = function () {
      var v = el.querySelector('#tmNome').value.trim();
      if (v !== nome) {
        if (v) lsSet(NOME_KEY, v); else lsDel(NOME_KEY);
        uiRenderPerfil();
        try { window.dispatchEvent(new CustomEvent('tmperfil', { detail: { nome: v } })); } catch (e) {}
        uiToast(v ? 'Prontinho, ' + v + ' — nome atualizado. 🌷' : 'Nome removido.');
      }
      m.fechar();
    };
    el.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-tema],[data-reset],[data-salvar],[data-copias]') : null;
      if (!t) return;
      if (t.hasAttribute('data-tema')) { setMode(t.getAttribute('data-tema')); marcaTema(); }
      else if (t.hasAttribute('data-reset')) { m.fechar(); resetRun(); }
      else if (t.hasAttribute('data-copias')) { m.fechar(); window.TrackerMedCopias.abrir(); }
      else if (t.hasAttribute('data-salvar')) salvar();
    });
    el.querySelector('#tmNome').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); salvar(); } });
    if (!nome) setTimeout(function () { var i = el.querySelector('#tmNome'); if (i) i.focus(); }, 40);
  }

  // -- Busca rápida: páginas, ações, planos, disciplinas e provas -------------
  function uiBuscaItens() {
    var itens = [];
    NAV.forEach(function (g) {
      g.itens.forEach(function (it) {
        itens.push({ sec: 'Ir para', ico: it.ico, nome: it.nome, sub: it.dica, href: it.href, extra: g.g });
      });
    });
    itens.push({ sec: 'Ações', ico: 'mais', nome: 'Novo plano', sub: 'Semestre, residência, ENAMED ou objetivo', href: 'planos.html?novo=1' });
    itens.push({ sec: 'Ações', ico: 'mais', nome: 'Nova disciplina', sub: 'No plano em edição', href: 'disciplinas.html?nova=1' });
    itens.push({ sec: 'Ações', ico: 'hist', nome: 'Estudar agora', sub: 'Diário de hoje e cronômetro', href: 'historico.html' });
    itens.push({ sec: 'Ações', ico: 'tema', nome: 'Alternar tema claro/escuro', sub: '', fn: toggle });
    itens.push({ sec: 'Ações', ico: 'ajustes', nome: 'Meu perfil', sub: 'Nome, aparência e conta', fn: uiPerfil });

    var foco = ctxFocusId();
    ctxPlanos().forEach(function (p) {
      if (!p || !p.id) return;
      var st = ctxIsConcluido(p) ? 'concluído' : (ctxIsActive(p.id) ? (p.id === foco ? 'em edição' : 'ativo') : 'em andamento');
      itens.push({ sec: 'Planos', emoji: tipoIcon(p.tipo), nome: p.nome || 'Plano', sub: st, href: 'planos.html#' + encodeURIComponent(p.id) });
    });

    var hoje = tzTodayKey();
    var discs = jparse(lsGet(LIVE_KEYS.disciplinas), []);
    var provas = [];
    (Array.isArray(discs) ? discs : []).forEach(function (d) {
      if (!d || !d.id) return;
      var link = 'disciplinas.html?edit=' + encodeURIComponent(d.id);
      itens.push({ sec: 'Disciplinas', cor: d.cor || '#C2255C', nome: d.nome || 'Disciplina', sub: d.status === 'concluida' ? 'concluída' : (d.prof || ''), href: link });
      if (d.status === 'concluida') return;
      (d.provas || []).forEach(function (pv) {
        if (!pv || !pv.data || pv.data < hoje) return;
        provas.push({ sec: 'Próximas provas', ico: 'plan', nome: pv.nome || 'Prova', sub: (d.nome || '') + ' · ' + matFmtDataBR(pv.data), href: link, data: pv.data });
      });
    });
    provas.sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : 0; });
    return itens.concat(provas);
  }

  function uiBusca() {
    uiFecharGaveta();
    var todos = uiBuscaItens();
    var m = uiModal('tm-palette',
      '<div class="tm-pal-top">' + uiIco('busca')
      + '<input type="text" id="tmPalInput" placeholder="Buscar página, plano, disciplina ou prova…" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Buscar">'
      + '<kbd data-x>esc</kbd></div>'
      + '<div class="tm-pal-list" role="listbox" aria-label="Resultados"></div>'
      + '<div class="tm-pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navegar</span><span><kbd>↵</kbd> abrir</span></div>',
      'Busca rápida');
    var el = m.el, input = el.querySelector('#tmPalInput'), lista = el.querySelector('.tm-pal-list');
    var visiveis = [], sel = 0;
    var pinta = function () {
      var q = uiNorm(input.value.trim());
      visiveis = todos.filter(function (it) {
        if (!q) return it.sec !== 'Disciplinas' || todos.length < 40;
        return uiNorm(it.nome + ' ' + (it.sub || '') + ' ' + (it.extra || '') + ' ' + it.sec).indexOf(q) !== -1;
      });
      if (q) visiveis.sort(function (a, b) {
        var pa = uiNorm(a.nome).indexOf(q) === 0 ? 0 : 1, pb = uiNorm(b.nome).indexOf(q) === 0 ? 0 : 1;
        return pa - pb;
      });
      if (sel >= visiveis.length) sel = Math.max(0, visiveis.length - 1);
      if (!visiveis.length) { lista.innerHTML = '<div class="tm-pal-empty">Nada encontrado para “' + escTxt(input.value.trim()) + '”.</div>'; return; }
      var html = '', secAtual = null;
      visiveis.forEach(function (it, i) {
        if (!q && it.sec !== secAtual) { secAtual = it.sec; html += '<div class="tm-pal-sec">' + escTxt(it.sec) + '</div>'; }
        var marca = it.emoji ? '<span class="tm-pal-emoji" aria-hidden="true">' + escTxt(it.emoji) + '</span>'
          : it.cor ? '<span class="tm-pal-dot" style="background:' + escTxt(it.cor) + '" aria-hidden="true"></span>'
          : uiIco(it.ico || 'home');
        html += '<button type="button" class="tm-pal-item' + (i === sel ? ' sel' : '') + '" role="option" data-i="' + i + '" aria-selected="' + (i === sel) + '">'
          + marca + '<span class="tm-pal-nome">' + escTxt(it.nome) + '</span>'
          + '<small>' + escTxt(q ? ((it.sub ? it.sub + ' · ' : '') + it.sec) : (it.sub || '')) + '</small></button>';
      });
      lista.innerHTML = html;
      var atual = lista.querySelector('.tm-pal-item.sel');
      if (atual && atual.scrollIntoView) atual.scrollIntoView({ block: 'nearest' });
    };
    var abre = function (it) {
      if (!it) return;
      m.fechar();
      if (it.fn) { it.fn(); return; }
      if (it.href) location.href = it.href;
    };
    input.addEventListener('input', function () { sel = 0; pinta(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(visiveis.length - 1, sel + 1); pinta(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); pinta(); }
      else if (e.key === 'Enter') { e.preventDefault(); abre(visiveis[sel]); }
    });
    lista.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.tm-pal-item') : null;
      if (b) abre(visiveis[parseInt(b.getAttribute('data-i'), 10)]);
    });
    pinta();
    setTimeout(function () { input.focus(); }, 30);
  }

  // -- Celular: barra de abas fixa embaixo + menu lateral em gaveta -----------
  function uiFecharGaveta() { if (document.body) document.body.classList.remove('tm-drawer-open'); }
  function uiAlternarGaveta() { document.body.classList.toggle('tm-drawer-open'); }
  function uiMobileNav() {
    var sidebar = document.querySelector('.app > .sidebar');
    if (!sidebar || document.querySelector('.tm-tabbar')) return;
    var pag = uiPagina();
    var instalado = false;
    try { instalado = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true; } catch (e) {}
    var abas = [
      { href: instalado ? 'app.html' : 'index.html', nome: 'Início', ico: 'home', pag: 'index.html' },
      { href: 'historico.html', nome: 'Histórico', ico: 'hist', pag: 'historico.html' },
      { href: 'plannerstudy.html', nome: 'Planejamento', ico: 'plan', pag: 'plannerstudy.html' },
      { href: 'revisoes.html', nome: 'Revisões', ico: 'rev', pag: 'revisoes.html' }
    ];
    var bar = document.createElement('nav');
    bar.className = 'tm-tabbar';
    bar.setAttribute('aria-label', 'Navegação principal');
    bar.innerHTML = abas.map(function (a) {
      var ativo = a.pag === pag;
      return '<a class="tm-tab' + (ativo ? ' active' : '') + '" href="' + a.href + '"' + (ativo ? ' aria-current="page"' : '') + '>' + uiIco(a.ico) + '<span>' + a.nome + '</span></a>';
    }).join('') + '<button type="button" class="tm-tab" data-tm="gaveta" aria-label="Abrir menu completo">' + uiIco('menu') + '<span>Menu</span></button>';
    document.body.appendChild(bar);

    var scrim = document.createElement('div');
    scrim.className = 'tm-scrim';
    scrim.addEventListener('click', uiFecharGaveta);
    document.body.appendChild(scrim);

    var x = document.createElement('button');
    x.type = 'button';
    x.className = 'tm-drawer-x';
    x.setAttribute('aria-label', 'Fechar menu');
    x.textContent = '×';
    x.addEventListener('click', uiFecharGaveta);
    sidebar.insertBefore(x, sidebar.firstChild);
  }

  function uiInit() {
    if (!document.querySelector('.app > .sidebar')) return;   // app.html e 404 têm casca própria
    uiRenderPerfil();
    uiMobileNav();
    uiSeloRevisoes();
    if (uiInit.feito) return;
    uiInit.feito = true;
    // O selo das revisões acompanha o que muda: nesta aba (registro de
    // revisão), em outra aba, pela nuvem e na virada do dia.
    window.addEventListener('tmrevisoes', uiSeloRevisoes);
    window.addEventListener('tmsync', function (e) { if (e && e.detail && e.detail.applied) uiSeloRevisoes(); });
    window.addEventListener('storage', function (e) { if (!e || !e.key || e.key === 'historicoEstudos') uiSeloRevisoes(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) uiSeloRevisoes(); });
    setInterval(uiSeloRevisoes, 60 * 1000);
    // Nem toda gravação do feed avisa (o Histórico grava direto): confere de
    // novo logo depois de cada clique ou envio de formulário.
    var seloT = null;
    var seloDepois = function () { clearTimeout(seloT); seloT = setTimeout(uiSeloRevisoes, 600); };
    document.addEventListener('click', seloDepois, true);
    document.addEventListener('submit', seloDepois, true);
    ['tmsync', 'tmsync-pendentes', 'online', 'offline'].forEach(function (ev) { window.addEventListener(ev, uiAtualizaSyncPerfil); });
    // O plano em foco mudou em outro aparelho (sync.js já trocou os dados de
    // lugar, sem perder nada): atualiza o chip e oferece recarregar a página.
    window.addEventListener('tmsync', function (e) {
      if (!e || !e.detail || !e.detail.foco) return;
      renderContextIndicator();
      var id = ctxFocusId(), nome = '';
      ctxPlanos().forEach(function (p) { if (p && p.id === id) nome = p.nome || ''; });
      uiToast('O plano em foco mudou em outro aparelho' + (nome ? ': ' + nome : '') + '.', {
        ms: 12000, acao: { rotulo: 'Atualizar', fn: function () { try { location.reload(); } catch (x) {} } }
      });
    });
    document.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('[data-tm]') : null;
      if (!t) return;
      var acao = t.getAttribute('data-tm');
      if (acao === 'busca') { e.preventDefault(); uiBusca(); }
      else if (acao === 'perfil') { e.preventDefault(); uiPerfil(); }
      else if (acao === 'gaveta') { e.preventDefault(); uiAlternarGaveta(); }
    });
    document.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      var digitando = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); uiBusca(); }
      else if (e.key === '/' && !digitando && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); uiBusca(); }
      else if (e.key === 'Escape' && document.body.classList.contains('tm-drawer-open')) uiFecharGaveta();
    });
    // No Mac o atalho é ⌘K; nos demais, Ctrl K.
    var mac = /Mac|iPhone|iPad/.test(navigator.platform || '');
    Array.prototype.forEach.call(document.querySelectorAll('.tm-search kbd'), function (k) { k.textContent = mac ? '⌘K' : 'Ctrl K'; });
  }

  // -- Revisões por fazer: atrasadas e de hoje -------------------------------
  // Lidas do feed (historicoEstudos), que vale pra todos os planos — o mesmo
  // que a página Revisões conta. Uma revisão a fazer é a agendada de uma
  // sequência ou a revisão única (mesma regra de ehItem em revisoes.js).
  var REV_PRESETS = { '3-revisoes': [1, 7, 30], '5-revisoes': [1, 3, 7, 14, 30], '4-revisoes': [1, 7, 30, 60], '6-revisoes': [1, 3, 7, 15, 30, 60] };
  function revEhItem(r) {
    if (!r || r.revisar !== true) return false;
    if (r.scheduled) return true;
    var offs = Array.isArray(r.revOffsets) ? r.revOffsets : (REV_PRESETS[r.metodologia] || []);
    return !!r.revConfigured && offs.length === 0;
  }
  function revPorFazer() {
    var hoje = tzTodayKey();
    var feed = jparse(lsGet('historicoEstudos'), []);
    var out = { atrasadas: [], hoje: [], hojeKey: hoje };
    if (!Array.isArray(feed)) return out;
    var t0 = new Date(hoje + 'T12:00:00');
    feed.forEach(function (r) {
      if (!revEhItem(r) || r.concluido) return;
      var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(r.data || '');
      if (!m) return;
      var iso = m[3] + '-' + m[2] + '-' + m[1];
      if (iso > hoje) return;
      var it = { id: r.id, materia: r.materia || 'Revisão', conteudo: r.conteudo || '', data: iso, discId: r.discId || null,
                 dias: Math.round((t0 - new Date(iso + 'T12:00:00')) / 86400000) };
      (iso < hoje ? out.atrasadas : out.hoje).push(it);
    });
    out.atrasadas.sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : 0; });
    return out;
  }
  // Selo no item "Revisões" do menu e da barra de abas do celular: quantas
  // revisões há pra fazer até hoje (vermelho quando alguma está atrasada).
  function uiSeloRevisoes() {
    var rp;
    try { rp = revPorFazer(); } catch (e) { return; }
    var n = rp.atrasadas.length + rp.hoje.length;
    var titulo = n ? (rp.atrasadas.length ? rp.atrasadas.length + (rp.atrasadas.length === 1 ? ' revisão atrasada' : ' revisões atrasadas') : '')
      + (rp.atrasadas.length && rp.hoje.length ? ' e ' : '') + (rp.hoje.length ? rp.hoje.length + ' pra hoje' : '') : '';
    document.querySelectorAll('.sidebar a.nav-item[href="revisoes.html"], .tm-tabbar a[href="revisoes.html"]').forEach(function (a) {
      var s = a.querySelector('.tm-selo-rev');
      if (!n) { if (s) s.remove(); a.removeAttribute('title'); return; }
      if (!s) { s = document.createElement('span'); s.className = 'tm-selo-rev'; a.appendChild(s); }
      s.textContent = n > 99 ? '99+' : String(n);
      s.classList.toggle('atr', rp.atrasadas.length > 0);
      a.setAttribute('title', titulo);
    });
  }

  window.TrackerMedUI = {
    revisoesPorFazer: revPorFazer,
    seloRevisoes: uiSeloRevisoes,
    toast: uiToast,
    busca: uiBusca,
    perfil: uiPerfil,
    renderPerfil: uiRenderPerfil,
    nome: uiNome,
    nav: NAV
  };

  // Monta os extras da barra lateral quando o DOM estiver pronto (fica no fim
  // do arquivo pra tudo acima já estar definido).
  function renderSidebarExtras() {
    renderContextIndicator();
    uiInit();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderSidebarExtras);
  } else {
    renderSidebarExtras();
  }

  window.TrackerMedTheme = { toggle, apply, current, mode, setMode };
  window.TrackerMedContext = {
    MAX: MAX_ATIVOS,
    planos: ctxPlanos,
    focusId: ctxFocusId,
    activeIds: ctxActiveIds,
    activePlanos: ctxActivePlanos,
    isActive: ctxIsActive,
    activate: ctxActivate,
    deactivate: ctxDeactivate,
    setFocus: ctxSetFocus,
    switchTo: ctxSwitchTo,
    deactivateReload: ctxDeactivateReload,
    snapshotOf: ctxSnapshotOf,
    switcherHTML: ctxSwitcherHTML,
    tipoIcon: tipoIcon,
    isConcluido: ctxIsConcluido,
    concluidoEm: ctxConcluidoEm,
    concluir: ctxConcluir,
    reabrir: ctxReabrir,
    refresh: renderContextIndicator
  };
})();
