/* TrackerMed · etapas de uma sessão de estudo — tela "Dividir em etapas".
 *
 * Uma sessão planejada pode ser cumprida em pedaços: cada etapa tem dia,
 * horário, tempo e atividade próprios, e todas seguem ligadas ao mesmo plano.
 * As contas e o formato dos dados estão em theme.js (TrackerMedAgenda, "Sessão
 * dividida em etapas"); aqui fica o que as páginas mostram: o editor de etapas,
 * os chips de atividade e o que precisa sair junto quando uma etapa é apagada.
 *
 * Carregado por historico.html e plannerstudy.html (depois de theme.js e
 * simulados.js):
 *   TrackerMedEtapas.abrir(blocoId, { aoSalvar, editarRegistro, trocarMateria, nova })
 *   TrackerMedEtapas.chips(host, { mods, outra, questoes, aoMudar })
 *   TrackerMedEtapas.apagarEtapa(blocoId) / apagarSessao(blocoId)   (confirmam)
 *   TrackerMedEtapas.encerrar(blocoId) / reabrir(blocoId)
 */
(function () {
  const AG = window.TrackerMedAgenda;
  if (!AG || !AG.novaEtapa) return;
  const T = window.TrackerMedTime;
  const HIST_KEY = 'historicoEstudos', DISC_KEY = 'trackermed.disciplinas.v1';
  const TOL = AG.AG_TOL;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ler = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const min = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : NaN; };
  const hhmm = v => { v = Math.max(0, Math.min(1439, Math.round(v))); return String(Math.floor(v / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0'); };
  const fmt = AG.fmtMin;
  const data = k => new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10), 12);
  const maisDias = (k, n) => { const d = data(k); d.setDate(d.getDate() + n); return T.keyOf(d); };
  const dia = k => { try { return data(k).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace(/\./g, ''); } catch (e) { return k; } };
  const agoraMin = () => { const n = T.now(); return n.getHours() * 60 + n.getMinutes(); };
  const toast = (m, o) => { const U = window.TrackerMedUI; if (U && U.toast) U.toast(m, o); };
  const materia = b => { const d = b.discId ? (ler(DISC_KEY, []) || []).find(x => x && x.id === b.discId) : null; return (d && d.nome) || b.matNome || 'Estudo'; };

  const CSS = `
.te-box{width:620px!important;max-height:calc(100vh - 40px);overflow-y:auto}
.te-bar{height:9px;background:rgba(43,15,38,.10);border-radius:999px;overflow:hidden;display:flex}
.te-bar .f{background:#43A047}.te-bar .m{background:repeating-linear-gradient(45deg,var(--cobalt,#C2255C) 0 4px,#E9A9BF 4px 8px)}
.te-leg{display:flex;flex-wrap:wrap;gap:2px 14px;font-size:12px;color:var(--text-mute,#7D6B77);margin-top:6px}
.te-leg i{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.te-leg b{color:var(--text,#2B0F26);font-weight:600}
.te-card{border:1px solid var(--line,#EFDBDD);border-radius:12px;background:var(--paper,#FAF0EE);padding:12px 14px;margin-bottom:10px}
.te-card.ok{background:#F1F8F2;border-color:#BFE0C2}
.te-ch{display:flex;align-items:center;gap:8px 10px;flex-wrap:wrap;font-size:13.5px;font-weight:700;color:var(--text,#2B0F26)}
.te-ch .te-dur{margin-left:auto;font-family:Fraunces,serif;font-style:italic;font-size:19px;font-weight:500;color:var(--cobalt,#C2255C)}
.te-card.ok .te-dur{color:#2E7D32}
.te-ic{background:transparent;border:none;color:#A8929F;font-size:13px;cursor:pointer;padding:6px;min-width:30px;min-height:30px;border-radius:7px;line-height:1}
.te-ic:hover{color:var(--cobalt,#C2255C);background:rgba(194,37,92,.08)}
.te-seg{display:inline-flex;border:1px solid var(--line,#EFDBDD);border-radius:999px;overflow:hidden;background:var(--card,#fff)}
.te-seg button{border:none;background:transparent;padding:5px 12px;font:600 11.5px Inter,sans-serif;color:var(--text-mute,#7D6B77);cursor:pointer}
.te-seg button.on{background:var(--cobalt,#C2255C);color:#fff}.te-seg button.on.k{background:#2E7D32}
.te-3{display:grid;grid-template-columns:1.2fr 1fr 1fr;gap:10px;margin-top:10px}
.te-3 .mfield{margin-bottom:10px;min-width:0}.te-3 .mfield input{padding:8px 10px;background:var(--card,#fff);min-width:0}
.te-lin{font-size:12.5px;color:var(--text-mute,#7D6B77);margin-top:6px;display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center}
.te-lin .tm-mod{margin:0}
.te-chips{display:flex;flex-wrap:wrap;gap:6px}
.te-chips button{padding:6px 11px;border:1px solid var(--line,#EFDBDD);border-radius:999px;background:var(--card,#fff);color:var(--text-soft,#5b4656);font:600 12px Inter,sans-serif;cursor:pointer}
.te-chips button:hover:not(.on){border-color:var(--cobalt,#C2255C);color:var(--cobalt,#C2255C)}
.te-chips button.on{background:var(--cobalt,#C2255C);border-color:var(--cobalt,#C2255C);color:#fff}
.te-seg button:focus-visible,.te-chips button:focus-visible,.te-ic:focus-visible,.te-add:focus-visible,.te-txt:focus-visible{outline:none;box-shadow:var(--ring,0 0 0 3px rgba(194,37,92,.3))}
.te-outra{width:100%;margin-top:8px;padding:8px 10px;border:1px solid var(--line,#EFDBDD);border-radius:8px;background:var(--card,#fff);color:var(--text,#2B0F26);font:13px Inter,sans-serif}
.te-q:not(:empty){margin-top:8px}.te-q .tms-at-add{display:none}
.te-hint{font-size:11.5px;color:var(--text-mute,#7D6B77);margin-top:8px;line-height:1.45}
.te-erro{color:var(--rose,#D6336C);font-size:12.5px;font-weight:600;margin:0 0 10px}
.te-add{width:100%;border:1px dashed var(--cobalt,#C2255C);background:transparent;border-radius:10px;padding:10px;color:var(--cobalt,#C2255C);font:600 13px Inter,sans-serif;margin-bottom:12px;cursor:pointer}
.te-txt{background:transparent;border:none;padding:6px 0;color:var(--cobalt,#C2255C);font:600 12px Inter,sans-serif;cursor:pointer;text-align:left}
.te-txt.del{color:var(--rose,#D6336C)}
.te-pe{display:flex;flex-direction:column;align-items:flex-start}
[data-theme="dark"] .te-bar{background:rgba(255,255,255,.12)}
[data-theme="dark"] .te-card{background:var(--surface-soft);border-color:var(--border)}
[data-theme="dark"] .te-card.ok{background:rgba(67,160,71,.14);border-color:rgba(67,160,71,.4)}
[data-theme="dark"] .te-card.ok .te-dur{color:#81C784}
[data-theme="dark"] .te-chips button:not(.on),[data-theme="dark"] .te-seg,[data-theme="dark"] .te-outra{background:var(--surface);border-color:var(--border);color:var(--text-soft)}
@media (max-width:520px){.te-3{grid-template-columns:1fr 1fr}.te-3 .mfield:first-child{grid-column:1/-1}.te-box .mactions{flex-wrap:wrap}.te-pe{width:100%}.te-ch .te-seg{order:5}}
`;
  function estilo() {
    if (document.getElementById('te-css')) return;
    const s = document.createElement('style');
    s.id = 'te-css'; s.textContent = CSS;
    document.head.appendChild(s);
  }

  // ---- chips de atividade (as modalidades do registro) ---------------------
  // `questoes`: campo de questões (simulados.js) — com ele, os chips de Simulado
  // e Bloco de questões abrem os campos; sem ele, só dizem o que se pretende fazer.
  function chips(host, o) {
    estilo();
    o = o || {};
    const sel = new Set((o.mods || []).filter(k => AG.MOD[k]));
    let campo = o.questoes || null;
    host.innerHTML = `<div class="te-chips" role="group" aria-label="${esc(o.rotulo || 'Atividade')}">${AG.MODALIDADES.map(m => `<button type="button" data-mod="${m.k}">${m.icon} ${esc(m.nome)}</button>`).join('')}</div>`
      + '<input type="text" class="te-outra" maxlength="80" placeholder="Qual? ex: aula prática, discussão de caso" aria-label="Outra atividade">';
    const outra = host.querySelector('.te-outra');
    outra.value = o.outra || '';
    const linhas = k => campo ? [...campo.el.querySelectorAll('.tms-at-item')].filter(r => (r.dataset.tipo === 'questoes') === (k === 'questoes')) : [];
    const ligado = k => (campo && AG.MOD[k].q) ? linhas(k).length > 0 : sel.has(k);
    function pintar() {
      host.querySelectorAll('[data-mod]').forEach(b => { const on = ligado(b.dataset.mod); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
      outra.style.display = sel.has('outro') ? '' : 'none';
    }
    const mudou = () => { if (o.aoMudar) o.aoMudar(); };
    host.addEventListener('click', e => {
      const b = e.target.closest('[data-mod]');
      if (!b) return;
      const k = b.dataset.mod;
      if (campo && AG.MOD[k].q) {
        const l = linhas(k);
        if (!l.length) campo.adicionar(k);
        else l.forEach(r => { const rm = r.querySelector('[data-at="rm"]'); if (rm) rm.click(); });
      } else if (sel.has(k)) sel.delete(k); else sel.add(k);
      pintar();
      if (k === 'outro' && sel.has('outro')) outra.focus();
      mudou();
    });
    outra.addEventListener('input', mudou);
    pintar();
    return {
      pintar,
      usarCampo(c) {
        campo = c;
        // o que estava marcado como pretendido abre a linha pra preencher (e vice-versa)
        ['simulado', 'questoes'].forEach(k => { if (c && sel.has(k) && !linhas(k).length) c.adicionar(k); });
        pintar();
      },
      ler: () => ({ mods: AG.MODALIDADES.map(m => m.k).filter(ligado), outra: sel.has('outro') ? outra.value.trim() : '' })
    };
  }

  // ---- o que sai junto com uma etapa apagada -------------------------------
  // Simulados lançados nela, avanço em material e a entrada do histórico
  // (conteúdo com revisões já configuradas fica em Revisões, solto). As tarefas
  // ligadas a ela passam pra sessão.
  function tirarRastro(id) {
    const S = window.TrackerMedSimulados, M = window.TrackerMedMateriais;
    if (S && S.removerDaSessao) S.removerDaSessao(id);
    if (M && M.logDesvincularBloco) M.logDesvincularBloco(id);
    const h = ler(HIST_KEY, []);
    if (!Array.isArray(h)) return;
    const meu = r => r && r.blocoId === id && !r.parentId;
    if (!h.some(meu)) return;
    localStorage.setItem(HIST_KEY, JSON.stringify(h.filter(r => !(meu(r) && !r.revConfigured)).map(r => meu(r) ? Object.assign({}, r, { blocoId: null }) : r)));
  }
  const nSims = id => { const S = window.TrackerMedSimulados; return S && S.daSessao ? S.daSessao(id).length : 0; };
  const txtSims = n => n ? (n === 1 ? '\n\nO simulado ou bloco de questões lançado nela também é apagado.' : `\n\nOs ${n} simulados ou blocos de questões lançados também são apagados.`) : '';

  function apagarEtapa(id) {
    const plan = AG.lerPlano(), s = AG.sessao(id, plan);
    const e = s && s.etapas.find(x => x.id === id);
    if (!e) return false;
    const oQue = e.feitoMin > 0 ? `O tempo dela (${fmt(e.feitoMin)}) sai dos totais e volta a faltar na sessão.` : 'O tempo dela volta a ficar sem horário.';
    if (!confirm(`Apagar a etapa ${e.n} (${dia(e.data)}${e.ini ? ', ' + e.ini + '–' + e.fim : ''})?\n\n${oQue} As outras etapas não mudam.${txtSims(nSims(id))}`)) return false;
    AG.apagarEtapa(plan, id);
    AG.gravarPlano(plan);
    tirarRastro(id);
    AG.tarefasParaRaiz([id], s.id);
    return true;
  }
  function apagarSessao(id) {
    const plan = AG.lerPlano(), s = AG.sessao(id, plan);
    if (!s) return false;
    const n = s.etapas.length;
    if (!confirm(`Apagar a sessão toda? ${n > 1 ? `As ${n} etapas saem` : 'A etapa sai'} do planejamento e do Histórico${s.feitoMin > 0 ? `, com ${fmt(s.feitoMin)} de estudo` : ''}.${txtSims(s.etapas.reduce((t, e) => t + nSims(e.id), 0))}\n\nEssa ação não pode ser desfeita.`)) return false;
    const ids = {};
    ids[s.id] = 1;
    s.etapas.forEach(e => { ids[e.id] = 1; });
    Object.keys(plan).forEach(wk => { plan[wk] = (plan[wk] || []).filter(b => !(b && ids[b.id])); });
    AG.gravarPlano(plan);
    AG.tarefasParaRaiz(Object.keys(ids), s.id);
    Object.keys(ids).forEach(tirarRastro);
    return true;
  }
  // Encerra com o que foi feito (as etapas marcadas e não começadas saem).
  function encerrar(id) {
    const plan = AG.lerPlano(), s = AG.sessao(id, plan);
    if (!s || !s.feitoMin) return false;
    const fora = s.etapas.filter(e => e.aberta && !e.feitoMin);
    if (!confirm(`Encerrar a sessão com ${fmt(s.feitoMin)} de ${fmt(s.previstoMin)}?${fora.length ? `\n\n${fora.length === 1 ? 'A etapa ainda não feita sai' : `As ${fora.length} etapas ainda não feitas saem`} da agenda (${fora.map(e => dia(e.data) + (e.ini ? ' ' + e.ini : '')).join(', ')}).` : ''}`)) return false;
    const sairam = AG.encerrarSessao(plan, s.id);
    AG.gravarPlano(plan);
    AG.tarefasParaRaiz(sairam, s.id);
    return true;
  }
  function reabrir(id) {
    const plan = AG.lerPlano();
    if (!AG.reabrirSessao(plan, id)) return false;
    AG.gravarPlano(plan);
    return true;
  }

  // Próximo horário livre pra uma etapa de `dur` minutos: hoje, depois do que já
  // está marcado; não cabendo no dia, amanhã no horário da sessão.
  function sugerir(dur, s, ocupados) {
    const plan = AG.lerPlano(), hojeK = T.todayKey();
    let d = s.data > hojeK ? s.data : hojeK, ini = min(s.fim);
    if (isNaN(ini)) ini = 0;
    if (d !== s.data) ini = 0;
    if (d === hojeK) ini = Math.max(ini, Math.ceil(agoraMin() / 30) * 30);
    const ocupa = [];
    Object.keys(plan).forEach(wk => (plan[wk] || []).forEach(b => {
      if (b && !b.feito && !b.semEtapa && b.id !== s.id && dataDe(wk, b) === d) ocupa.push([min(b.ini), min(b.fim)]);
    }));
    (ocupados || []).forEach(o => { if (o.data === d) ocupa.push([min(o.ini), min(o.fim)]); });
    ocupa.sort((a, b) => a[0] - b[0]).forEach(([a, z]) => { if (ini < z && ini + dur > a) ini = z; });
    if (ini + dur > 23 * 60 + 59) { d = maisDias(d, 1); ini = min(s.ini); if (isNaN(ini) || ini + dur > 23 * 60 + 59) ini = Math.max(0, Math.min(19 * 60, 23 * 60 + 59 - dur)); }
    const F = window.TrackerMedFolgas;
    if (F) d = F.diaAberto(d);   // folga: o resto fica pra depois da volta
    return { data: d, ini: hhmm(ini), fim: hhmm(ini + dur) };
  }
  function dataDe(wk, b) { return b.data || maisDias(wk, b.dia === 0 ? 6 : b.dia - 1); }

  // ---- editor "Dividir em etapas" ------------------------------------------
  let st = null;   // { id, s (plano da sessão), opts, linhas: [...], apagadas: [ids], sujo }

  function modal() {
    let m = document.getElementById('etapasModal');
    if (m) return m;
    m = document.createElement('div');
    m.className = 'modal-backdrop'; m.id = 'etapasModal';
    m.innerHTML = '<div class="modal-box te-box" role="dialog" aria-modal="true" aria-label="Dividir em etapas"></div>';
    m.addEventListener('mousedown', e => { if (e.target === m) fechar(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && m.classList.contains('open')) fechar(); });
    document.body.appendChild(m);
    return m;
  }
  function fechar() {
    if (st && st.sujo && !confirm('Fechar sem salvar as etapas?')) return;
    modal().classList.remove('open');
    st = null;
  }

  //   opts = { aoSalvar(), editarRegistro(id), nova: true (já abre com mais uma),
  //            trocarMateria() (o que abre "Trocar matéria ou conteúdo") }
  function abrir(blocoId, opts) {
    estilo();
    const plan = AG.lerPlano(), f = AG.achar(plan, AG.raizId(plan, blocoId));
    if (!f || !AG.planejada(f.b)) { alert('Essa sessão não existe mais no planejamento.'); return; }
    const b = f.b;
    if (b.transferidoPara && !b.feito) { alert('Essa sessão já foi transferida pra outro dia. Divida a sessão nova.'); return; }
    let s = AG.sessao(b.id, plan);
    const linhas = [];
    if (s) {
      s.etapas.forEach(e => linhas.push({ id: e.id, fixa: e.feito || e.movida, movida: e.movida, feita: e.feito, data: e.data, ini: e.ini || e.b.ini || '', fim: e.fim || e.b.fim || '', min: e.feitoMin,
        mods: e.b.modalidadesPrev, outra: e.b.modalidadePrevOutra, b: e.b }));
    } else {
      const p = AG.previstoDe(f.wk, b), feitoMin = b.minutosFeitos != null ? Math.round(Number(b.minutosFeitos) || 0) : (b.feito ? p.minutos : 0);
      s = { id: b.id, b, data: p.data, ini: p.ini || '', fim: p.fim || '', conteudo: p.conteudo || '', previstoMin: p.minutos || 0, nova: true };
      const ini = isNaN(min(p.ini)) ? min(b.ini) : min(p.ini);
      if (b.feito) linhas.push({ id: b.id, fixa: true, feita: true, data: dataDe(f.wk, b), ini: b.ini || '', fim: b.fim || '', min: feitoMin, b });
      else {
        // Já tem tempo (parou no meio): etapa 1 é o que foi feito. Sem tempo, a
        // primeira metade — feita, se a hora dela já passou.
        const dur = feitoMin > 0 ? feitoMin : Math.max(TOL, Math.round(s.previstoMin / 2 / 5) * 5);
        const fim = Math.min(1439, ini + dur), hojeK = T.todayKey();
        const passou = feitoMin > 0 || p.data < hojeK || (p.data === hojeK && fim <= agoraMin());
        linhas.push({ id: b.id, feita: passou, data: feitoMin > 0 ? dataDe(f.wk, b) : p.data, ini: hhmm(ini), fim: hhmm(fim), min: feitoMin, minDe: feitoMin > 0 ? hhmm(ini) + hhmm(fim) : '', mods: b.modalidades, outra: b.modalidadeOutra, b });
      }
    }
    st = { id: b.id, s, opts: opts || {}, linhas: [], apagadas: [], sujo: false };
    const conteudo = b.conteudo || s.conteudo;
    const box = modal().querySelector('.te-box');
    box.innerHTML = `<button type="button" class="mbtn-close" data-te="fechar" aria-label="Fechar">×</button>
<h2>Dividir em <i>etapas</i></h2>
<div class="modal-sub">${esc(materia(b))}${conteudo ? ' · ' + esc(conteudo) : ''} · planejado ${esc(dia(s.data))}${s.ini && s.fim ? ', ' + esc(s.ini) + '–' + esc(s.fim) : ''} (${fmt(s.previstoMin)})</div>
<div style="margin:0 0 16px" class="te-res"></div>
<div class="te-lista"></div>
<button type="button" class="te-add" data-te="add">+ Mais uma etapa</button>
<div class="te-erro" role="alert" hidden></div>
<div class="live-preview on te-prev" aria-live="polite"></div>
<div class="mactions"><div class="te-pe">${s.nova ? '' : (st.opts.trocarMateria ? '<button type="button" class="te-txt" data-te="materia">Trocar matéria ou conteúdo</button>' : '') + pe(s)}</div>
<div style="display:flex;gap:10px;margin-left:auto"><button type="button" class="mbtn-cancel" data-te="fechar">Cancelar</button><button type="button" class="mbtn-save" data-te="salvar">Salvar etapas</button></div></div>`;
    linhas.forEach(l => addLinha(l));
    if (s.nova || (opts && opts.nova)) novaLinha();
    if (!box._te) { box._te = true; box.addEventListener('click', clique); }
    pintar();
    st.sujo = false;
    modal().classList.add('open');
    box.scrollTop = 0;
  }
  function pe(s) {
    let h = '';
    if (s.encerrada) h += '<button type="button" class="te-txt" data-te="reabrir">Reabrir a sessão</button>';
    else if (!s.fechada && s.feitoMin > 0) h += `<button type="button" class="te-txt" data-te="encerrar">Encerrar com ${fmt(s.feitoMin)} de ${fmt(s.previstoMin)}</button>`;
    return h + '<button type="button" class="te-txt del" data-te="apagar-sessao">Apagar a sessão toda</button>';
  }
  const falta = () => st.s.previstoMin - st.linhas.reduce((t, l) => t + minutos(l), 0);
  function novaLinha() {
    const f = falta(), dur = f >= TOL ? f : 30;
    // Entra depois da última etapa (que pode estar em outro dia).
    const u = ordenadas().pop(), s = st.s, ref = { id: s.id, data: s.data, ini: s.ini, fim: s.fim };
    if (u && u.data > s.data) { ref.data = u.data; ref.fim = u.fim; }
    else if (u && u.data === s.data && min(u.fim) > (min(s.fim) || 0)) ref.fim = u.fim;
    addLinha(Object.assign({ feita: false, min: 0 }, sugerir(dur, ref, st.linhas)));
  }
  // Minutos de uma linha: os registrados, enquanto o horário não mudou; senão a duração.
  function minutos(l) {
    if (l.fixa) return l.min;
    if (l.minDe && l.feita && l.minDe === l.ini + l.fim) return l.min;
    const a = min(l.ini), z = min(l.fim);
    return z > a ? z - a : 0;
  }
  function addLinha(l) {
    const el = document.createElement('div');
    el.className = 'te-card';
    l.el = el;
    if (l.fixa) {
      const S = window.TrackerMedSimulados;
      const sims = S && S.daSessao ? S.daSessao(l.id) : [];
      el.innerHTML = `<div class="te-ch"><span class="te-n"></span><span class="te-dur"></span>
${l.movida ? '' : '<button type="button" class="te-ic" data-te="editar" title="Corrigir o registro desta etapa" aria-label="Corrigir o registro">✎</button>'}<button type="button" class="te-ic" data-te="rm" title="Apagar só esta etapa" aria-label="Apagar a etapa">🗑</button></div>
<div class="te-lin"><span>${esc(dia(l.data))}${l.ini ? ' · ' + esc(l.ini) + '–' + esc(l.fim) : ''}</span>${l.movida ? '<span>transferida pra outro dia</span>' : AG.modalidadesHTML(l.b, sims)}</div>`;
    } else {
      el.innerHTML = `<div class="te-ch"><span class="te-n"></span><span class="te-seg" role="group" aria-label="Situação da etapa"><button type="button" data-te="feita">✓ já fiz</button><button type="button" data-te="fazer">vou fazer</button></span>
<span class="te-dur"></span><button type="button" class="te-ic" data-te="rm" title="Tirar esta etapa" aria-label="Tirar a etapa">🗑</button></div>
<div class="te-3"><div class="mfield"><label>Dia</label><input type="date" data-c="data" value="${esc(l.data)}"></div><div class="mfield"><label>Início</label><input type="time" data-c="ini" value="${esc(l.ini)}"></div><div class="mfield"><label>Término</label><input type="time" data-c="fim" value="${esc(l.fim)}"></div></div>
<div class="te-c"></div><div class="te-q"></div><div class="te-hint"></div>`;
      el.querySelectorAll('[data-c]').forEach(i => i.addEventListener('input', () => { l[i.dataset.c] = i.value; st.sujo = true; pintar(); }));
      l.chips = chips(el.querySelector('.te-c'), { mods: l.mods, outra: l.outra, aoMudar: () => { st.sujo = true; pintar(); } });
      if (l.feita) abrirCampo(l);
    }
    st.linhas.push(l);
    document.querySelector('#etapasModal .te-lista').appendChild(el);
    return l;
  }
  function abrirCampo(l) {
    const S = window.TrackerMedSimulados;
    if (!S || !S.campoQuestoes || l.campo) return;
    // Cada simulado conta para o assunto da sessão (matéria › conteúdo › tópico)
    // ou é detalhado no próprio campo.
    // Etapa nova ainda não tem bloco: vale o da sessão.
    const sb = () => l.b || (st && st.s && st.s.b) || {};
    const base = () => { const b = sb(); return { discId: b.discId || null, materia: materia(b), conteudoId: b.conteudoId || null, conteudoNome: b.conteudo || '', topicoId: b.topicoId || null }; };
    l.campo = S.campoQuestoes(l.el.querySelector('.te-q'), { multiplo: true, tipoPadrao: 'simulado', agendados: () => S.agendados(), aoMudar: () => { if (l.chips) l.chips.pintar(); pintar(); }, detalhar: true, base });
    // Sessão parada no meio que já tinha questões lançadas: elas vêm preenchidas.
    const S0 = l.id ? S.daSessao(l.id) : [];
    const semNome = x => S.norm(x.materia) === S.norm(materia(sb())) || (x.detalhe && S.autoNome && S.norm(x.materia) === S.norm(S.autoNome(x.detalhe, !(x.detalhe.materias || []).length)));
    if (S0.length) l.campo.definir(S0.map(x => ({ id: x.id, tipo: S.tipoDe(x), questoes: x.questoes, acertos: x.acertos, tempo: x.tempo, nome: semNome(x) ? '' : (x.materia || ''), finalidade: x.finalidade || null, detalhe: x.detalhe || null })));
    l.chips.usarCampo(l.campo);
  }
  function fecharCampo(l) {
    if (!l.campo) return;
    l.campo = null;
    const q = document.createElement('div');
    q.className = 'te-q';
    l.el.querySelector('.te-q').replaceWith(q);
    l.chips.usarCampo(null);
  }
  function ordenadas() { return st.linhas.slice().sort((a, b) => (a.data + a.ini).localeCompare(b.data + b.ini)); }
  function pintar() {
    if (!st) return;
    const prev = st.s.previstoMin;
    let feito = 0, marcado = 0;
    ordenadas().forEach((l, i) => {
      const m = minutos(l);
      if (l.feita) feito += m; else marcado += m;
      l.n = i + 1;
      l.el.querySelector('.te-n').textContent = `${l.fixa && l.feita ? '✓ ' : ''}Etapa ${l.n}`;
      l.el.querySelector('.te-dur').textContent = m > 0 ? fmt(m) : '—';
      l.el.classList.toggle('ok', !!l.feita);
      if (l.fixa) return;
      l.el.querySelector('[data-te="feita"]').className = l.feita ? 'on k' : '';
      l.el.querySelector('[data-te="fazer"]').className = l.feita ? '' : 'on';
      l.el.querySelector('[data-te="feita"]').setAttribute('aria-pressed', !!l.feita);
      l.el.querySelector('[data-te="fazer"]').setAttribute('aria-pressed', !l.feita);
      const mods = l.chips.ler().mods, q = mods.some(k => AG.MOD[k].q);
      l.el.querySelector('.te-hint').textContent = !l.feita && q ? 'Questões, acertos e tempo você preenche ao registrar a etapa.' : '';
    });
    const sem = Math.max(0, prev - feito - marcado), tot = Math.max(prev, feito + marcado) || 1, alem = feito + marcado - prev;
    const box = modal();
    box.querySelector('.te-res').innerHTML = `<div class="te-bar"><span class="f" style="width:${feito / tot * 100}%"></span><span class="m" style="width:${marcado / tot * 100}%"></span></div>
<div class="te-leg"><span><i style="background:#43A047"></i>feito <b>${fmt(feito)}</b></span><span><i style="background:var(--cobalt,#C2255C)"></i>marcado <b>${fmt(marcado)}</b></span><span><i style="background:#CDBEC7"></i>sem horário <b>${fmt(sem)}</b></span></div>`;
    box.querySelector('.te-prev').innerHTML = `<b>${fmt(feito + marcado)}</b> de ${fmt(prev)} planejadas`
      + (feito > 0 ? ` · ${fmt(feito)} ${feito >= 60 && feito < 120 ? 'feita' : 'feitos'}` : '')
      + (marcado > 0 ? ` · ${fmt(marcado)} por fazer` : '')
      + (alem >= TOL ? ` · +${fmt(alem)} além do planejado` : sem >= TOL ? ` · ${fmt(sem)} sem horário: a sessão continua em andamento` : '');
    box.querySelector('.te-erro').hidden = true;
  }
  function clique(ev) {
    const bt = ev.target.closest('[data-te]');
    if (!bt || !st) return;
    const l = st.linhas.find(x => x.el.contains(bt)), op = bt.dataset.te, o = st.opts, id = st.id;
    const depois = () => { modal().classList.remove('open'); st = null; if (o.aoSalvar) o.aoSalvar(); };
    if (op === 'fechar') fechar();
    else if (op === 'add') { novaLinha(); st.sujo = true; pintar(); st.linhas[st.linhas.length - 1].el.scrollIntoView({ block: 'nearest' }); }
    else if (op === 'salvar') salvar();
    else if (op === 'materia') {
      if (st.sujo && !confirm('Trocar a matéria agora? O que você mudou aqui não foi salvo.')) return;
      modal().classList.remove('open'); st = null;
      o.trocarMateria();
    } else if (op === 'encerrar') { if (encerrar(id)) { depois(); toast('Sessão encerrada'); } }
    else if (op === 'reabrir') { if (reabrir(id)) { depois(); toast('Sessão reaberta'); } }
    else if (op === 'apagar-sessao') { if (apagarSessao(id)) { depois(); toast('Sessão apagada'); } }
    else if (op === 'editar') {
      if (st.sujo && !confirm('Abrir o registro desta etapa? O que você mudou aqui não foi salvo.')) return;
      modal().classList.remove('open'); st = null;
      if (o.editarRegistro) o.editarRegistro(l.id); else location.href = 'historico.html?bloco=' + encodeURIComponent(l.id);
    } else if (op === 'rm') {
      if (l.fixa && !confirm(`Apagar a etapa ${l.n}? Ao salvar, o tempo dela (${fmt(l.min)}) sai dos totais e volta a faltar.${txtSims(nSims(l.id))}`)) return;
      if (l.id) st.apagadas.push(l.id);
      st.linhas.splice(st.linhas.indexOf(l), 1);
      l.el.remove();
      st.sujo = true; pintar();
    } else if (op === 'feita' || op === 'fazer') {
      l.feita = op === 'feita';
      if (l.feita) abrirCampo(l); else fecharCampo(l);
      st.sujo = true; pintar();
    }
  }

  function validar() {
    const hojeK = T.todayKey(), agora = agoraMin(), l = ordenadas();
    if (!l.length) return st.s.nova ? 'Deixe pelo menos uma etapa.' : '';
    for (const x of l) {
      if (x.fixa) continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(x.data || '')) return `Informe o dia da etapa ${x.n}.`;
      if (isNaN(min(x.ini)) || isNaN(min(x.fim))) return `Informe o início e o término da etapa ${x.n}.`;
      if (min(x.fim) <= min(x.ini)) return `Na etapa ${x.n}, o término precisa ser depois do início.`;
      if (x.feita && (x.data > hojeK || (x.data === hojeK && min(x.ini) >= agora))) return `A etapa ${x.n} ainda não aconteceu: marque "vou fazer".`;
      const fg = !x.feita && window.TrackerMedFolgas && TrackerMedFolgas.em(x.data);
      if (fg && fg.fim >= hojeK) return `A etapa ${x.n} cai num dia de ${TrackerMedFolgas.nome(fg)}. Escolha a partir de ${TrackerMedFolgas.diaCurto(TrackerMedFolgas.retornoDe(fg))}.`;
      const c = x.chips.ler();
      if (c.mods.includes('outro') && !c.outra) return `Diga qual foi a outra atividade da etapa ${x.n}.`;
      if (x.campo) {
        const q = x.campo.ler();
        if (q.erro) return `Etapa ${x.n}: ${q.erro}`;
        if (x.campo.el.querySelectorAll('.tms-at-item').length > q.itens.length) return `Preencha as questões e os acertos da etapa ${x.n} (ou desmarque a atividade).`;
        if (x.campo.minutos() > minutos(x)) return `Na etapa ${x.n}, o tempo das questões (${fmt(x.campo.minutos())}) passa da duração (${fmt(minutos(x))}).`;
      }
    }
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
      const a = l[i], b = l[j];
      if ((a.fixa && b.fixa) || a.data !== b.data || !a.ini || !b.ini) continue;
      if (min(a.ini) < min(b.fim) && min(b.ini) < min(a.fim)) return `As etapas ${a.n} e ${b.n} estão no mesmo horário.`;
    }
    return '';
  }

  function salvar() {
    const erro = validar();
    if (erro) { const e = modal().querySelector('.te-erro'); e.textContent = erro; e.hidden = false; e.scrollIntoView({ block: 'nearest' }); return; }
    const o = st.opts, plan = AG.lerPlano(), linhas = ordenadas(), apagadas = st.apagadas, raizId = st.id;
    const r = AG.dividir(plan, raizId);
    if (!r) { alert('Essa sessão mudou em outro lugar. Abra de novo.'); st.sujo = false; fechar(); return; }
    const feitas = [];
    linhas.forEach(l => {
      if (l.fixa) return;
      const c = l.chips.ler();
      let b;
      if (l.id) {
        const f = AG.achar(plan, l.id);
        if (!f || f.b.feito) return;   // apagada ou registrada em outro aparelho
        if (l.feita) {
          AG.garantirPrevisto(f.b, f.wk);
          b = AG.por(plan, f.b, l.data, l.ini, l.fim);
          AG.etapaFeita(b, { feitoMin: minutos(l), mods: c.mods, outra: c.outra });
        } else {
          b = AG.moverEtapa(plan, l.id, l.data, l.ini, l.fim, true);
          AG.definirMods(b, c.mods, c.outra, 'modalidadesPrev', 'modalidadePrevOutra');
        }
      } else b = AG.novaEtapa(plan, raizId, { data: l.data, ini: l.ini, fim: l.fim, feita: l.feita, feitoMin: minutos(l), mods: c.mods, outra: c.outra });
      if (l.feita) feitas.push({ l, b });
    });
    apagadas.forEach(id => AG.apagarEtapa(plan, id, true));
    AG.ajustarSessao(plan, raizId);
    AG.gravarPlano(plan);
    apagadas.forEach(tirarRastro);
    AG.tarefasParaRaiz(apagadas, raizId);
    feitas.forEach(x => registrar(x.b, x.l));
    const s = AG.sessao(raizId, plan);
    st.sujo = false;
    fechar();
    if (o.aoSalvar) o.aoSalvar();
    if (!s) { toast('A sessão voltou a ser uma só'); return; }
    const prox = s.etapas.filter(e => e.aberta)[0];
    toast(`${s.etapas.length} ${s.etapas.length === 1 ? 'etapa' : 'etapas'} · ${fmt(s.feitoMin)} de ${fmt(s.previstoMin)} cumpridas`
      + (prox ? ` · próxima ${prox.data === T.todayKey() ? 'hoje' : dia(prox.data)}${prox.ini ? ' às ' + prox.ini : ''}` : s.semHorarioMin ? ` · ${fmt(s.semHorarioMin)} sem horário` : ''));
  }
  // Etapa marcada como já feita: entra no histórico como as registradas pelo
  // formulário (uma entrada por bloco) e leva os simulados pra Simulados.
  function registrar(b, l) {
    const S = window.TrackerMedSimulados, h = ler(HIST_KEY, []), nome = materia(b);
    if (Array.isArray(h) && !h.some(r => r && r.blocoId === b.id && !r.parentId)) {
      const rec = { id: 'b-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), data: data(b.data).toLocaleDateString('pt-BR'), materia: nome, conteudo: b.conteudo || '', conteudoId: b.conteudoId || null, topicoId: b.topicoId || null,
        minutos: b.minutosFeitos, concluido: false, revisar: false, revConfigured: false, auto: true, blocoId: b.id };
      if (b.discId) rec.discId = b.discId;
      h.push(rec);
      localStorage.setItem(HIST_KEY, JSON.stringify(h));
    }
    const q = l.campo ? l.campo.ler() : null;
    if (q && S && S.gravarDaSessao && (q.itens.length || nSims(b.id))) S.gravarDaSessao(b.id, q.itens, { data: b.data, materia: nome, discId: b.discId || null, conteudoId: b.conteudoId || null, conteudoNome: b.conteudo || '', topicoId: b.topicoId || null });
  }

  window.TrackerMedEtapas = { abrir, chips, apagarEtapa, apagarSessao, encerrar, reabrir, sugerir, estilo, dia };
})();
