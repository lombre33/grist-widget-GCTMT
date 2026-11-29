# Guide de mise en œuvre

Ce guide va de la DSI (une fois pour toute l'instance) jusqu'au propriétaire d'un document (une fois par document).

**Par défaut, tout tourne dans Grist** : la console est un widget dans un document de la DSI, la probe un widget dans chaque document suivi, et les fiches passent par un formulaire publié. Aucun serveur, aucun programme, aucune clé à garder. Ce qui tourne hors de Grist (collecteur, écoute en direct, serveur Node) est rangé en **option**, à la section 3, pour débloquer une information de plus.

Ce que le chemin par défaut fait remonter tout seul :

| Quand | Quoi | Par qui |
|---|---|---|
| Chaque fois qu'un agent ouvre la page de la probe | La fiche complète du document : tables, pages, widgets et leurs adresses, règles d'accès, partages, formulaires, accès public (lecture ou écriture), adresses de la table d'appairage, dernière action | la probe, déposée par le formulaire (si la fiche a changé, ou une fois par jour) |
| Toutes les 5 minutes, tant que la console est ouverte | Pour chaque document connu (y compris ceux connus seulement par leur probe) : public ou non, à quel niveau, supprimé ou non | la console, sans clé (comme un visiteur anonyme) |
| Quand un propriétaire le colle dans la probe | La liste des personnes et leurs rôles | la probe (copier-coller, limite de Grist) |

Ce qu'il ne voit pas sans option : un document où aucune probe n'est posée, et un document qui change sans que personne n'ouvre la page de sa probe.

**La date du dernier envoi de la probe.** Sans le compte d'inventaire, presque tout ce que la console montre d'un document vient de la dernière fiche de sa probe. Cette date est donc affichée partout : colonne « Dernier envoi de la probe » des vues Documents et Probes, case en tête de la fiche du document, et une phrase « Ces informations viennent du dernier envoi de la probe, le … ». Au-delà du délai fixé dans « Règles de sécurité » (14 jours par défaut), la date passe en orange, la vue Documents compte ces documents (filtre « Envoi trop vieux ») et l'alerte « Dernier envoi de la probe trop vieux » s'affiche (gravité « à surveiller » par défaut, réglable).

## 1. Côté DSI, une seule fois

### Publier les fichiers

Le dépôt contient tout ce qu'il faut, sans construction. Publiez-le sur GitHub Pages (Settings, Pages, branche `main`, dossier racine) ou sur un hébergement statique. Un dépôt privé n'a Pages que sur certaines offres, et Grist ne peut pas charger une page privée : le dépôt doit être public, ou copié sur un hébergement accessible. Avec Pages, les adresses sont :

- console : `https://<compte>.github.io/<dépôt>/console/public/widget.html`
- probe : `https://<compte>.github.io/<dépôt>/probe/index.html`

Les widgets chargent `grist-plugin-api.js` depuis `https://docs.getgrist.com`. Si votre instance interdit ce domaine, hébergez une copie et changez la balise `<script>` des deux pages.

### Le document Grist de la DSI

1. Créez un document vide dans votre Grist dédié, privé à la DSI.
2. Ajoutez un **widget personnalisé** avec l'adresse de la console, accès **complet**. La console propose « Créer les tables » : elle crée `Fiches` (collecte du compte de service), `Depots` (fiches des probes), `Politique`, `Alertes` et `Reglages`. Un document préparé par une version d'avant 0.8 se voit proposer de nouveau « Créer les tables » : seule `Depots` est ajoutée.
3. **Le compte d'inventaire n'est pas nécessaire au chemin par défaut**, et la console ne le demande pas : pas de champ de clé, pas de bouton « Lancer la collecte ». Il ne sert qu'aux options A à C (section 3) et s'allume dans le bloc replié « Compte d'inventaire et options hors Grist » en bas de « Réglages ».
4. **Le dépôt des fiches.** Après « Créer les tables », le widget crée lui-même la page du formulaire sur la table `Depots`, la publie (bouton « Créer et publier le formulaire » pour le refaire). **Dernier geste, à la main** : Grist ne donne la clé du lien qu'à sa propre page. Sur la page « Dépôt des fiches », cliquez sur **Partager**, copiez le lien du formulaire (`…/forms/<clé>/<n>`) et collez-le dans « Lien du formulaire » de la vue « Probes ». La console en déduit l'adresse du dépôt et la clé de partage. Si Grist refuse la création, ajoutez à la main un widget **Formulaire** sur `Depots` (champs `DocId`, `RecuLe`, `Fiche`), publiez-le et collez son lien.

   **Pourquoi une table à part.** Qui a le lien d'un formulaire publié peut ajouter des lignes dans toutes les colonnes de sa table, sans compte. Sur `Fiches`, il pouvait écrire une fausse fiche « collectée par le compte de service ». Le formulaire est donc sur `Depots`, que la console lit toujours comme des fiches de probe (vérifié dans un vrai Grist : avec ce lien, l'écriture dans `Fiches` est refusée en 403). Si un **ancien formulaire** est encore publié sur `Fiches`, la console le signale : « Dépublier l'ancien formulaire », puis copiez la nouvelle adresse dans les probes (les probes d'avant 0.8 déposaient dans `Fiches`).
