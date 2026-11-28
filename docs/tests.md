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

## Constats de l'essai réel

- Le script `grist-plugin-api.js` appelle `eval` et pose des styles en ligne : les deux pages de widget autorisent `'unsafe-eval'` et `'unsafe-inline'` (styles).
- `localStorage` est refusé dans les cadres de widgets : l'état de la probe vit dans les options du widget.
- Le jeton d'un widget donne `/states`, `/webhooks` (propriétaires), `/snapshots`, `/tables`, les tables `_grist_*`. Il est refusé (403) sur `/usersForViewAs`, `/access` et la route du document.
- L'adresse de l'API est `…/o/<org>/api/docs/<id court>` : l'identifiant complet du document est dans le jeton, pas dans l'adresse.
- Le lien d'un formulaire contient une clé tirée par le serveur ; seul « Partager » la montre. Dépôt : `POST {instance}/o/{org}/api/s/{clé}/tables/Fiches/records`.

## Pas couvert

Un second utilisateur (le compte invité en lecteur ne voit-il bien que les colonnes ?), une instance au CORS fermé, un Grist hébergé. Ce sont les étapes 4.4 et 5 du pas à pas.
