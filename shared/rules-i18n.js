// Les textes des règles et des alertes, en français et en anglais, au format du kit (I18n.add). Partagés par la console et la probe.
export const RULE_STRINGS = {
  'sev.critical': { fr: 'Critique', en: 'Critical' },
  'sev.warn': { fr: 'À surveiller', en: 'Warning' },
  'sev.info': { fr: 'Information', en: 'Info' },

  'role.owners': { fr: 'Propriétaire', en: 'Owner' },
  'role.editors': { fr: 'Éditeur', en: 'Editor' },
  'role.rule': { fr: 'désigné par une règle d’accès', en: 'designated by an access rule' },
  'role.viewers': { fr: 'Lecteur', en: 'Viewer' },
  'role.guests': { fr: 'Invité', en: 'Guest' },

  'access.full': { fr: 'Accès complet', en: 'Full access' },
  'access.read table': { fr: 'Lecture de la table', en: 'Read table' },
  'access.none': { fr: 'Aucun accès', en: 'No access' },

  'rule.widget-full-untrusted.name': { fr: 'Widget hors liste avec accès complet', en: 'Untrusted widget with full access' },
  'rule.widget-full-untrusted.desc': { fr: 'Un widget dont l’hôte n’est pas dans la liste de confiance peut lire et modifier tout le document.', en: 'A widget whose host is not trusted can read and change the whole document.' },
  'rule.widget-full-untrusted.alert': { fr: '« {widget} » (page {page}) a l’accès complet et vient d’un hôte hors liste : {url}', en: '"{widget}" (page {page}) has full access and comes from an untrusted host: {url}' },

  'rule.widget-untrusted.name': { fr: 'Widget hors liste de confiance', en: 'Untrusted widget' },
  'rule.widget-untrusted.desc': { fr: 'Un widget personnalisé dont l’hôte n’est pas dans la liste de confiance.', en: 'A custom widget whose host is not in the trusted list.' },
  'rule.widget-untrusted.alert': { fr: '« {widget} » (page {page}) vient d’un hôte hors liste : {url}', en: '"{widget}" (page {page}) comes from an untrusted host: {url}' },

  'rule.widget-insecure-url.name': { fr: 'Widget en HTTP', en: 'Widget over HTTP' },
  'rule.widget-insecure-url.desc': { fr: 'L’adresse du widget n’est pas chiffrée : n’importe qui sur le réseau peut remplacer son code.', en: 'The widget address is not encrypted: anyone on the network can replace its code.' },
  'rule.widget-insecure-url.alert': { fr: '« {widget} » est chargé en HTTP : {url}', en: '"{widget}" is loaded over HTTP: {url}' },

  'rule.widget-unpinned.name': { fr: 'Version de widget non figée', en: 'Unpinned widget version' },
  'rule.widget-unpinned.desc': { fr: 'L’adresse sert toujours la dernière version : le code peut changer sans relecture.', en: 'The address always serves the latest version: the code can change without review.' },
  'rule.widget-unpinned.alert': { fr: '« {widget} » suit la dernière version : {url}', en: '"{widget}" follows the latest version: {url}' },

  'rule.public-link.name': { fr: 'Lien public ouvert', en: 'Public link enabled' },
  'rule.public-link.desc': { fr: 'Le document est partagé avec tout le monde. Critique si le public peut modifier.', en: 'The document is shared with everyone. Critical if the public can edit.' },
  'rule.public-link.alert': { fr: 'Le document est ouvert au public ({role}).', en: 'The document is open to the public ({role}).' },

  'rule.external-guest.name': { fr: 'Invité externe', en: 'External guest' },
  'rule.external-guest.desc': { fr: 'Une personne dont l’adresse n’est pas dans les domaines internes a accès au document.', en: 'A person whose address is outside the internal domains can access the document.' },
  'rule.external-guest.alert': { fr: '{email} a accès au document ({role}).', en: '{email} can access the document ({role}).' },

  'rule.single-owner.name': { fr: 'Un seul propriétaire', en: 'Single owner' },
  'rule.single-owner.desc': { fr: 'Si cette personne part, plus personne ne peut gérer le document.', en: 'If this person leaves, nobody can manage the document.' },
  'rule.single-owner.alert': { fr: '{email} est le seul propriétaire.', en: '{email} is the only owner.' },

  'rule.published-form.name': { fr: 'Formulaire ou page publié', en: 'Published form or page' },
  'rule.published-form.desc': { fr: 'Un lien public permet de remplir un formulaire ou de voir une page sans compte.', en: 'A public link lets anyone fill a form or see a page without an account.' },
  'rule.published-form.alert': { fr: '{count} {count|partage publié|partages publiés} par lien.', en: '{count} {count|link share|link shares} published.' },

  'rule.probe-removed.name': { fr: 'Probe retirée', en: 'Probe removed' },
  'rule.probe-removed.desc': { fr: 'Le document avait une probe (elle a déposé une fiche) et son widget n’y est plus : le document n’est plus suivi que par la collecte du compte de service.', en: 'The document had a probe (it sent a record) and its widget is gone: the document is now only followed by the service account collection.' },
  'rule.probe-removed.alert': { fr: 'La probe a été retirée du document (dernière fiche reçue le {date}).', en: 'The probe was removed from the document (last record received on {date}).' },
  'rule.probe-removed.fix': { fr: 'Demandez au propriétaire pourquoi, et de remettre la probe si le document doit rester suivi. Le compte d’inventaire garde son accès et ses règles : retirez-les si le document sort du périmètre.', en: 'Ask the owner why, and to put the probe back if the document must stay followed. The inventory account keeps its access and rules: remove them if the document leaves the scope.' },
  'rule.inactive.name': { fr: 'Document inactif', en: 'Inactive document' },
  'rule.inactive.desc': { fr: 'Aucune modification depuis plus longtemps que le délai fixé.', en: 'No change for longer than the set delay.' },
  'rule.inactive.alert': { fr: 'Aucune modification depuis {days} jours.', en: 'No change for {days} days.' },

  'rule.partial-collect.name': { fr: 'Collecte partielle', en: 'Partial collection' },
  'rule.partial-collect.desc': { fr: 'Une partie de la fiche n’a pas pu être lue (droits du compte ou de la personne qui regarde).', en: 'Part of the record could not be read (account or viewer rights).' },
  'part.access': { fr: 'liste des personnes (à lire par la probe)', en: 'people list (to be read by the probe)' },
  'part.acl': { fr: 'règles d’accès', en: 'access rules' },
  'part.pages': { fr: 'pages', en: 'pages' },
  'part.shares': { fr: 'partages par lien', en: 'link shares' },
  'part.tables': { fr: 'tables', en: 'tables' },
  'part.widgets': { fr: 'widgets', en: 'widgets' },
  'rule.widget-full-untrusted.fix': { fr: 'Retirez ce widget, ou réduisez son accès à « lecture de la table ». S’il est sûr, ajoutez son hôte aux hôtes de confiance (Règles de sécurité).', en: 'Remove this widget, or reduce its access to “read table”. If it is safe, add its host to the trusted hosts (Security rules).' },
  'rule.widget-untrusted.fix': { fr: 'Vérifiez d’où vient ce widget. S’il est sûr, ajoutez son hôte aux hôtes de confiance (Règles de sécurité) ; sinon retirez-le.', en: 'Check where this widget comes from. If it is safe, add its host to the trusted hosts (Security rules); otherwise remove it.' },
  'rule.widget-insecure-url.fix': { fr: 'Remplacez l’adresse du widget par une adresse en https.', en: 'Replace the widget address with an https address.' },
  'rule.widget-unpinned.fix': { fr: 'Utilisez une adresse qui fige la version (étiquette ou commit) au lieu de « main » ou « latest ».', en: 'Use an address that pins the version (tag or commit) instead of “main” or “latest”.' },
  'rule.public-link.fix': { fr: 'Dans Grist, Partager : retirez « Tout le monde » ou ramenez-le à lecteur, sauf si le document est fait pour être public.', en: 'In Grist, Share: remove “Anyone” or lower it to viewer, unless the document is meant to be public.' },
  'rule.external-guest.fix': { fr: 'Vérifiez que cette personne doit encore avoir accès (Partager) ; sinon retirez-la.', en: 'Check this person still needs access (Share); otherwise remove them.' },
  'rule.single-owner.fix': { fr: 'Ajoutez un second propriétaire (Partager), pour que le document ne soit pas orphelin.', en: 'Add a second owner (Share) so the document is not orphaned.' },
  'rule.published-form.fix': { fr: 'Vérifiez que ce formulaire ou cette page doit rester public ; sinon dépubliez-le dans Grist.', en: 'Check this form or page should stay public; otherwise unpublish it in Grist.' },
  'rule.inactive.fix': { fr: 'Demandez au propriétaire si le document sert encore ; sinon archivez-le ou supprimez-le.', en: 'Ask the owner whether the document is still used; otherwise archive or delete it.' },
  'rule.partial-collect.alert': { fr: 'Non lu : {parts}.', en: 'Not read: {parts}.' },
};

// Le texte d'une alerte, avec ses paramètres traduits (rôle, accès).
const PARTS = ['access', 'acl', 'pages', 'shares', 'tables', 'widgets'];
export function alertText(t, alert) {
  const p = { ...alert.params };
  if (p.role) p.role = t(`role.${p.role}`);
  if (p.access) p.access = t(`access.${p.access}`);
  if (!p.page) p.page = '?';
  if (p.date) p.date = String(p.date).slice(0, 10);
  if (alert.rule === 'partial-collect') p.parts = String(p.parts || '').split(', ').filter(Boolean).map(k => (PARTS.includes(k) ? t(`part.${k}`) : k)).join(', ');
  return t(`rule.${alert.rule}.alert`, p);
}