5. **Les règles.** Vue « Règles de sécurité » : hôtes de widgets de confiance (`.exemple.fr` couvre les sous-domaines), domaines internes, gravité de chaque règle, délai au-delà duquel le dernier envoi d'une probe est trop vieux.
6. **L'adresse de la probe** est affichée dans la vue « Probes » : elle contient l'adresse du dépôt, la clé de partage et vos règles. **Quand vous changez les règles, copiez de nouveau l'adresse** dans les probes (limite de la V0.5, voir le backlog).

La clé de partage du formulaire est le seul secret de la probe : elle ne permet que de déposer une fiche. Elle est visible de qui lit la configuration du widget dans un document : ne la réutilisez pas ailleurs, et republiez le formulaire si elle fuit. Quelqu'un qui la connaît peut déposer une fiche inventée dans `Depots` : la console écarte les champs inconnus, la traite comme une fiche de probe (déclarée, jamais comme une collecte du compte de service) et ne traite que des fiches, jamais de données.

**Premier envoi.** La probe ne dépose rien d'elle-même avant un premier clic sur « Envoyer maintenant » : elle dit d'abord vers quel Grist part la fiche. Ensuite, elle la renvoie quand le document change, et au plus une fois par jour sinon.

**Table d'appairage des règles d'accès.** Quand le document utilise des attributs utilisateur (une table qui relie les adresses à des équipes ou des rôles), la probe lit la colonne d'adresses de cette table, et elle seule, pour dire qui les règles désignent ; la console l'affiche dans l'onglet « Accès » et applique la règle « invité externe » à ces adresses. C'est la seule lecture de contenu de la probe : elle se désactive par une case à cocher dans l'onglet Installation, et la probe affiche la table et la colonne lues.

### Ce que la console vérifie seule, sans clé : l'accès public et les suppressions

La console, ouverte dans le document de la DSI, vérifie **toutes les 5 minutes, sans clé**, chaque document suivi comme le ferait un visiteur anonyme. Grist répond à ces appels depuis n'importe quel site (vérifié sur le Grist de la DINUM) : 200 avec le niveau (`viewers` ou `editors`) si le document est **public**, 403 s'il ne l'est pas, 404 s'il est **supprimé** (ou à la corbeille s'il était public). Un public en écriture donne une alerte critique. La probe fait la même vérification à chaque ouverture, et la collecte aussi.

## 2. Côté propriétaire du document

1. Ajoutez un **widget personnalisé** sur une page de table souvent active (la probe date la dernière action quand la page est ouverte). Collez l'adresse reçue de la DSI (celle de la vue « Probes » de la console), choisissez l'accès **complet**.
2. Cliquez sur **Envoyer maintenant** : la probe dit vers quel Grist part la fiche, puis la dépose. C'est tout : la probe ne pose aucune règle et ne demande d'inviter personne.

Les étapes 3 à 5 n'apparaissent que si la DSI a allumé le compte d'inventaire (options A à C de la section 3) ; l'adresse de la probe porte alors l'adresse du compte :

3. Onglet **Installation**, étape 1 : cliquez sur **Activer l'inventaire**. La probe crée deux règles avancées pour le compte d'inventaire : ses lignes sont masquées, et il peut voir les règles d'accès.
4. Étape 2 : copiez l'adresse du compte, ouvrez **Partager** et invitez-la en **Lecteur**. L'invitation n'est proposée qu'après l'étape 1 : tant que les règles n'existent pas, le compte verrait les données.
5. Revenez dans la probe et cliquez sur **« J'ai invité le compte »** : la probe ne peut pas lire la liste des personnes du document (Grist refuse cette route au jeton d'un widget), la déclaration est donc manuelle. La console, qui a la clé du compte de service, confirme l'invitation à sa prochaine collecte.

**Les personnes (étape « Lire les personnes ayant accès » de la probe).** Ni le compte d'inventaire (un lecteur ne se voit que lui-même ; un propriétaire lirait les données, ce qu'aucune règle n'empêche : `sql` et `download` les livrent) ni le jeton d'un widget n'ont droit à la liste. Deux voies, vérifiées en réel :

