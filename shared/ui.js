// Briques d'interface communes à la console et à la probe (0.10, refonte de la lisibilité).
// Règle : un écran montre l'état et l'action ; l'explication se replie derrière un bouton « ? » à côté du titre qu'elle explique.
import { h } from '../kit/js/dom.js';
import { icon } from './icons.js';

let hintSeq = 0;

// Un titre de section : [titre, compteur, bouton d'aide, actions à droite], puis le texte d'aide, caché tant qu'on ne le demande pas.
// Renvoie un tableau de nœuds (le titre et, s'il y a une aide, son paragraphe) à poser tels quels.
export function sectionHead({ tag = 'h2', cls = 'sec-head', title, count, tone, hint, hintLabel = 'Aide', actions, iconName } = {}) {
  const id = hint ? `hint-${++hintSeq}` : null;
  const help = hint ? h('p', { class: 'hint-text', id, hidden: true }, hint) : null;
  const toggle = hint ? h('button', {
    class: 'hint-btn', type: 'button', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': `${hintLabel} : ${typeof title === 'string' ? title : ''}`.trim(), title: hintLabel,
    on: { click: e => { const open = help.hidden; help.hidden = !open; e.currentTarget.setAttribute('aria-expanded', String(open)); } },
  }, icon('help', { size: 14 })) : null;
  return [
    h('div', { class: cls },
      h(tag, { class: 'sec-title' }, iconName ? icon(iconName, { size: 16 }) : null, title),
      count != null ? h('span', { class: `count-pill${tone ? ` is-${tone}` : ''}` }, String(count)) : null,
      toggle,
      actions ? h('div', { class: 'sec-actions' }, actions) : null),
    help,
  ];
}

// Un bouton « copier » qui dit qu'il a copié, sans redessiner tout l'écran.
export function copyButton(text, { label, done, cls = 'btn btn-sm', iconSize = 14 } = {}) {
  const lbl = h('span', {}, label);
  const btn = h('button', {
    class: cls, type: 'button', disabled: !text,
    on: { click: async () => {
      try { await navigator.clipboard.writeText(text); } catch { return; }
      btn.replaceChildren(icon('check', { size: iconSize }), h('span', {}, done));
      setTimeout(() => btn.replaceChildren(icon('copy', { size: iconSize }), lbl), 1800);
    } },
  }, icon('copy', { size: iconSize }), lbl);
  return btn;
}
