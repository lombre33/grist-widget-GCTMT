# Tests : lesquels, et comment les rejouer

Trois niveaux, à rejouer à chaque modification importante.

| Niveau | Commande | Ce que ça prouve |
|---|---|---|
| Essais Node | `npm test` | moteur de règles, fiches, collecte, dépôt, console dans un faux document |
| Navigateur, faux Grist | `npm run demo` puis `npm run test:ui` | écrans de la console et de la probe, parcours complet contre des réponses simulées |
| **Vrai Grist** | voir ci-dessous, `npm run test:real` | le même parcours dans l'image officielle de Grist avec son vrai `grist-plugin-api.js` |

Un faux Grist ne montre pas les refus du vrai (politique de sécurité des pages, routes interdites au jeton d'un widget, clé du formulaire attribuée par le serveur) : l'essai réel les a tous révélés.

## L'essai réel

Prérequis : Docker, Playwright (`npm i -D playwright`, navigateur Chromium) et le serveur de fichiers du dépôt.

1. Lancer Grist :
   ```
   docker run -d --name grist-test -p 8484:8484 -e GRIST_SANDBOX_FLAVOR=unsandboxed \
     -e GRIST_DEFAULT_EMAIL=antoine@test.gouv.fr -e GRIST_ADMIN_EMAIL=antoine@test.gouv.fr \
     -e GRIST_IN_SERVICE=true -e APP_HOME_URL=http://localhost:8484 gristlabs/grist:latest
   ```
   Sans `GRIST_IN_SERVICE` et `GRIST_ADMIN_EMAIL`, Grist répond 503 « not yet configured ».
2. Lancer les fichiers : `DEMO=1 PROBE_SECRET=x PORT=8787 node console/server.mjs`.
3. `npm run test:real` (variables `GRIST` et `GC_URL` pour d'autres adresses).

Le scénario : connexion et clé API, document de la DSI avec la console (tables, formulaire créé et publié, lien copié comme le fait la personne), document existant avec un autre widget et la probe, alertes, dépôt de la fiche, « Activer l'inventaire » (règles lues dans `_grist_ACLRules`), collecte par l'API depuis le navigateur, et aucune erreur dans la console du navigateur.

## L'essai des règles (deux utilisateurs)

`npm run test:acl` vérifie que le compte d'inventaire, invité en lecteur, ne lit aucune donnée. Il faut deux utilisateurs : un second Grist lancé avec l'authentification par en-tête (le proxy d'authentification de l'essai) :

```
docker run -d --name grist-fa -p 8485:8484 -e GRIST_SANDBOX_FLAVOR=unsandboxed -e GRIST_ADMIN_EMAIL=owner@test.gouv.fr -e GRIST_IN_SERVICE=true \
  -e APP_HOME_URL=http://localhost:8485 -e GRIST_FORWARD_AUTH_HEADER=X-Forwarded-User -e GRIST_FORCE_LOGIN=true gristlabs/grist:latest
```

Il joue les actions de la probe sur un document contenant une ligne confidentielle, invite le compte en lecteur et un collègue en éditeur, puis essaie toutes les routes qui pourraient livrer la donnée (`records`, `data`, `sql`, `download`, `download/csv`, `download/xlsx`). Grist garde les droits en mémoire 5 secondes : après un changement de rôle, attendre avant de mesurer.

## L'essai du suivi (deux utilisateurs)

`npm run test:tracking`, sur le même Grist que `test:acl` (port 8485) avec le serveur de fichiers (port 8787). Il installe douze documents comme le fait la probe, collecte avec la clé du compte d'inventaire, ouvre la console dans le vrai Grist, puis casse le suivi de toutes les façons : probe retirée, probe passée en « lecture de la table », corbeille, suppression, accès retiré, compte éditeur, compte propriétaire, règle de lecture des règles retirée, règle de masquage retirée, document jamais installé, probe ancienne. Il vérifie l'état et l'alerte de chaque cas, que la console ouverte se met à jour sans rechargement, puis qu'un document restauré redevient suivi. Les fiches des probes y sont écrites dans Depots par l'API (le dépôt par le formulaire est couvert par `test:real`).

Constats : sans la règle « voir les règles », le compte reçoit une liste de règles vide (200) ; un accès hérité de l'espace survit au retrait de l'accès au document ; les réponses à un document disparu distinguent corbeille, suppression et refus. Liste complète : [acces-constates.md](acces-constates.md).

## L'essai de ce qui remonte tout seul (0.9)

`npm run test:auto`, sur le même Grist que `test:acl` (port 8485), relancé avec `GRIST_ENABLE_SERVICE_ACCOUNTS=true` (comme le Grist de la DINUM). Les pages sont servies par l'essai lui-même (`test/csp-files.mjs`). Il vérifie dans le vrai Grist, avec le vrai `grist-plugin-api.js` :

- la probe, ouverte par le propriétaire : « Activer l'inventaire » pose les deux règles **et** l'exception « colonne d'adresses » de la table d'appairage ; sur un document public en écriture, la probe le voit seule (appel anonyme) et l'affiche ;
- la collecte avec la clé du compte : public en lecture et en écriture, adresses de la table d'appairage relues par le compte, adresses citées dans les formules, propriétaire d'un espace personnel, alertes ; aucune donnée dans les fiches ;
- la console ouverte : elle repère d'elle-même, sans clé, un public retiré et un document supprimé ;
- l'écoute en direct : auteur et heure d'un changement de structure, rechargement après un changement de règles, corbeille vue aussitôt, fiche relue, aucun événement pour une ligne de données ;
- un compte de service natif créé par `console/service-account.mjs`, invité en lecteur et aveuglé.

Bruit attendu : la vérification anonyme fait apparaître dans la console du navigateur des lignes « Failed to load resource … 403 » (documents non publics). Ce ne sont pas des erreurs de la page ; les essais les ignorent.

## Constats de l'essai réel

- Le script `grist-plugin-api.js` appelle `eval` et pose des styles en ligne : les deux pages de widget autorisent `'unsafe-eval'` et `'unsafe-inline'` (styles).
- `localStorage` est refusé dans les cadres de widgets : l'état de la probe vit dans les options du widget.
- Le jeton d'un widget donne `/states`, `/webhooks` (propriétaires), `/snapshots`, `/tables`, les tables `_grist_*`. Il est refusé (403) sur `/usersForViewAs`, `/access` et la route du document.
- L'adresse de l'API est `…/o/<org>/api/docs/<id court>` : l'identifiant complet du document est dans le jeton, pas dans l'adresse.
- Le lien d'un formulaire contient une clé tirée par le serveur ; seul « Partager » la montre. Dépôt : `POST {instance}/o/{org}/api/s/{clé}/tables/Depots/records`.
- **Lot sécurité (29/11/2026, 0.8)** : avec le lien d'un formulaire publié sur `Depots`, l'écriture dans `Fiches` est refusée (403) ; un ancien formulaire sur `Fiches` écrivait (200) et ne le peut plus après « Dépublier » (403). Les pages démarrent avec `script-src` limité à l'adresse entière du script d'API et `connect-src 'self' https:` ; l'essai les sert par son propre petit serveur (port 8788) qui ajoute seulement l'origine du Grist d'essai, car une page réécrite dans le navigateur est traitée en page publique et Chromium refuse alors les appels vers `localhost`.

- **Règles du compte, vérifiées avec un second utilisateur** : le lecteur aveuglé ne lit aucune ligne (records, data, sql, download, csv, xlsx) mais lit la structure (`tables`, `columns`, `_grist_*`, règles d'accès) ; un autre éditeur voit toujours ses données.
- **Fuite trouvée et corrigée** : dans un document qui a déjà une règle propre à une table (par exemple « tout le monde peut lire »), cette règle passe avant la règle par défaut `*:*` et le lecteur lisait la table. La probe pose donc la règle sur la ressource par défaut **et** sur chaque table ou colonne qui porte déjà une règle.
- **Lecture des personnes par la session** (`npm run test:real`) : une probe servie d'une autre origine du même site lit la liste complète avec `credentials: 'include'` ; servie d'un autre site, Grist répond `Access-Control-Allow-Origin: *`, le navigateur refuse et la probe passe à l'import manuel. Règle de Grist (`allowHost`) : l'origine doit avoir le même domaine de base que Grist (ports libres).
- **Propriétaire aveuglé : impossible** : même avec une règle de table et `FullCopies` refusé, un propriétaire lit la donnée par `download` (et par `sql` sans `FullCopies`).
- **Compte lecteur et liste des accès** : `GET /access` ne rend au lecteur que lui-même (`personal: true`), et `public` n'est pas fiable. Un compte propriétaire lit les personnes mais **contourne les règles** (`/sql` et `/download` livrent la donnée) : il n'est pas aveugle. Les personnes et l'accès public ne se lisent donc pas par le compte d'inventaire.

## Pas couvert

Une instance au CORS fermé, un Grist hébergé ou de version différente (celui de la DINUM). Le bouton « Tester la connexion » de la console dit lequel de ces cas bloque.

## Le parcours complet, avec captures (0.10)

`npm run test:parcours`, sur le Grist de `test:real` (port 8484). Il déroule la console et la probe comme une personne qui les découvre, et enregistre une capture de chaque écran (dossier `SHOTS`, par défaut `/tmp/shots/parcours`) :

- **A. document neuf** : la console s'ouvre sur Réglages avec une seule action ; « Créer les tables » ne laisse dans la barre de gauche que la console et « Dépôt des fiches » (les tables sont dans Données brutes) ; un second « Créer et publier le formulaire » ne recrée rien ; après un aller-retour vers une autre page, la console revient sur Réglages ; « Tester la connexion » répond à chaque clic (adresse manquante, clé manquante, connexion établie) et l'état de la clé est affiché ; la probe s'installe en quatre gestes et garde le nom saisi après le rechargement qui suit « Activer l'inventaire » ;
- **B. document d'avant 0.8** : « Ajouter Depots » (rien n'est recréé), puis une seule liste : dépublier l'ancien formulaire (sa page part avec), voir et copier la clé avant de l'effacer, ranger. À la fin, la barre de gauche ne garde que la console et le formulaire, les copies vides (Depots2…) sont supprimées, une copie qui contient des lignes est gardée, et toutes les fiches restent.

Constat de cet essai : une option posée par un widget (`grist.setOption`) reste un brouillon tant que personne ne clique « Save » sur la section, et se perd au rechargement du document. La probe écrit donc aussi dans le stockage du navigateur et relit le plus récent des deux (`probe/persist.js`).


## Version locale (`npm run test:local`)

Sur le Grist à authentification par en-tête (port 8485), relancé avec `GRIST_ENABLE_SERVICE_ACCOUNTS=true` et `ALLOWED_WEBHOOK_DOMAINS=hook.example.org`. L'essai crée un compte de service natif, l'invite dans quatre documents (lecteur aveuglé, lecteur, éditeur, propriétaire), lance la vraie appli locale avec un profil neuf et pilote la page dans Chromium : saisie et test de la connexion, clé gardée en 0600 et jamais renvoyée, collecte, rôle affiché par document, écran Compte, fiches (personnes et webhooks selon le rôle), aucun appel vers une table de données, relance avec la clé relue. Captures dans `/tmp/shots/local`.
