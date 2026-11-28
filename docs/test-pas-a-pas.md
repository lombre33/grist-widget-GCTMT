# Test pas à pas : un Grist de supervision et un document existant

Deux documents : **A**, le Grist dédié de la DSI (la console), et **B**, un document existant qui contient déjà un autre widget personnalisé (la probe y est ajoutée à côté).

Prérequis : le dépôt est public et GitHub Pages est actif (Settings, Pages, branche `main`, dossier racine). Vérifiez dans un navigateur que `https://lombre33.github.io/grist-widget-GCTMT/probe/index.html` répond (elle affiche « Cette page doit s'ouvrir dans Grist »).

## 1. Document A : la console (10 minutes)

1. Créez un document vide.
2. Ajoutez une page avec un **widget personnalisé**, adresse `https://lombre33.github.io/grist-widget-GCTMT/console/public/widget.html`, accès **complet au document**.
3. La console demande de préparer le document : cliquez sur **Créer les tables** (`Fiches`, `Politique`, `Alertes`, `Reglages`).
4. Vue **Règles de sécurité** : renseignez l'**adresse du compte de service** (par exemple `inventaire@dsi.gouv.fr`, une adresse de test suffit pour l'instant), vérifiez les hôtes de confiance et les domaines internes, enregistrez.
5. Vue **Probes**, « Réglages » : laissez l'instance vide pour l'instant (ou écrivez `demo` pour voir la console avec des documents fictifs : « Lancer la collecte »).
6. Après « Créer les tables », le widget crée et publie lui-même le formulaire sur `Fiches` (une nouvelle page apparaît dans le document). Vous devez lire « Formulaire créé et publié ». Si Grist refuse, le message le dit : notez-le.
7. Sur cette page « Dépôt des fiches », cliquez sur **Partager**, copiez le **lien du formulaire**, revenez à la console (vue Probes), collez-le dans « Lien du formulaire », puis « Enregistrer les réglages » : vous lisez « Dépôt reconnu : … ». (Grist ne donne la clé du lien qu'à sa propre page, le widget ne peut pas la remplir seul.)
8. Notez l'**adresse de la probe** affichée plus bas : c'est celle de l'étape suivante.

## 2. Document B : la probe (5 minutes)

Vous devez être **propriétaire** de B.

1. Ajoutez une page (ou une zone) avec un **widget personnalisé**, collez l'adresse de la probe de l'étape 1.8, accès **complet**. Le widget existant reste en place.
2. La probe s'ouvre sur l'onglet « Installation » (ou « Alertes »). En haut : « À installer ».
3. Dans l'onglet **Installation**, saisissez le **nom du document** (Grist ne le donne pas aux widgets ; sans cela la console affiche « Document sans nom »).
4. Ouvrez l'onglet **Alertes** : vous devez voir les alertes de B, dont le widget existant s'il vient d'un hôte hors de la liste de confiance, ou s'il est en accès complet.

## 3. Vérifier le dépôt (2 minutes)

1. Dans A, ouvrez la table `Fiches` : une ligne `Source = probe` avec le `DocId` de B et un JSON dans `Fiche` doit être apparue.
2. Ouvrez la console (page 1) : B est dans « Documents ». Cliquez sur sa ligne : la fiche s'ouvre avec un résumé et des onglets (Accès, Widgets, Règles et partages, Structure). Son widget existant est dans l'onglet Widgets (adresse, hôte, accès) ; la probe y apparaît comme « Présente », sans son adresse. Ses personnes n'apparaissent qu'après la collecte par l'API (étape 5). « Probes » indique « Documents avec une probe (1) ».
3. Cherchez dans la colonne `Fiche` : il ne doit y avoir **que** des noms de tables, de pages, de widgets, des adresses e-mail et des règles, aucune donnée de B.

Si la probe affiche **« Envoi impossible : HTTP … »** dans l'onglet Installation, notez le code : le formulaire n'accepte pas le dépôt par l'API, je corrige.

## 4. Les règles du compte (10 minutes, dans B)

1. Onglet **Installation**, étape 1 : cliquez sur **Activer l'inventaire**.
2. Ouvrez les **Règles d'accès** de Grist (menu du document) : deux règles au mémo « Ground Control : compte d'inventaire » doivent exister. La première (lignes masquées) doit être **avant** la règle par défaut.
3. Étape 2 : copiez l'adresse du compte, **Partager**, invitez-la en **Lecteur** (utilisez une adresse de test que vous contrôlez). Revenez dans la probe, cliquez sur « J'ai invité le compte » : l'étape passe en vert et le bandeau devient « Inventaire actif » (la probe ne lit pas la liste des personnes, c'est une déclaration).
4. Connectez-vous avec le compte invité (ou « Voir en tant que » dans les règles d'accès) : les tables doivent apparaître **vides**, avec leurs colonnes.

Les règles sont posées sur tout le document et sur chaque table qui a déjà ses propres règles. Si vous modifiez ensuite les règles d'accès (nouvelle règle de table), la probe signale que l'inventaire n'est plus complet : relancez « Activer l'inventaire ».

Si « Activer l'inventaire » affiche une erreur, copiez-la : elle vient de Grist et dit quel est le format attendu.

## 5. La collecte par l'API (optionnel, 10 minutes)

1. Dans l'instance de B, créez un compte de service et sa clé (depuis un compte DSI), invitez-le en Lecteur dans B si ce n'est pas fait.
2. Dans A, vue « Probes », « Réglages » : adresse de l'instance de B et clé. Enregistrez.
3. « Lancer la collecte » : B doit sortir avec la source « Compte de service et probe ». Avant de lancer la collecte, cliquez sur **« Tester la connexion »** (vue Probes, à côté de la clé) : le message dit si l'adresse est injoignable (adresse, certificat ou CORS), si la clé est refusée, ou si la connexion est établie. Un message « n'a pas pu joindre » veut dire que le navigateur n'atteint pas l'instance : recopiez-le-moi, je bascule sur la variante serveur si c'est le CORS.
4. Dans B, retirez ou modifiez le widget existant, relancez la collecte : la fiche suit.

## 6. À me renvoyer

- Ce qui a marché et ce qui a échoué, avec le message exact de l'étape 3.3 (envoi), 4.1 (règles) ou 5.3 (API).
- Une capture de la vue « Documents » et du tiroir de B.
