# Version locale (client lourd)

Option « plan Z ». Le chemin principal reste **100 % dans Grist** (probe, formulaire de dépôt, console en widget). La version locale ne le remplace pas et n'y touche pas.

C'est la même interface que la console, servie par un petit programme Node sur votre ordinateur. Elle ne passe **que par le compte de service** et l'API de Grist. Depuis votre ordinateur, il n'y a pas de blocage CORS : la clé du compte passe, alors qu'elle est refusée depuis un widget servi par GitHub Pages.

## Lancer

```sh
git clone https://github.com/lombre33/grist-widget-GCTMT
cd grist-widget-GCTMT
npm run local            # Node 20 ou plus, aucune dépendance à installer
```

Le navigateur s'ouvre sur `http://127.0.0.1:8686/#t=…`. Dans **Réglages** : l'adresse de l'instance (par exemple `https://grist.numerique.gouv.fr`) et la clé du compte de service, puis **Tester la connexion**, **Enregistrer** et **Lancer la collecte**.

Options : `npm run local -- --no-open` (n'ouvre pas le navigateur), `--port 9000`. `GRIST_URL` et `GRIST_API_KEY`, s'ils sont définis, passent avant les réglages et ne sont pas enregistrés.

## Où est la clé

- Dans votre profil, jamais dans le dépôt : `%APPDATA%\gctmt\config.json` (Windows), `~/Library/Application Support/gctmt/config.json` (macOS), `~/.config/gctmt/config.json` (Linux). Le chemin exact est affiché dans Réglages.
- Dossier en 0700, fichier en 0600 : lisible par vous seul (sous Windows, c'est la protection du profil qui joue).
- La page ne la reçoit jamais : elle n'en voit que les 4 derniers caractères. **Effacer la clé** la retire du fichier.
- Le fichier n'est pas chiffré. Prochaine étape possible : le trousseau du système (Windows DPAPI, trousseau macOS).

## Sécurité du programme local

- Il n'écoute que sur `127.0.0.1`.
- Chaque lancement tire un jeton, passé dans l'adresse puis effacé de la barre. Sans lui, aucune réponse : une autre page ouverte dans le navigateur ne peut rien demander.
- Un nom d'hôte autre que `127.0.0.1` ou `localhost` est refusé (pas de « DNS rebinding »).
- Il ne sert que l'interface (`console/public`, `shared`, `kit`), rien d'autre du disque.
- **Il ne lit jamais une table de données**, quel que soit le rôle du compte : seulement la liste d'accès, la structure, les tables `_grist_*`, les webhooks. L'essai réel le vérifie appel par appel.

## Ce que donne chaque rôle du compte

Constaté dans un vrai Grist (`test/explore-roles.mjs` puis `npm run test:local`, compte de service natif invité sur chaque document). Un « invité » de Grist est une personne ajoutée à un document : son rôle y est lecteur, éditeur ou propriétaire. C'est le cas du compte de service.

| Rôle du compte | Structure, widgets, règles | Personnes | Webhooks | Public | Ce qu'il pourrait faire de plus |
| --- | --- | --- | --- | --- | --- |
| Lecteur aveuglé (avec les deux règles de la probe) | oui | non | non | oui | rien : les données lui sont cachées |
| Lecteur | oui | non | non | oui | lire les données |
| Éditeur | oui | **oui** | non | oui | lire et modifier les données |
| Propriétaire | oui | oui | **oui** | oui | tout : droits, suppression |

« Public » se vérifie sans clé, comme un visiteur anonyme. L'écran **Compte** montre ce tableau, le nombre de documents dans chaque cas et la liste des documents où le compte a plus que le nécessaire. Les alertes « rôle du compte » et « règles du compte » restent actives (désactivables dans Règles de sécurité si un rôle plus fort est voulu).

## Ce qui est testé

- `npm test` : rangement de la clé (0600), serveur local (jeton, hôte, fichiers servis), clé jamais renvoyée, collecte par rôle sur un faux Grist, aucune donnée demandée.
- `npm run test:local` : vrai Grist (Docker, comptes de service activés), vrai compte de service natif, quatre documents (un par rôle), l'appli lancée pour de vrai et la page pilotée dans Chromium. Voir `docs/tests.md`.
- **Pas testé** : le Grist de la DINUM (rien ne peut y être essayé d'ici), Windows et macOS (rangement du fichier et ouverture du navigateur écrits mais pas lancés), un proxy d'entreprise entre l'ordinateur et Grist.
