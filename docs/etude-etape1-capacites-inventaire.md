# Étude — Capacités d'inventaire d'un widget Grist (probe DSI)

Nov 27, 2026 · @Antoine

## Résumé exécutif

Un widget installé avec l'accès « Accès complet » peut inventorier presque toute la structure d'un document Grist sans lire la donnée : tables, colonnes, formules, pages, widgets personnalisés et leurs URLs, règles de permissions avancées, partages de formulaires, webhooks et liste des personnes ayant accès. Trois limites changent toutefois l'architecture :

- **Le widget agit avec l'identité de la personne qui ouvre la page, pas de celle qui l'a installé.** L'inventaire n'est complet que lorsqu'un owner du document affiche la page de la probe ; un éditeur ou un lecteur obtient une vue censurée.
- **Le jeton obtenu par `getAccessToken` est lié à un seul document.** La probe ne peut ni lister les autres documents, ni lire le nom du document, son workspace ou son organisation.
- **La probe ne tourne que quand la page est ouverte dans un navigateur.** Elle ne peut pas découvrir les documents où elle n'est pas installée.

Conclusion, choix retenu le 28/11/2026 : pas de clé API par défaut. Sur une instance unique (principalement celle de la DINUM), la probe-widget devient le capteur principal, posée sur la page d'une table souvent ouverte par un owner. Un compte de service invité en owner donne autant d'informations, plus le nom du document et sa date exacte de modification : il reste proposé en option dans le tutoriel du widget.

## Sources et légende

