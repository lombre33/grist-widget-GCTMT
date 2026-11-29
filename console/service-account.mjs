#!/usr/bin/env node
// Crée le compte d'inventaire comme « compte de service » natif de Grist : pas de boîte aux lettres à créer, une clé qui expire, rattaché à l'agent de la DSI qui le crée.
// Grist n'a pas encore d'écran pour cela (version 1.7) : la route existe quand l'hébergeur a activé GRIST_ENABLE_SERVICE_ACCOUNTS (c'est le cas sur le Grist de la DINUM, constaté le 29/11/2026).
//
//   GRIST_URL=https://grist.numerique.gouv.fr GRIST_USER_KEY=<votre propre clé API> node console/service-account.mjs [--label inventaire-dsi] [--days 365]
//
// Affiche l'adresse du compte (à inviter en lecteur dans chaque document, et à saisir dans la console) et sa clé (à mettre en secret du collecteur, JAMAIS dans un document).
// La clé n'est montrée qu'une fois ; pour en tirer une nouvelle : --renew <id>.

export function expiryDate(days, now = new Date()) {
  const d = new Date(now.getTime() + Math.max(1, Math.min(Number(days) || 365, 3650)) * 864e5);
  return d.toISOString().slice(0, 10);
}

export async function createServiceAccount({ gristUrl, userKey, label = 'inventaire-dsi', description = 'Ground Control : compte d’inventaire (lecteur, aveugle aux données)', days = 365, renew = null, fetchFn = fetch }) {
  if (!gristUrl) throw new Error('adresse de l’instance absente (GRIST_URL)');
  if (!userKey) throw new Error('votre clé API absente (GRIST_USER_KEY)');
  const root = gristUrl.replace(/\/+$/, '').replace(/\/api$/, '');
  const path = renew ? `/api/service-accounts/${encodeURIComponent(renew)}/apikey` : '/api/service-accounts';
  const body = renew ? undefined : JSON.stringify({ label, description, expiresAt: expiryDate(days) });
  const res = await fetchFn(root + path, { method: 'POST', headers: { Authorization: `Bearer ${userKey}`, 'Content-Type': 'application/json' }, body });
  const text = await res.text();
  if (res.status === 404) throw new Error('cette instance n’a pas les comptes de service (GRIST_ENABLE_SERVICE_ACCOUNTS) : créez un compte classique');
  if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 200)}`);
  const sa = JSON.parse(text);
  return { id: sa.id, login: sa.login, key: sa.key, expiresAt: sa.expiresAt };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
  createServiceAccount({ gristUrl: process.env.GRIST_URL, userKey: process.env.GRIST_USER_KEY, label: arg('label') || undefined, days: arg('days') || undefined, renew: arg('renew') })
    .then(sa => {
      console.log(`Compte de service n° ${sa.id}, valable jusqu’au ${sa.expiresAt.slice(0, 10)}`);
      console.log(`  Adresse à inviter en lecteur : ${sa.login}`);
      console.log(`  Clé (à mettre en secret GRIST_SERVICE_KEY, ne sera plus affichée) : ${sa.key}`);
    })
    .catch(e => { console.error(`Échec : ${e.message}`); process.exit(1); });
}
