// La politique de la DSI dans l'adresse de la probe (paramètre `policy`) : la probe n'a pas de serveur à interroger quand la console est un document Grist.
// Texte JSON puis base64 « url-safe ». Le décodage passe par mergePolicy : une valeur absente ou abîmée retombe sur la politique par défaut.
import { mergePolicy } from './rules.js';
import { fingerprint } from './tracking.js';

const toBase64Url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

export function encodePolicy(policy) {
  const p = mergePolicy(policy);
  const compact = { trustedWidgetHosts: p.trustedWidgetHosts, internalEmailDomains: p.internalEmailDomains, dsiAccountEmail: p.dsiAccountEmail, maxInactiveDays: p.maxInactiveDays, rules: p.rules };
  return toBase64Url(new TextEncoder().encode(JSON.stringify(compact)));
}

export function decodePolicy(text) {
  if (!text) return null;
  try { return mergePolicy(JSON.parse(new TextDecoder().decode(fromBase64Url(text)))); } catch { return null; }
}

// L'empreinte de la politique telle que la probe la reçoit dans son adresse : la console sait ainsi quelles probes ont une politique dépassée.
export const policyHash = policy => fingerprint(encodePolicy(policy));
