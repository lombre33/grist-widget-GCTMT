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
  'rule.probe-disabled.name': { fr: 'Probe désactivée', en: 'Probe disabled' },
  'rule.probe-disabled.desc': { fr: 'Le widget de la probe est toujours là mais n’a plus l’accès complet au document : il ne peut plus rien lire ni déposer.', en: 'The probe widget is still there but no longer has full document access: it can neither read nor send anything.' },
  'rule.probe-disabled.alert': { fr: 'Le widget de la probe est passé en « {access} » : elle ne fonctionne plus.', en: 'The probe widget was switched to “{access}”: it no longer works.' },
  'rule.probe-disabled.fix': { fr: 'Demandez au propriétaire de remettre « Accès complet au document » dans les options du widget de la probe.', en: 'Ask the owner to set “Full document access” again in the probe widget options.' },
  'rule.probe-silent.name': { fr: 'Probe silencieuse', en: 'Silent probe' },
  'rule.probe-silent.desc': { fr: 'La probe ne dépose une fiche que quand sa page est ouverte. Rien reçu depuis le délai fixé alors que le document a changé (ou sans collecte pour le dire) : sa page n’est plus consultée, ou elle ne fonctionne plus.', en: 'The probe only sends a record when its page is open. Nothing received for longer than the set delay although the document changed (or no collection to tell): its page is no longer visited, or it no longer works.' },
  'rule.probe-silent.alert.changed': { fr: 'Le document a changé depuis la dernière fiche de la probe ({date}, il y a {days} jours) : sa page n’est plus ouverte, ou elle ne fonctionne plus.', en: 'The document changed since the probe’s last record ({date}, {days} days ago): its page is no longer opened, or it no longer works.' },
  'rule.probe-silent.alert.unknown': { fr: 'Aucune fiche de la probe depuis {days} jours ({date}). Sans collecte récente, impossible de dire si le document a changé.', en: 'No probe record for {days} days ({date}). Without a recent collection, we cannot tell whether the document changed.' },
  'rule.probe-silent.alert.never': { fr: 'Le widget de la probe est dans le document, mais aucune fiche n’est arrivée : installation inachevée ou lien du formulaire faux.', en: 'The probe widget is in the document, but no record ever arrived: unfinished setup or wrong form link.' },
  'rule.probe-silent.fix': { fr: 'Ouvrez la page de la probe dans le document : si elle affiche une erreur, donnez au propriétaire l’adresse de la probe (bouton ci-contre). Sinon, déplacez-la sur une page plus souvent ouverte.', en: 'Open the probe page in the document: if it shows an error, give the owner the probe address (button alongside). Otherwise, move it to a more often opened page.' },
  'rule.probe-outdated.name': { fr: 'Probe à mettre à jour', en: 'Probe to update' },
  'rule.probe-outdated.desc': { fr: 'La probe tourne d’une version plus ancienne, ou avec une politique de sécurité qui n’est plus celle de la console : ses alertes affichées dans le document peuvent différer.', en: 'The probe runs an older version, or with a security policy that is no longer the console’s: the alerts it shows in the document may differ.' },
  'rule.probe-outdated.alert.version': { fr: 'La probe est en version {version} : la version servie est plus récente.', en: 'The probe is version {version}: a newer version is served.' },
  'rule.probe-outdated.alert.policy': { fr: 'La probe utilise une ancienne politique de sécurité (son adresse date d’avant la dernière modification des règles).', en: 'The probe uses an old security policy (its address predates the last rules change).' },
  'rule.probe-outdated.fix': { fr: 'Copiez l’adresse de la probe (bouton ci-contre) et envoyez-la au propriétaire : il la colle à la place de l’ancienne dans les options du widget.', en: 'Copy the probe address (button alongside) and send it to the owner: they paste it in place of the old one in the widget options.' },
  'rule.doc-gone.name': { fr: 'Document disparu', en: 'Document gone' },
  'rule.doc-gone.desc': { fr: 'La dernière collecte ne voit plus le document : il est à la corbeille ou supprimé. Sa fiche reste celle de la dernière fois où il a été vu.', en: 'The last collection no longer sees the document: it is in the trash or deleted. Its record is the last one seen.' },
  'rule.doc-gone.alert.trash': { fr: 'Le document est à la corbeille (vu pour la dernière fois le {date}).', en: 'The document is in the trash (last seen on {date}).' },
  'rule.doc-gone.alert.deleted': { fr: 'Le document a été supprimé (vu pour la dernière fois le {date}).', en: 'The document was deleted (last seen on {date}).' },
  'rule.doc-gone.alert.missing': { fr: 'Le document n’apparaît plus dans la collecte (vu pour la dernière fois le {date}) ; Grist n’a pas dit pourquoi.', en: 'The document no longer appears in the collection (last seen on {date}); Grist did not say why.' },
  'rule.doc-gone.fix': { fr: 'Rien à faire si c’est voulu : ignorez l’alerte. Un document à la corbeille revient dans le suivi s’il est restauré.', en: 'Nothing to do if intended: ignore the alert. A document in the trash comes back if restored.' },
  'rule.account-lost.name': { fr: 'Accès du compte retiré', en: 'Account access removed' },
  'rule.account-lost.desc': { fr: 'Le document existe toujours, mais le compte d’inventaire n’y a plus accès : la console ne voit plus ses widgets, ses règles ni son activité.', en: 'The document still exists, but the inventory account no longer has access: the console no longer sees its widgets, rules or activity.' },
  'rule.account-lost.alert.refused': { fr: 'Grist refuse l’accès au compte d’inventaire (vu pour la dernière fois le {date}).', en: 'Grist denies access to the inventory account (last seen on {date}).' },
  'rule.account-lost.alert.probe': { fr: 'Le compte d’inventaire ne voit plus le document (vu le {date}) alors que la probe a déposé une fiche le {probeDate}.', en: 'The inventory account no longer sees the document (seen on {date}) although the probe sent a record on {probeDate}.' },
  'rule.account-lost.fix': { fr: 'Demandez au propriétaire de réinviter le compte d’inventaire en lecteur (Partager), ou de dire si le document sort du périmètre.', en: 'Ask the owner to invite the inventory account again as viewer (Share), or to say whether the document leaves the scope.' },
  'rule.account-role.name': { fr: 'Compte d’inventaire trop puissant', en: 'Inventory account too powerful' },
  'rule.account-role.desc': { fr: 'Le compte d’inventaire doit être lecteur. Éditeur, il peut modifier le document ; propriétaire, il lit les données malgré les règles (téléchargement, constaté).', en: 'The inventory account must be a viewer. As editor it can change the document; as owner it reads the data despite the rules (download, observed).' },
  'rule.account-role.alert': { fr: 'Le compte d’inventaire est {role} de ce document.', en: 'The inventory account is {role} of this document.' },
  'rule.account-role.fix': { fr: 'Demandez au propriétaire de ramener le compte d’inventaire à « Lecteur » (Partager), y compris dans l’espace ou l’organisation s’il en hérite.', en: 'Ask the owner to set the inventory account back to “Viewer” (Share), including in the workspace or team if inherited.' },
  'rule.account-rules.name': { fr: 'Règles du compte absentes ou modifiées', en: 'Account rules missing or changed' },
  'rule.account-rules.desc': { fr: 'Les règles qui empêchent le compte d’inventaire de lire les données ne sont pas en place (jamais posées, retirées ou modifiées) : le compte pourrait lire des données.', en: 'The rules that keep the inventory account from reading data are not in place (never set, removed or changed): the account could read data.' },
  'rule.account-rules.alert.none': { fr: 'Le compte d’inventaire ne voit aucune règle d’accès : soit la probe ne les a jamais posées (le compte lit alors les données), soit la règle qui lui permet de les voir a été retirée.', en: 'The inventory account sees no access rule: either the probe never set them (the account then reads the data), or the rule that lets it see them was removed.' },
  'rule.account-rules.alert.hide-missing': { fr: 'La règle qui masque les données au compte d’inventaire manque ou a été modifiée : le compte peut lire des données.', en: 'The rule that hides data from the inventory account is missing or was changed: the account can read data.' },
  'rule.account-rules.alert.see-missing': { fr: 'La règle qui permet au compte de lire les règles d’accès a été modifiée.', en: 'The rule that lets the account read access rules was changed.' },
  'rule.account-rules.fix': { fr: 'Demandez au propriétaire d’ouvrir la probe, onglet Installation, et de cliquer « Activer l’inventaire » : les règles manquantes sont reposées.', en: 'Ask the owner to open the probe, Setup tab, and click “Enable inventory”: the missing rules are set again.' },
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
  if (p.probeDate) p.probeDate = String(p.probeDate).slice(0, 10);
  if (alert.rule === 'partial-collect') p.parts = String(p.parts || '').split(', ').filter(Boolean).map(k => (PARTS.includes(k) ? t(`part.${k}`) : k)).join(', ');
  return t(`rule.${alert.rule}.alert${p.variant ? `.${p.variant}` : ''}`, p);
}
