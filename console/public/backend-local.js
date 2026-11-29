// Le fond de la version locale (local/gctmt-local.mjs) : le même /api que le serveur Node, plus la connexion (instance, clé, collecte automatique).
// Le jeton du lancement arrive dans l'adresse (#t=…) : on le garde pour l'onglet et on l'efface de la barre d'adresse.
const TOKEN_KEY = 'gc_local_token';

function takeToken() {
  const m = /[#&]t=([0-9a-f]{16,})/.exec(location.hash);
  if (m) {
    try { sessionStorage.setItem(TOKEN_KEY, m[1]); } catch { /* stockage refusé : jeton en mémoire seulement */ }
    history.replaceState(null, '', location.pathname + location.search);
    return m[1];
  }
  try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

export function createLocalBackend({ fetchFn = (...a) => fetch(...a) } = {}) {
  const token = takeToken();
  async function api(path, options = {}) {
    const res = await fetchFn(path, { ...options, headers: { 'Content-Type': 'application/json', 'X-GC-Token': token, ...(options.headers || {}) } });
    if (res.status === 401) throw Object.assign(new Error('token'), { token: true });
    if (!res.ok) throw new Error(`${res.status}`);
    return res.json();
  }
  const withMode = d => ({ ...d, mode: 'local' });
  const load = () => api('/api/state').then(withMode);
  return {
    mode: 'local',
    load,
    async collect(onChange) {
      await api('/api/collect', { method: 'POST' });
      for (;;) {
        await new Promise(r => setTimeout(r, 700));
        const d = await load();
        onChange(d);
        if (!d.collecting) return d;
      }
    },
    savePolicy: policy => api('/api/policy', { method: 'PUT', body: JSON.stringify(policy) }).then(withMode),
    setIgnored: (key, ignored) => api('/api/alerts/ignore', { method: 'POST', body: JSON.stringify({ key, ignored }) }).then(withMode),
    saveConnection: c => api('/api/connection', { method: 'PUT', body: JSON.stringify(c) }).then(withMode),
    forgetKey: () => api('/api/connection/key', { method: 'DELETE' }).then(withMode),
    testConnection: c => api('/api/connection/test', { method: 'POST', body: JSON.stringify(c) }),
  };
}