L'analyse s'appuie sur le code de [grist-core](https://github.com/gristlabs/grist-core) (branche `main`, clonée le 27/11/2026, schéma de document version 48). Chaque affirmation porte un marqueur :

- **\[V\]** vérifié dans le code source, fichier cité.
- **\[D\]** déduit du code, mais pas testé sur une instance réelle.
- **\[?\]** hypothèse à confirmer par un test.

Aucun test sur une instance Grist n'a encore été fait. L'étape 2 devrait commencer par un widget de test qui valide les points \[D\] et \[?\].

## Canaux d'accès du widget

Un widget personnalisé est une page web chargée dans une iframe d'une autre origine que Grist. Il dialogue avec Grist via `grist-plugin-api` (messages `postMessage`). Le niveau d'accès choisi par l'utilisateur dans le panneau de droite borne ce qu'il peut appeler.

| Niveau d'accès | Ce que la probe peut appeler | Source |
| --- | --- | --- |
| Aucun (`none`) | Rien sur le document. Seulement ses propres options (`widgetApi`) | \[V\] `WidgetFrame.ts` |
| Lire la table (`read table`) | `getDocName()` (renvoie l'id du document) et les lignes de la table liée via `onRecords` / `fetchSelectedTable` | \[V\] `GristDocAPIImpl.defaultAccess` |
| Accès complet (`full`) | `listTables`, `fetchTable` sur toute table y compris les tables `_grist_*`, `applyUserActions`, `getAccessToken` | \[V\] `WidgetFrame.ts`, `GristAPI.ts` |

Points clés vérifiés :

- **Identité = la personne qui regarde.** Les appels passent par la connexion websocket du navigateur courant (`docComm`). Grist applique les droits et les règles avancées de cette personne. \[V\] `WidgetFrame.ts`, `GranularAccess.filterMetaTables`
- **Censure des métadonnées.** Si la personne ne peut pas tout lire, Grist efface noms, formules et options des tables interdites dans les tables structurelles. Le contenu de `_grist_ACLRules` et `_grist_ACLResources` n'est envoyé qu'aux owners. \[V\] `GranularAccess.ts` l. 1150 et 1190
- **Jeton REST.** `getAccessToken({readOnly})` renvoie un jeton valable 15 min, signé pour un `docId` et un `userId` figés, plus `baseUrl` = `https://…/api/docs/DOCID`. Un lecteur obtient d'office un jeton lecture seule. \[V\] `ActiveDoc.getAccessToken`, `AccessTokens.ts`
- **Jeton limité au document.** Hors des routes `/api/docs/{docId}/…` du même document, la requête est traitée comme anonyme. \[V\] `AccessTokenCredential.ts` (`scope()` renvoie `undefined`, `docAuth` vérifie `doc.id`)
- **CORS.** Depuis l'origine du widget, Grist répond `Access-Control-Allow-Origin: *` sans cookies ni en-tête `Authorization`. Le jeton passe en paramètre `?auth=`, donc les appels `fetch` fonctionnent. \[V\] `FlexServer.trustOriginHandler`, `Authorizer.ts`
- **Sandbox.** Un widget par URL n'a pas d'attribut `sandbox` : il est isolé par l'origine croisée uniquement. Les widgets HTML intégrés (`srcdoc`) ont `allow-scripts allow-modals allow-downloads allow-forms`, sans `allow-same-origin`. \[V\] `WidgetFrame.buildDom`
- **Sortie réseau.** Rien dans Grist n'empêche le widget d'envoyer ce qu'il collecte vers un serveur externe (la console). Seule une CSP ou un proxy côté navigateur ou réseau pourrait le bloquer. \[D\]

## Inventaire via les tables de métadonnées `_grist_*`

Avec l'accès complet, `grist.docApi.fetchTable('_grist_X')` lit chaque table de métadonnées du document. C'est la mine principale : tout ce qui suit est de la structure, pas de la donnée métier. Schéma vérifié dans [app/common/schema.ts](https://github.com/gristlabs/grist-core/blob/main/app/common/schema.ts) \[V\]. Lecture complète seulement si la personne qui regarde est owner ou peut tout lire \[V\].

| Table | Ce que la probe en tire | Sensibilité |
| --- | --- | --- |
| `_grist_DocInfo` | `docId`, `schemaVersion`, fuseau horaire, `documentSettings` (locale, devise, moteur Python, magasin de pièces jointes) | Faible |
| `_grist_Tables` | Liste des tables, tables résumées (`summarySourceTable`), tables verrouillées, synchronisations (`syncRef`) | Faible |
| `_grist_Tables_column` | Colonnes : `colId`, libellé, type, description, **formules** complètes, références entre tables, `widgetOptions` (choix, formats) | Moyenne : les formules et listes de choix peuvent contenir des valeurs métier |
| `_grist_Pages`, `_grist_Views`, `_grist_TabBar` | Arborescence des pages, ordre, indentation, pages partagées (`shareRef`) | Faible |
| `_grist_Views_section` | Chaque widget de page : type (`parentKey` = record, detail, chart, custom, form), titre, table, liens entre widgets, filtres, `shareOptions` (formulaire publié) | Faible |
| `_grist_Views_section.options.customView` | **Widgets personnalisés** : `url`, `widgetId`, `widgetDef` (manifeste), `access` accordé (none / read table / full), `pluginId`, `widgetOptions`, `columnsMapping` | **Élevée** : `widgetOptions` peut stocker des clés d'API tierces |
| `_grist_Views_section_field`, `_grist_Filters` | Colonnes affichées par widget, filtres enregistrés | Moyenne (valeurs de filtre) |
| `_grist_ACLResources`, `_grist_ACLRules` | **Permissions avancées** : ressource (table, colonnes), formule de condition, permissions (`permissionsText` ex. `+R-U`), attributs utilisateur, mémo. Owners uniquement | Faible, mais révèle des e-mails cités dans les formules |
| `_grist_Shares` | Partages par lien (formulaires publiés) : `linkId`, options, libellé | Moyenne : `linkId` = clé d'accès public |
| `_grist_Triggers` | Déclencheurs et webhooks : table, événements, colonnes surveillées, `actions` (l'URL réelle est un secret stocké hors document) | Moyenne |
| `_grist_Attachments` | Nombre, noms, types, tailles et dates des pièces jointes | Moyenne : les noms de fichiers sont de la quasi-donnée |
| `_grist_Cells` | Commentaires de cellules : auteur, dates, **contenu** | Élevée : à compter seulement, ne pas exporter le texte |
| `_grist_Validations`, `_grist_REPL_Hist`, `_grist_Imports`, `_grist_External_*`, `_grist_Syncs` | Traces d'import (nom de fichier d'origine), connexions externes (hôte, base, utilisateur), synchronisations | Moyenne |
| `_grist_ACLPrincipals`, `_grist_ACLMemberships`, `_grist_TabItems` | Tables historiques, en général vides | Faible |

Pour rester « tout sauf la donnée », la probe doit filtrer : garder les structures, hacher ou tronquer formules, choix et noms de fichiers, et ne jamais remonter le contenu de `_grist_Cells` ni `widgetOptions` en clair. \[Recommandation\]

## Inventaire via l'API REST avec le jeton du widget

Avec un jeton **non** lecture seule obtenu par un owner, la probe atteint les routes du document ci-dessous. C'est ainsi qu'elle obtient **qui a accès** et **si le document est public**, informations absentes des tables `_grist_*`. Routes vérifiées dans `DocApi.ts` et `DocApiTriggers.ts` \[V\] ; le comportement avec le jeton est déduit \[D\].

| Route (sur `baseUrl`) | Droit requis | Ce que la probe obtient |
| --- | --- | --- |
| `GET /usersForViewAs` | Owner, jeton non lecture seule | **Liste des utilisateurs avec accès** (e-mail, nom, rôle), héritages workspace et org inclus (`flatten: true`). Utilisateurs cités dans les tables d'attributs. Niveau d'accès du public, porté par l'utilisateur exemple « Unknown User » |
| `GET /webhooks` | Owner | Webhooks : **URL de destination**, en-tête `authorization` (secret), table, événements, état, statistiques d'usage |
| `GET /tables` et `GET /tables/{t}/columns` | Lecteur | Structure normalisée (doublon des tables `_grist_*`) |
| `GET /download/table-schema` | Lecteur | Schéma au format Frictionless, sans données |
| `GET /sql?q=SELECT …` | Lecteur, et le document ne doit pas avoir de règles bloquantes | Requêtes SQL sur les tables `_grist_*` (comptages, jointures) \[?\] |
| `GET /attachments` | Lecteur | Métadonnées des pièces jointes |
| `GET /snapshots`, `GET /states` | Lecteur | Historique des versions : nombre, dates, dernière activité |
| `GET /api/docs/{id}` et `GET /api/docs/{id}/access` (serveur home) | Hors portée du jeton | **Refusé** : la requête y est anonyme. Le nom du document, son workspace, son org et la liste d'accès « officielle » restent invisibles \[D\] |
| `/api/orgs`, `/api/workspaces/…` | Hors portée du jeton | **Refusé** : impossible de découvrir d'autres documents \[D\] |

`usersForViewAs` contourne en pratique le refus de `/access` : c'est la route qui alimente le menu « Voir en tant que » des permissions avancées. Les `secrets` de webhooks remontés par `/webhooks` sont des identifiants : la probe doit les masquer avant envoi.

## Matrice de capacités

La colonne décisive est celle de la personne qui ouvre la page : la même probe « accès complet » voit tout chez un owner et presque rien d'utile chez un lecteur sous règles avancées. La dernière colonne montre ce qu'apporte un collecteur central.

| Information visée | Probe, owner regarde | Probe, éditeur regarde | Probe, lecteur regarde | Collecteur central (clé API admin) |
| --- | --- | --- | --- | --- |
| Id du document | Oui \[V\] | Oui \[V\] | Oui \[V\] | Oui |
| Nom, workspace, org du document | Non \[D\] | Non \[D\] | Non \[D\] | Oui, `/api/orgs/{o}/workspaces` |
| Tables, colonnes, types | Oui \[V\] | Oui, censuré si règles \[V\] | Oui, censuré si règles \[V\] | Oui via `/tables`, ou fichier `.grist` |
| Formules | Oui \[V\] | Partiel \[V\] | Partiel \[V\] | Oui |
| Pages et widgets | Oui \[V\] | Partiel \[V\] | Partiel \[V\] | Oui |
| URLs et niveau d'accès des widgets perso | Oui \[V\] | Oui si tables lisibles \[D\] | Oui si tables lisibles \[D\] | Oui via `/sql` ou fichier `.grist` \[?\] |
| Règles de permissions avancées | Oui \[V\] | Non \[V\] | Non \[V\] | Oui, comme owner |
| Personnes ayant accès et rôles | Oui, `usersForViewAs` \[D\] | Non \[V\] | Non \[V\] | Oui, `/api/docs/{id}/access` |
| Partage public (lien « tout le monde ») | Oui, niveau du public \[D\] | Non \[D\] | Non \[D\] | Oui, présence de `everyone@getgrist.com` / `anon@getgrist.com` |
| Formulaires et pages publiés | Oui, `_grist_Shares` \[V\] | Oui \[D\] | Oui \[D\] | Oui |
| Webhooks et leurs URLs | Oui \[V\] | Non \[V\] | Non \[V\] | Oui, `/webhooks` |
| Pièces jointes (métadonnées) | Oui \[V\] | Partiel \[V\] | Partiel \[V\] | Oui |
| Historique, dernière activité | Oui \[D\] | Oui \[D\] | Oui \[D\] | Oui |
| Autres documents de l'organisation | Non \[V\] | Non \[V\] | Non \[V\] | Oui |
| Fonctionne sans navigateur ouvert | Non | Non | Non | Oui |

## Widget seul ou API : qui voit quoi ?

Avec un compte de service invité comme owner sur le document, l'API voit au moins autant que le widget, et un peu plus : le nom du document, son emplacement et sa date exacte de modification. Le vrai avantage du widget est de ne demander aucune clé.

| Information | Widget (un owner ouvre la page) | API, compte de service owner du document |
| --- | --- | --- |
| Structure, colonnes, formules | Oui \[V\] | Oui, `/tables/{t}/columns` et `/sql` sur les `_grist_*` \[V\] |
| URLs et niveau d'accès des widgets perso | Oui \[V\] | Oui, `/sql` sur `_grist_Views_section` \[D\] |
| Règles de permissions avancées | Oui \[V\] | Oui, `/sql` sur `_grist_ACLRules` (réservé à qui peut tout copier, donc owner) \[D\] |
| Personnes ayant accès | Oui, `usersForViewAs` \[D\] | Oui, `/access`, distingue accès direct et hérité \[V\] |
| Partage public | Niveau d'accès du public \[D\] | Oui, explicite \[V\] |
| Formulaires publiés, webhooks | Oui \[V\] | Oui \[V\] |
| Nom, workspace, org | Non \[D\] | Oui \[V\] |
| Date de dernière modification | Approchée (voir section suivante) | Oui, champ `updatedAt` du document \[V\] |
| Autres documents | Non \[V\] | Ceux où le compte est invité, ou tout un workspace ou une org s'il en est membre \[V\] |
| Fonctionne sans navigateur ouvert | Non | Oui |
| Dépend de qui ouvre la page | Oui | Non |
| Secret à gérer | Aucun | La clé vaut un accès owner : stockage, rotation, révocation |

En self-hosted, les comptes de service nécessitent `GRIST_ENABLE_SERVICE_ACCOUNTS` \[V\]. En SaaS, un compte utilisateur dédié peut jouer ce rôle \[D\].

## Compte de service « aveugle aux données »

Grist n'a pas de rôle natif « métadonnées seulement » : les rôles sont owner, éditeur, lecteur, et un lecteur voit toutes les données. On peut s'en approcher en invitant le compte de service comme **lecteur** et en ajoutant deux règles avancées dans chaque document :

1. **Masquer toutes les lignes à ce compte**, avec une règle sur toutes les tables du type `user.Email == 'inventaire@…' and rec.id > 0` → refuser la lecture. Comme la condition porte sur les lignes (`rec`), l'accès devient « partiel » et non « refusé » : Grist ne censure alors pas la structure, il ne la censure que pour les tables entièrement interdites \[V\] (`GranularAccess.ts`, `CensorshipInfo`). Le fonctionnement d'une condition `rec` sur la règle par défaut de toutes les tables reste à tester \[?\].
2. **Autoriser ce compte à voir les règles d'accès**, via la règle spéciale « Permission de voir les règles d'accès » \[V\] (`hasAccessRulesPermission`).

| Information | Compte lecteur + ces règles | Source |
| --- | --- | --- |
| Données des tables | Masquées | \[D\] |
| Tables, colonnes, types, formules | Oui | \[D\] |
| Personnes ayant accès, partage public | Oui, `/api/docs/{id}/access` ouvert aux lecteurs | \[V\] `getDocAccess` (droit VIEW) |
| Nom, workspace, `updatedAt` | Oui | \[V\] |
| Règles avancées | Oui, grâce à la règle 2 | \[V\] |
| URLs des widgets perso | Probablement via `/tables/_grist_Views_section/records` | \[?\] |
| Dernière action (`/states`) | Oui | \[V\] |
| Webhooks | **Non**, owners seulement | \[V\] |
| Requêtes `/sql` | **Non**, il faut pouvoir tout lire | \[V\] `runSQLQuery.ts` |
| Contenu des commentaires de cellules | Masqué avec les lignes | \[D\] |

Limites : un owner doit ajouter ces règles dans chaque document (autant d'efforts que d'installer la probe), il peut les retirer à tout moment, et la garantie ne vaut que si personne ne modifie la règle. En contrepartie, c'est une garantie technique que le compte ne lit pas la donnée, là où la probe et le compte owner reposent sur la confiance dans le code. Pour l'instance DINUM, c'est la variante recommandée de l'option compte de service.

## Installation assistée par la probe

La probe peut automatiser deux des trois étapes demandées ; la création du compte et le partage restent hors de sa portée, car ce sont des routes du serveur home où son jeton est anonyme.

| Étape | Faisable par la probe ? | Pourquoi |
| --- | --- | --- |
| Créer le compte de service | **Non** | `POST /api/service-accounts` est une route du serveur home, le jeton du widget y est anonyme \[D\]. Et un compte de service appartient à son créateur : créé par l'owner, la clé serait la sienne. La DSI crée **un seul** compte (ex. `inventaire@…`) une fois pour toute l'instance, et son e-mail est inscrit dans la probe |
| Créer les règles avancées | **Oui**, si c'est un owner qui ouvre la page | Les règles sont des lignes de `_grist_ACLResources` et `_grist_ACLRules`. La probe en accès complet les ajoute avec `applyUserActions`, comme le fait l'écran des règles ; Grist l'accepte dès que l'utilisateur est owner \[V\] (`GranularAccess.canApplyBundle`), via le widget \[D\]. Une règle peut citer un e-mail pas encore invité |
| Envoyer les éléments à la DSI | **Oui** | `fetch` vers l'API de la console. Variante sans serveur : un formulaire Grist publié dans un document DSI, alimenté par `POST /api/s/{clé de partage}/tables/{table}/records`, anonyme et autorisé en CORS \[D\] |
| Inviter le compte dans « Partager » | **Non**, reste manuel | `PATCH /api/docs/{id}/access` est sur le serveur home, jeton anonyme \[D\]. La probe affiche l'e-mail à copier et vérifie ensuite, via `usersForViewAs`, que le compte est bien invité en lecteur |

Parcours proposé à l'owner, dans le tutoriel du widget :

1. Ajouter la probe sur la page d'une table souvent active, en accès complet.
2. Cliquer sur « Activer l'inventaire » : la probe crée les deux règles (lignes masquées, lecture des règles) pour `inventaire@…`, puis montre le résultat.
3. Ouvrir « Partager », inviter `inventaire@…` en **lecteur** (bouton de copie de l'e-mail).
4. La probe détecte l'invitation, envoie la fiche du document à la DSI et affiche « Inventaire actif ».

Point d'attention : l'ordre compte. Si le compte est invité avant la création des règles, il voit les données pendant ce laps de temps. La probe doit donc refuser d'afficher l'étape 3 tant que les règles ne sont pas en place \[Recommandation\].

## Date de dernière action

L'API du widget ne fournit aucun horodatage d'action : `/states` ne renvoie que le numéro et le hash de chaque action, `/compare` les changements sans date, et l'historique détaillé du panneau « Activité » n'est pas exposé aux widgets \[V\] (`DocState.ts`, `DocApi.ts`, `DocWorker.ts`). La probe peut quand même dater la dernière action en combinant quatre sources :

| Source | Ce qu'elle donne | Limite |
| --- | --- | --- |
| `GET /states` (lecteur) | Numéro de la dernière action `n` et son hash. La console note l'heure où elle voit un nouveau `n` | Précision = fréquence des collectes \[V route, D méthode\] |
| Sondage tant que la page est ouverte | La probe relit `/states` toutes les quelques minutes et date chaque nouvelle action à quelques minutes près | Seulement pendant que la page est affichée \[D\] |
| `GET /snapshots` | `lastModified` de la dernière sauvegarde, faite peu après chaque modification | Seulement avec stockage externe (S3, MinIO, cas du SaaS) ; non disponible sur un stockage local \[V\]. Peut être refusé si des règles avancées restreignent l'accès \[V\] |
| Métadonnées | `_grist_Cells.timeUpdated` (commentaires), `_grist_Attachments.timeUploaded` | Indices partiels \[V\] |

Placer la probe sur la page d'une table souvent active rend la première source précise : chaque ouverture date l'état courant. Avec un compte de service, `updatedAt` donne directement la date de dernière sauvegarde \[V\] (`HostedStorageManager.ts`).

## Limites, angles morts, SaaS et self-hosted

**Limites de la probe-widget**

- Elle ne voit que le document où elle est posée. Un document sans probe est invisible, et rien n'oblige un agent à la garder : un éditeur peut supprimer le widget ou la page \[V\].
- Elle ne collecte qu'à l'ouverture de la page par un owner. Un document dormant ne remonte jamais \[V\].
- Le jeton expire en 15 minutes environ ; la probe doit le redemander à chaque collecte \[V\].
- Le nom humain du document n'est pas accessible ; la console doit le résoudre à partir de l'id \[D\].
- Elle est elle-même un widget « accès complet » : techniquement, elle pourrait lire et modifier toute la donnée. Sa légitimité repose sur la confiance dans son code et son hébergement \[V\].

**Le même mécanisme est le risque à surveiller.** Tout widget tiers en accès complet peut faire ce que fait la probe : lire toutes les tables, obtenir un jeton REST et tout envoyer à l'extérieur, avec les droits de chaque personne qui ouvre la page. L'inventaire doit donc prioriser les widgets `access = full` dont l'URL n'est pas sur une liste de confiance.

| Sujet | Grist SaaS (getgrist.com) | Grist self-hosted |
| --- | --- | --- |
| Découvrir tous les documents | Seulement les sites d'équipe dont le compte collecteur est membre ; les sites personnels des agents restent invisibles \[D\] | Admin d'installation (`GRIST_DEFAULT_EMAIL`), comptes de service (`GRIST_ENABLE_SERVICE_ACCOUNTS`), ou lecture directe de la base home (Postgres : orgs, workspaces, docs, groupes, utilisateurs) \[V pour les variables, D pour l'usage\] |
| Lire la structure sans ouvrir le document | Non, il faut l'API document | Oui : les fichiers `.grist` sont du SQLite dans le stockage (disque, S3 ou MinIO), avec toutes les tables `_grist_*` \[D\] |
| Contrôler les widgets | Pas de réglage connu côté client \[?\] | Catalogue imposé via `GRIST_WIDGET_LIST_URL` (n'interdit pas une URL libre) \[V\], CSP ou proxy sortant \[D\] |
| Contrôler les webhooks | Non | `ALLOWED_WEBHOOK_DOMAINS` \[V\] |
| Journaux d'audit | Offre Enterprise \[?\] | Offre Enterprise, ou journaux applicatifs \[?\] |

## Recommandations d'architecture

Choix retenu : pas de clé API par défaut, sur une seule instance (principalement celle de la DINUM, où la DSI n'a ni accès à la base ni au stockage). La probe-widget est le capteur principal ; un compte de service reste une option documentée dans le tutoriel intégré au widget.

1. **Probe-widget, capteur principal.** Installée en accès complet sur la page d'une table souvent active, en petit widget à côté de cette table. Elle collecte à chaque ouverture par un owner ; pour un éditeur ou un lecteur, elle envoie une collecte marquée « partielle ».
2. **Contenu de la collecte.** Tables `_grist_*`, `usersForViewAs`, `webhooks`, `/states`, `/snapshots`. Tant que la page reste ouverte, elle relit `/states` toutes les quelques minutes pour dater la dernière action.
3. **Contrat de collecte minimal.** JSON versionné : id du doc, horodatage, e-mail de l'owner collecteur, structure, widgets (URL, accès, `widgetId`), règles ACL, partages, webhooks (URL sans secret), accès, dernière action. Formules, choix, noms de fichiers et `widgetOptions` sont hachés ou omis.
4. **Transport.** `fetch` POST vers l'API de la console, avec un secret de probe par service. La console vérifie le jeton Grist joint (appel `baseUrl/tables?auth=`) pour prouver que l'envoi vient bien du document.
5. **Console de contrôle.** Vues : documents par service, widgets par URL (liste de confiance), documents publics, webhooks externes, owners par document, date de dernière action, documents sans collecte depuis N jours. Elle complète le nom du document saisi par l'owner à l'installation, faute d'accès par le jeton.
6. **Option compte de service, dans le tutoriel du widget.** Étapes : créer le compte, l'inviter owner sur le document (ou le workspace), saisir sa clé dans la console, jamais dans les options du widget (lisibles par tous les éditeurs du document). Le collecteur peut alors tourner sans navigateur et récupérer `updatedAt`, nom et workspace. Avertissement : la clé vaut un accès owner.
7. **Hébergement de la probe.** Domaine DSI maîtrisé, code versionné et auditable, et demande d'ajout au catalogue de widgets de l'instance pour une installation en un clic.

![Architecture probe / console](architecture.png)

Les deux capteurs écrivent dans la même base ; la console ne parle jamais directement à Grist.

## Décisions et prochaines étapes

Décisions prises le 28/11/2026 :

- Une seule instance, principalement celle de la DINUM ; la DSI n'y a ni accès admin, ni accès à la base ou au stockage.
- Pas de clé API par défaut ; la probe-widget est le capteur principal.
- Option compte de service « aveugle aux données » (lecteur + règles) documentée dans le tutoriel du widget, avec installation assistée par la probe.
- Idée V2 : la DSI définit des règles de sécurité (ex. pas de widget hors liste de confiance, pas de partage public), et la probe affiche une alerte dans le document quand une règle n'est pas respectée.

Tests proposés pour l'étape 2, sur une instance de test :

- [ ] Widget minimal en accès complet qui dumpe toutes les tables `_grist_*` et compare owner, éditeur, lecteur
- [ ] Appeler `usersForViewAs`, `webhooks`, `/states` et `/snapshots` avec le jeton sur l'instance DINUM
- [ ] Confirmer le refus de `/api/docs/{id}` et `/access` avec le jeton
- [ ] Créer les règles du compte aveugle via `applyUserActions` et vérifier que la structure reste visible
- [ ] Envoyer une fiche vers un formulaire Grist publié côté DSI

## Sources

- [grist-core sur GitHub](https://github.com/gristlabs/grist-core), fichiers : `app/plugin/GristAPI.ts`, `app/client/components/WidgetFrame.ts`, `app/common/schema.ts`, `app/server/lib/ActiveDoc.ts`, `app/server/lib/AccessTokens.ts`, `app/server/lib/AccessTokenCredential.ts`, `app/server/lib/Authorizer.ts`, `app/server/lib/GranularAccess.ts`, `app/server/lib/DocApi.ts`, `app/server/lib/DocApiTriggers.ts`, `app/server/lib/FlexServer.ts`, `app/gen-server/ApiServer.ts`, `app/client/models/entities/ViewSectionRec.ts`, `app/common/Triggers.ts`