1. **Lecture avec la session du propriétaire** : la probe demande la liste avec le cookie de la personne qui a ouvert le document. Grist n'accepte cet appel que si la probe est servie depuis **le même nom d'hôte que Grist** (ou un sous-domaine du même domaine de base pour un Grist à sous-domaines par organisation) : sinon le navigateur le bloque (CORS). Hébergement conseillé : servir la probe et la console sur le même hôte que Grist, sous un chemin dédié (par exemple `https://grist.exemple.fr/gc/…`) via le proxy qui est devant Grist. La liste est alors à jour à chaque ouverture et alimente les alertes (accès public, invité externe, un seul propriétaire).
2. **Import à la main** (par exemple avec GitHub Pages) : l'étape propose « Ouvrir la liste des accès » (un onglet de Grist, où la personne est connectée), la personne copie le texte et le colle dans la probe. La probe garde les noms, adresses et rôles, et la date de l'import (affichée dans la console). À refaire quand les accès changent.

Un éditeur qui ouvre la probe voit une collecte partielle : la liste des personnes et les règles d'accès sont réservées aux propriétaires.

## 3. Options pour débloquer davantage

Sur le Grist de la DINUM, rien ne s'obtient de l'hébergeur : seules **B, C et E** sont possibles, et toutes tournent hors de Grist. A et D ne valent que pour une autre instance.

**Consigne (29/11/2026)** : rien hors de Grist. Les options B, C et E sont un dernier recours, pas un chemin prévu. À la DINUM, le compte d'inventaire ne peut donc servir à rien depuis le widget : sa clé y est bloquée (CORS).

| Option | Ce qu'elle ajoute | Où elle tourne | Ce qu'il faut |
|---|---|---|---|
| A. Collecte par formule (`REQUEST`) | les documents sans probe, relus à chaque ouverture de la console | dans Grist : une formule du document de la DSI appelle l'API depuis le serveur Grist | que l'hébergeur ait activé `REQUEST`. **Impossible à la DINUM** (coupée, constaté) ; pour une autre instance seulement |
| **B. Collecteur planifié** | la même chose, toutes les heures, sans que personne n'ouvre rien ; la probe retirée | hors Grist (GitHub Actions, cron) | une machine ou un dépôt privé ; la clé en secret |
| **C. Écoute en direct** | qui change la structure, les règles ou les partages, à la seconde | hors Grist (une machine allumée en permanence) | la clé ; quelques documents seulement |
| D. Pages servies sous le domaine de Grist | la liste des personnes lue seule par la probe ; la collecte avec clé depuis le navigateur | dans Grist | un hébergement accordé par l'hébergeur. **Impossible à la DINUM** ; pour une autre instance seulement |
| E. Console avec son serveur | une console hors de Grist | hors Grist | un serveur Node |

Pourquoi la clé ne peut pas servir depuis le widget : Grist refuse volontairement les appels portant une clé (en-tête `Authorization`) ou un cookie quand ils viennent d'un autre site que le sien (message « Blocage d'une requête multiorigine » dans la console du navigateur). Une console servie par GitHub Pages ne peut donc pas lancer la collecte avec la clé, sauf par A ou D (impossibles à la DINUM).

### Le compte d'inventaire (options B et C à la DINUM)

Invitez-le en **Lecteur**, jamais en propriétaire ni éditeur (un propriétaire contourne les règles). De préférence un **compte de service natif** de Grist : pas de boîte aux lettres, une clé qui expire, rattaché à l'agent de la DSI qui le crée. Sur le Grist de la DINUM, il se crée **depuis l'interface de Grist** (un menu le propose). Ailleurs, si l'instance a la route (`GRIST_ENABLE_SERVICE_ACCOUNTS`) sans l'écran : `GRIST_URL=https://<hôte> GRIST_USER_KEY=<votre clé API> npm run service-account`. Sur une instance sans comptes natifs : un compte classique (par exemple `inventaire@dsi.gouv.fr`) et sa clé API.

Il s'allume dans « Réglages », bloc replié « Compte d'inventaire et options hors Grist » : son adresse (`…@serviceaccounts.invalid` pour un compte natif), la case « Utiliser le compte d'inventaire », puis l'instance, la clé (le temps de la session), « Tester la connexion » et les commandes du collecteur et de l'écoute. Allumé, la probe reçoit l'adresse du compte dans la sienne et propose de poser les règles qui l'aveuglent et de l'inviter. Coupé, l'adresse reste enregistrée mais ne sort plus nulle part : recopiez alors l'adresse de la probe dans les documents. Sa clé ne va **jamais** dans un document, sauf l'exception de l'option A : en secret du collecteur (B, C), ou saisie dans la console le temps d'une session (D). Une version d'avant 0.8 la gardait dans `Reglages` : la console le signale et propose de l'effacer.

