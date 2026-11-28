// Le fond de la console quand elle tourne avec son serveur Node (npm start) : tout passe par /api.
async function api(path, options = {}) {
  const res = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

export function createHttpBackend() {
  const load = () => api('/api/state').then(d => ({ ...d, mode: 'http' }));
  return {
    mode: 'http',
    load,
    // Lance la collecte du serveur et suit son avancement.
    async collect(onChange) {
      await api('/api/collect', { method: 'POST' });
      for (;;) {
        await new Promise(r => setTimeout(r, 700));
        const d = await load();
        onChange(d);
        if (!d.collecting) return d;
      }
    },
    savePolicy: policy => api('/api/policy', { method: 'PUT', body: JSON.stringify(policy) }).then(d => ({ ...d, mode: 'http' })),
    setIgnored: (key, ignored) => api('/api/alerts/ignore', { method: 'POST', body: JSON.stringify({ key, ignored }) }).then(d => ({ ...d, mode: 'http' })),
  };
}
