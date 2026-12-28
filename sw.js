/* TrackerMed · service worker
 * Deixa o site funcionar offline (premissa do app): as páginas são pré-cacheadas
 * na instalação; navegação tenta a rede primeiro (pra pegar atualização) e cai
 * pro cache sem conexão; fontes do Google ficam em cache de runtime após o
 * primeiro uso. Ao publicar mudanças, subir a versão abaixo troca o cache.
 */
const VERSION = 'trackermed-v31';
const CORE = [
  './',
  'index.html',
  'app.html',
  'dashboard.html',
  'plannerstudy.html',
  'disciplinas.html',
  'revisoes.html',
  'historico.html',
  'graficos.html',
  'planos.html',
  'simulados.html',
  'app.css',
  'theme.js',
  // As páginas do painel pedem estes dois com ?v=N (quebra de cache). Mantê-los
  // aqui garante o offline logo após uma atualização — ao subir o N nas páginas,
  // subir aqui também.
  'app.css?v=13',
  'theme.js?v=23',
  // Motor de simulados/provas/diagnóstico e o painel "Simulados e provas"
  // (simulados.html, plannerstudy.html, historico.html, revisoes.html e dashboard.html). Pedido
  // com ?v=N pelas páginas — ao mexer nele, subir o N em todas e aqui.
  'simulados.js',
  'simulados.js?v=7',
  // Folgas e férias: adiamento do planejamento e a tela "fechado para descanso"
  // (todas as páginas, app.html incluso). Mesma regra do ?v=N.
  'folgas.js',
  'folgas.js?v=2',
  // Tela "Dividir em etapas" (historico.html e plannerstudy.html). Mesma regra.
  'etapas.js',
  'etapas.js?v=3',
  // "Quando começar cada assunto" (disciplinas.html e plannerstudy.html). Mesma regra.
  'inicios.js',
  'inicios.js?v=1',
  // Motor das sessões de revisão (registrar/editar sem cronômetro), usado por
  // revisoes.html e historico.html. Mesma regra do ?v=N.
  'revisoes.js',
  'revisoes.js?v=5',
  'pwa.js',
  // Sincronização e cópias de segurança: pedidos com ?v=N por todas as páginas
  // (app.html incluso). Mesma regra do ?v=N.
  'sync.js',
  'sync.js?v=4',
  'copias.js',
  'copias.js?v=3',
  'favicon.png',
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png'
];

// O pré-cache busca cada arquivo direto do servidor ({ cache: 'reload' }), sem
// passar pelo cache HTTP do navegador: senão uma página aberta minutos antes da
// publicação entraria aqui na versão antiga, pedindo arquivos (?v=N anterior)
// que já saíram da lista — e o site ficaria quebrado sem conexão.
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(VERSION)
      .then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Fontes do Google e o SDK do Firebase (www.gstatic.com/firebasejs) entram em
// cache na primeira visita online — assim o app instalado abre offline inteiro.
const isCachedCdn = url =>
  url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com' ||
  (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/'));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // CDNs fixos (fontes, SDK): cache-first; guarda na primeira visita online.
  if (isCachedCdn(url)) {
    e.respondWith(
      caches.open(VERSION).then(c =>
        c.match(req).then(hit =>
          hit || fetch(req).then(res => { c.put(req, res.clone()); return res; })
        )
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Navegação: rede primeiro (atualizações), cache como fallback offline.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(req, copy));
          return res;
        })
        .catch(() =>
          caches.match(req).then(hit => hit || caches.match('app.html'))
        )
    );
    return;
  }

  // Demais assets do site: cache-first com atualização em segundo plano.
  e.respondWith(
    caches.open(VERSION).then(c =>
      c.match(req).then(hit => {
        const refetch = fetch(req)
          .then(res => { c.put(req, res.clone()); return res; })
          .catch(() => hit);
        return hit || refetch;
      })
    )
  );
});