### A. Collecte par formule (dans Grist, impossible à la DINUM)

Grist a une fonction de formule, `REQUEST()`, qui fait un appel web **depuis le serveur Grist**, pas depuis le navigateur : le blocage décrit plus haut ne s'applique pas. Une formule du document de la DSI peut donc lire l'API avec la clé du compte d'inventaire. Essayé sur un vrai Grist (`node test/explore-grist-natif.mjs`) : elle lit la fiche du document, ses règles, ses tables et ses accès, et toujours aucune ligne de donnée (le compte reste aveuglé) ; changer une cellule relance la lecture.

Vérifier que votre instance l'a activée : dans n'importe quel document, une colonne de formule `REQUEST("https://<votre Grist>/status").text`. « Grist server … is alive » : activée. `#HTTPError` (« REQUEST is not enabled ») : coupée ; c'est un réglage de l'hébergeur (`GRIST_ENABLE_REQUEST_FUNCTION`). **Sur le Grist de la DINUM, elle est coupée** (constaté le 29/11/2026) : l'option n'y existe pas.

Précautions, si elle est activée : la clé vit dans le document de la DSI (exception à la consigne S6), dans une table que seuls les propriétaires lisent ; la modification de la structure (donc des formules) est réservée aux propriétaires ; la formule n'appelle que les routes de lecture de la collecte, sur l'hôte de l'instance, jamais `/api/profile/apikey` (qui rend la clé). Dans la console, le fond est prêt et essayé dans un vrai widget (`node test/real-formula.mjs`) : installation (tables, règles, clé), test, collecte, retrait. Pas d'écran : à n'ajouter que pour une instance qui a `REQUEST`.

### B. Le collecteur planifié (hors Grist)

Depuis une machine : `DSI_DOC_KEY=<clé> GRIST_SERVICE_KEY=<clé du compte de service> npm run collect -- --doc https://<hôte>/o/<org>/doc/<identifiant du document de la DSI>`. Il fait la même collecte que le bouton, avec l'instance enregistrée dans la vue « Probes » ; les deux clés ne viennent que de l'environnement (secrets de la tâche planifiée), et écrit dans le document de la DSI ; la console n'a plus qu'à afficher. À planifier **toutes les heures** (cron, tâche planifiée, ou GitHub Actions : voir `docs/exemples/collecte.yml`, en pesant le passage des métadonnées par GitHub) : c'est ce qui fait remonter vite une corbeille, un accès retiré ou une probe retirée. Les probes, elles, continuent de déposer par le formulaire, qui fonctionne depuis n'importe quel site.

Le collecteur est ce qui permet de **voir qu'une probe a été retirée** : la collecte voit la liste des widgets du document, et une probe qui avait déposé une fiche mais dont le widget a disparu devient une alerte « Probe retirée » et passe dans la section du même nom de la vue « Probes ».

### C. L'écoute en direct (hors Grist)

`DSI_DOC_URL=… DSI_DOC_KEY=… GRIST_SERVICE_KEY=… npm run listen` laisse le compte d'inventaire connecté à quelques documents (20 au plus par défaut, ou `--docs id1,id2`), comme le fait l'interface de Grist. Il note **à la seconde qui change la structure, les règles, les pages ou les partages** (table `Evenements`, créée au premier événement), relit aussitôt la fiche du document, et voit tout de suite une mise à la corbeille ou un accès retiré. Les changements de **données** ne lui parviennent pas (Grist les filtre pour un compte aveuglé, constaté). Il faut une machine allumée en permanence (un petit serveur de la DSI, pas GitHub Actions) ; chaque document écouté reste ouvert sur le serveur Grist : réservez-la aux documents sensibles et prévenez l'hébergeur.

### D. Pages servies sous le domaine de Grist (impossible à la DINUM)

Servir la console et la probe depuis le même hôte que Grist (un chemin dédié derrière le proxy, ou un sous-domaine du même domaine de base pour un Grist à sous-domaines). Tout marche alors depuis le navigateur : la collecte avec la clé, et la lecture des personnes par la session du propriétaire. Cela ne dépend que de l'hébergeur : **impossible à la DINUM**. Pour mémoire, les widgets proposés par le Grist de la DINUM sont aujourd'hui servis depuis `betagouv.github.io`, `gristgouv.github.io` et `grist-plugin.opendatateam.fr`, aucun sous `numerique.gouv.fr`.

