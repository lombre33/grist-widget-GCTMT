# Décisions et backlog

## Décisions (28/11/2026)

- Une seule instance, principalement celle de la DINUM. La DSI n'y a ni accès admin, ni accès à la base ou au stockage.
- ~~Pas de clé API par défaut~~ Remplacé le 28/11 13:30 : **infra API seule**, avec un compte de service créé par la DSI (invité en lecteur + deux règles avancées). La probe sert à l'installation et à montrer les alertes à l'agent.
- La probe remonte la date de dernière action (`/states` + sondage tant que la page est ouverte, `/snapshots` si stockage S3).
- Option compte de service « aveugle aux données » (invité en lecteur + règles avancées qui masquent les lignes et autorisent la lecture des règles), documentée dans le tutoriel du widget.
- Installation assistée : la probe crée les règles et envoie la fiche à la DSI ; l'owner invite le compte manuellement dans « Partager », après la création des règles.

## Idées V2

- Règles de sécurité définies côté DSI (ex. pas de widget hors liste de confiance, pas de partage public, pas de webhook externe), avec alertes affichées dans la probe quand une règle n'est pas respectée.

## Décisions du POC V0.5 (28/11/2026)

- Noms de travail : console **Ground Control**, probe **Major Tom**.
- Un seul compte de service pour toute l'instance. La clé reste côté console ; la probe n'a qu'une clé de dépôt de fiche (`PROBE_SECRET`).
- La console et la probe évaluent les mêmes règles avec le même code (`shared/rules.js`) : même alerte des deux côtés.
- La fiche d'un document est la seule chose qui circule (`shared/fiche.js`). Le serveur écarte tout champ inconnu envoyé par une probe.
- La date de dernière action est observée (numéro d'action vu + heure), faute de date dans l'API.
- Les écrans V2 (éditeur de règles, conformité, dérogations, bandeau dans le document) sont dans la maquette ; le POC ne contient que les gravités, les hôtes de confiance, les domaines internes et le compte de la DSI.

## Console dans un Grist dédié (28/11/2026, 15:11)

Décision d'Antoine : la version DSI tourne sur un **Grist dédié**, pas sur un serveur.

- La console est un widget (`console/public/widget.html`) dans un document de la DSI. Ses données sont quatre tables : `Fiches` (une ligne par document et par source), `Politique`, `Alertes` (vues et ignorées), `Reglages` (instance, clé du compte de service, lien du formulaire).
- La collecte par l'API se fait depuis le navigateur de la personne de la DSI. Risque connu : CORS de l'instance à inventorier. Repli : la variante serveur Node, gardée.
- Les probes déposent leur fiche par un **formulaire publié** du Grist de la DSI, sans compte. Le serveur disparaît, la clé de partage du formulaire remplace `PROBE_SECRET`.
- La politique voyage dans l'adresse de la probe (paramètre `policy`) : un changement de règle demande de recopier l'adresse. Piste : une page publiée du Grist de la DSI qui sert la politique.
- Le widget crée et publie lui-même le formulaire de dépôt (`CreateViewSection` sur la vue formulaire, `_grist_Shares`, `shareRef` de la page). **Vérifié sur un vrai Grist** (voir `tests.md`). Mais la clé du lien est tirée par le serveur (table `shares` de la base d'accueil), invisible depuis le widget : la personne copie le lien via « Partager » et le colle. Une première version qui comptait remplir le lien seule était fausse.
- **Les personnes ne se lisent pas avec un compte aveugle** (essai réel à deux utilisateurs) : le compte lecteur ne se voit que lui-même dans `/access` ; un propriétaire voit tout le monde mais ne peut pas être aveuglé (`/sql` et `/download` livrent la donnée malgré les règles, même avec `FullCopies` refusé : `download` reste ouvert aux propriétaires). On garde le lecteur.
- **Solution retenue pour les personnes : la probe, cumulée avec la console.** La probe est dans le navigateur du propriétaire : (1) elle lit `/access` avec la session du propriétaire (`credentials: 'include'`), possible seulement si la probe est servie du même hôte que Grist (règle de Grist : l'origine doit avoir le même domaine de base, les ports peuvent différer) ; (2) sinon la personne colle la liste ouverte dans Grist (import manuel, date gardée). La console fusionne : elle garde sa fiche pour tout le reste et prend les personnes de la probe quand elle n'en a pas. Les alertes sur les personnes se déclenchent dès que la liste existe.
- **Règles du compte** : la règle qui masque les lignes est posée sur la ressource par défaut et sur chaque table ou colonne qui a déjà des règles (une règle de table passe avant la règle par défaut ; fuite constatée en réel).
- La probe ne lit pas les personnes du document : `usersForViewAs`, `/access` et la route du document sont refusés (403) au jeton d'un widget. Conséquences : propriétaire reconnu par `/webhooks` (réservé aux propriétaires), invitation du compte **déclarée** par la personne et confirmée par la console, alertes sur les personnes calculées côté console seulement. L'idée V2 « règles et alertes côté probe » vaut donc pour les widgets, tables, pages et règles d'accès, pas pour les personnes.
- La probe garde son état (dépôts, invitation déclarée) dans les **options du widget** (`getOption/setOption`) : `localStorage` est refusé dans les cadres de widgets de Grist. Chaque écriture ajoute une action au document ; la probe n'écrit que si l'état change.
- Date de dernière activité : l'instantané `current` de `/snapshots` donne `lastModified`, utilisé comme première observation.
- La probe ne dépose que si sa fiche a changé ou une fois par jour : chaque dépôt ajoute une ligne.

- Politique de sécurité des pages : `script-src` autorise `'unsafe-eval'` dans `widget.html` et `probe/index.html`, parce que `grist-plugin-api.js` (hébergé par Grist) appelle `eval`. Sans cela, `window.grist` n'existe pas (constaté au premier essai réel). `style-src` autorise aussi `'unsafe-inline'` (le script de Grist pose des styles en ligne). Seules ces deux pages ont l'exception, la page du serveur Node reste stricte. Piste : héberger une copie du script sans `eval`.

## Après la V0.7 (28/11)

- **Collecte du navigateur impossible depuis un autre site** : dans Grist (`trustOriginHandler`), une origine qui n'a pas le même domaine de base reçoit `Access-Control-Allow-Origin: *` sans `Authorization` ni cookie. Ni une clé de compte de service, ni la session du propriétaire ne passent depuis GitHub Pages. Parade : `console/collector.mjs` (même collecte, hors navigateur, écrit dans le document de la DSI par l'API), ou servir console et probe du même hôte que Grist. Les dépôts des probes par formulaire ne sont pas concernés.
- **Probe retirée** : règle `probe-removed` (avertissement par défaut). Une probe qui a déposé une fiche, dont la collecte la plus récente ne voit plus le widget (collecte postérieure au dernier dépôt, pour ne pas conclure trop tôt). Elle demande la collecte de la console, d'où le collecteur ; sans lui, une probe retirée reste invisible.
- **Table d'appairage** : les règles à attribut utilisateur (`_grist_ACLRules.userAttributes`, qui doit être sur la ressource par défaut) désignent une table ; la probe lit la colonne d'adresses de la lookup et la dépose dans la fiche (`attributeUsers`). Seule lecture de contenu, désactivable, annoncée dans la probe.

## V0.7 : la console côté DSI

- La fiche d'un document est organisée en un résumé (quatre tuiles : personnes, accès public, widgets, dernière modification), des onglets (Résumé, Accès, Widgets, Règles et partages, Structure) et, pour chaque alerte, une ligne « À faire ». Les règles d'accès avancées reprennent l'écran de Grist : un bloc par ressource (colonnes, table, défaut, règles spéciales), la condition, et les droits Lire / Modifier / Créer / Supprimer / Structure en vert (autorisé) ou rouge (refusé).
- La probe n'est plus un widget comme les autres : elle s'affiche « Présente », sans adresse. Son adresse (clé du formulaire, politique) n'est plus gardée dans les fiches (`probe: true`, adresse sans paramètres), et l'adresse à coller dans Grist est repliée dans la vue « Probes ».
- Le nom du document n'est pas accessible à un widget (`getDocName` rend l'identifiant, constaté en réel) : la probe propose de le saisir (option du widget), sinon la console affiche « Document sans nom (identifiant) ». La collecte par l'API le remplace.
- Liste des documents compactée (alertes en pastilles chiffrées, colonne source masquée quand la place manque).

## Tout dans Grist par défaut (29/11/2026, 18:43)

Consigne d'Antoine : tout tourne dans Grist ; ce qui tourne à côté (collecteur, écoute, serveur) n'est qu'une option pour débloquer une information de plus.

- Le chemin par défaut est probe + formulaire publié + vérification anonyme de la console. Le guide et le README le présentent en premier ; le compte d'inventaire, le collecteur, l'écoute et le serveur passent en options (guide, section 3).
- Les automations de Grist ne remplacent pas le collecteur (déclenchées par une ligne, `email` réservé aux éditions payantes, `webhook` envoie les lignes).
- La seule exécution côté serveur interne à Grist est la formule `REQUEST()` : elle permettrait la collecte avec la clé sans programme (essayé en local), si l'hébergeur l'a activée, au prix de la clé dans le document de la DSI (exception à S6, protégée par des règles). **Coupée à la DINUM** (constaté le 29/11, 19:08) : le fond est prêt et essayé (`console/public/formula-collect.js`), sans écran.
- **Rien ne s'obtient de la DINUM** (Antoine, 29/11, 19:22) : `REQUEST`, l'hébergement sous `numerique.gouv.fr`, le journal d'audit et les domaines de webhooks ne sont pas des options. À la DINUM, le compte d'inventaire ne sert que par le collecteur, hors Grist.
- **Rien hors de Grist** (Antoine, 29/11, 19:34) : le collecteur, l'écoute et le serveur sont un dernier recours (« plan Z »), pas un chemin prévu. On ne travaille que ce qui se passe dans les widgets. Antoine souhaite garder probe + appels API du compte ; or, dans le widget, la clé est bloquée à la DINUM (CORS). Vérification demandée (« Tester la connexion » dans la console) avant de décider du sort du compte.

## Backlog

- Servir la politique aux probes sans recopier l'adresse (page publiée, ou route `/api/s/` en lecture).
- Purger les anciennes lignes de `Fiches` déposées par les probes.

- Tester sur une instance réelle les points listés dans `guide-mise-en-oeuvre.md`, section 4.
- Règles personnalisées par périmètre (organisation, espace), délai de mise en conformité, message aux propriétaires, e-mail récapitulatif.
- Demandes de dérogation depuis la probe, suivi de conformité par espace.
- Plusieurs clés de comptes de service.
- Mettre à jour l'étude (colonne « collecteur central avec clé API admin » de la matrice, ligne de fin des recommandations) pour refléter l'architecture API seule.
- Intégration à GFS : voir `gfs-integration.md`.

## Correctif : import de la liste des accès (28 nov. 2026)
- Mise en page : le corps des étapes de la probe tombait dans la colonne de 28 px de la grille (texte écrasé, zone de collage minuscule). Le corps est maintenant dans un seul bloc (`.p-step-body`) ; un test de largeur garde la régression.
- Import : le visionneur JSON de Firefox copie un arbre en texte avec Ctrl+A, pas du JSON. `parseAccessImport` lit aussi ce texte (champs `email`, `access`, `parentAccess`, `isMember` seulement) et le JSON entouré de texte parasite ; l'aide conseille l'onglet « Données brutes ».

## Compte d'inventaire facultatif, date du dernier envoi en avant (29/11/2026, soir)
- Antoine : « ok pour les 3 points ». Par défaut, plus de compte d'inventaire : la probe ne propose plus « Activer l'inventaire » ni l'invitation du compte (deux gestes : ajouter le widget, « Envoyer maintenant ») ; la console n'affiche plus l'adresse de l'instance, le champ de clé, « Tester la connexion » ni « Lancer la collecte ». Le lien du formulaire suffit à régler la console.
- Le code du compte reste (plan Z) : bloc replié « Compte d'inventaire et options hors Grist » dans Réglages, case « Utiliser le compte d'inventaire » (réglage `accountMode` de `Reglages`). Coupé, l'adresse du compte reste enregistrée dans `Politique` mais sort de la politique effective, donc de l'adresse des probes (et l'empreinte de la politique change : les probes posées avant se signalent « à mettre à jour »).
- La vérification sans clé couvre aussi les documents connus seulement par leur probe : résultat dans une ligne `Fiches` de source `sans-cle` (public, niveau, 404). Un 404 ne compte plus dès qu'une fiche plus récente arrive.
- Antoine : « avoir une vue claire de la date de dernier envoi de la probe et une alerte si c'est trop vieux ». Colonne « Dernier envoi de la probe » (Documents, Probes), case et phrase en tête de la fiche du document, compteur et filtre « Envoi trop vieux ». La règle `probe-silent` devient « Dernier envoi de la probe trop vieux », gravité « à surveiller » par défaut (était « info »), même délai (`probeSilentDays`, 14 jours).