### E. Console avec son serveur (hors Grist)

Pour une console hors de Grist (ou si l'API de l'instance refuse les appels du navigateur), `npm start` lance un petit serveur Node qui garde la clé du compte de service.

```sh
GRIST_URL=https://grist.exemple.gouv.fr GRIST_API_KEY=<clé> \
PROBE_SECRET=<longue valeur> CONSOLE_TOKEN=<jeton> DATA_DIR=/var/lib/ground-control npm start
```

| Variable | Rôle |
| --- | --- |
| `GRIST_URL`, `GRIST_API_KEY` | L'instance et la clé du compte de service. |
| `PROBE_SECRET` | La clé que les probes présentent pour envoyer leur fiche. |
| `CONSOLE_TOKEN` | Si défini, l'interface exige `Authorization: Bearer …` (à mettre derrière votre authentification). |
| `DEMO=1` | Jeu de démonstration, sans instance. |
| `DATA_DIR`, `PORT` | Où la console garde son état, et son port (8787). |

La probe se règle alors avec `?console=https://<console>&key=<PROBE_SECRET>` (HTTPS obligatoire, sauf `localhost`) et lit la politique chez le serveur à chaque ouverture : un changement de règle s'applique partout sans rien recopier.

## 4. Ce que la DSI voit, et ne voit pas

| Vu | Pas vu |
| --- | --- |
| Noms des tables, nombre de colonnes, noms des pages | Le contenu des tables, des cellules, des commentaires |
| Widgets personnalisés : adresse, hôte, niveau d'accès | Le code des widgets |
| Personnes ayant accès, leur rôle, partage public | Les adresses de partage par lien (clés) |
| Règles d'accès avancées (table, colonnes, condition, permissions) | |
| Formulaires et pages publiés | |
| Webhooks (propriétaire) | |
| Numéro et date de la dernière action | Le détail des actions |

L'onglet « Ce que la DSI voit » de la probe le dit en clair à l'agent.

## 5. Vérifier sur une instance de test (dix minutes)

Chemin par défaut : posez la probe, cliquez sur « Envoyer maintenant », et vérifiez que le document apparaît dans la console avec la date du dernier envoi (point 5 ci-dessous). Les points 1 à 4 et 6 ne concernent que le compte d'inventaire (allumé dans « Réglages »). Dans un document de test, avec la probe posée :

1. Cliquez sur **Activer l'inventaire**, puis ouvrez « Règles d'accès » de Grist : deux règles au mémo « Ground Control : compte d'inventaire » doivent exister, la première **avant** la règle par défaut.
2. Invitez le compte en lecteur, ouvrez le document avec lui (ou « Voir en tant que ») : les tables doivent apparaître **vides**, avec leurs colonnes. Si les tables disparaissent ou si les lignes restent lisibles, la condition `rec.id > 0` est à revoir (`probe/acl.js`, `ruleFormulas`).
3. Dans la console, « Lancer la collecte » (ou la fiche déposée par la probe dans `Fiches`) : le document doit sortir avec ses widgets (adresses), ses règles et ses personnes.
4. Si « Activer l'inventaire » échoue, le message d'erreur de Grist s'affiche dans la probe : le format des actions est dans `planBlindRules`.
5. Dépôt : ouvrez la probe, cliquez sur « Envoyer maintenant », puis regardez la table `Depots` du document de la DSI : une ligne doit apparaître. Si la probe affiche « Envoi impossible : HTTP … », le formulaire n'accepte pas le dépôt par l'API (`POST /api/s/{clé}/tables/Depots/records`) : le code d'erreur dit pourquoi, et la variante serveur reste disponible.
6. API : « Lancer la collecte » dans la console. Une erreur réseau sans code veut dire que l'instance refuse l'appel du navigateur (CORS) : utilisez la variante serveur.

## 6. Dernière action

L'API ne donne qu'un numéro d'action, sans date. La probe garde le dernier numéro vu et l'heure à laquelle il est apparu (dans le navigateur de la personne qui ouvre la page) ; la console fait pareil à chaque collecte. La précision est celle de la fréquence d'ouverture ou de collecte. Les actions de la probe elle-même (création des règles) ne comptent pas.

## 7. Option : partager la clé d'un compte de service

Si une équipe préfère ne pas inviter le compte dans « Partager », elle peut créer son propre compte de service, l'inviter en lecteur avec les mêmes deux règles, et donner sa clé à la console (une clé par équipe). Le POC lit une seule clé ; plusieurs clés demandent une petite extension de `console/collect.mjs`. À éviter par défaut : une clé qui circule est un secret de plus à garder.
