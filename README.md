# Ground Control et Major Tom

Inventaire des documents Grist d'une même instance, pour une DSI : qui a accès à quoi, à quoi ressemblent les documents, quels widgets personnalisés (et quelles adresses), quelles règles d'accès avancées, quel partage public, quels invités. **Jamais la donnée.**

Le nom vient de « Grist Control to Major Tom » : la console de la DSI est **Ground Control**, la probe posée dans chaque document est **Major Tom**.

Version : **0.9 (POC)**. Licence GPL v3, charte et kit de Grist Factory.

## Le principe : tout dans Grist

La DSI a un **document Grist à elle**. La console y vit comme un widget, ses données sont des tables de ce document, et il n'y a **aucun serveur, aucun programme, aucune clé** à garder. Ce qui tourne hors de Grist n'est qu'une option, pour débloquer une information de plus.

```
 Document Grist de la DSI                          Documents des agents
 ┌───────────────────────────────┐                 ┌─────────────────────────────┐
 │ Widget Ground Control         │                 │ Major Tom (probe, widget en │
 │  · tables : Fiches, Depots,   │◄── formulaire ──│  accès complet)             │
 │    Politique, Alertes, Regl. │    publié       │  · lit la structure, les    │
 │  · règles de sécurité         │                 │    widgets, les règles      │
 │  · vérifie sans clé, toutes   │── sans clé ────►│  · dépose sa fiche          │
 │    les 5 min : public ?       │   (anonyme)     │  · montre les alertes       │
 │    supprimé ?                 │                 │                             │
 └───────────────────────────────┘                 └─────────────────────────────┘
```

- **La probe fait la collecte.** Posée dans un document (accès complet), elle lit sa structure, ses widgets et leurs adresses, ses règles d'accès, ses partages et son niveau d'accès public, jamais les données, et **dépose sa fiche dans un formulaire publié du document de la DSI**. Elle montre au propriétaire les alertes de son document. Le propriétaire n'a que deux gestes : ajouter le widget, puis « Envoyer maintenant » (aucune règle posée, personne à inviter).
- **La console vérifie seule.** Tant qu'elle est ouverte, elle demande toutes les 5 minutes, sans clé, comme un visiteur anonyme, si chaque document connu est public (en lecture ou en écriture) ou supprimé.
- **La date du dernier envoi de chaque probe** est affichée partout (vues Documents et Probes, fiche du document) : c'est la date des informations montrées. Au-delà du délai réglé (14 jours par défaut), elle passe en orange et l'alerte « Dernier envoi de la probe trop vieux » s'affiche.
- **Règles de sécurité** : la DSI règle les gravités, les hôtes de widgets de confiance et les domaines internes. La console et la probe évaluent les mêmes règles avec le même code (`shared/rules.js`). La probe reçoit la politique dans son adresse.
- **Options** (voir le [guide](docs/guide-mise-en-oeuvre.md), section 3) : un compte d'inventaire invité en lecteur et aveuglé par deux règles, pour voir aussi les documents sans probe. Coupé par défaut, il s'allume dans un bloc replié des Réglages ; la console n'affiche alors ni champ de clé ni bouton de collecte. À la DINUM, seulement hors de Grist, par un collecteur planifié (la formule `REQUEST()`, qui le ferait dans Grist, y est coupée). Plus une écoute en direct et une console avec son propre serveur, toutes deux hors de Grist.

## Version locale (option)

`npm run local` lance la même console sur votre ordinateur, **seulement avec le compte de service** (pas de blocage CORS en local). La clé reste dans votre profil, jamais dans le dépôt. Ce que voit le compte selon son rôle (lecteur aveuglé, lecteur, éditeur, propriétaire) : [docs/version-locale.md](docs/version-locale.md).

## Essayer en deux minutes

```sh
git clone https://github.com/lombre33/grist-widget-GCTMT
cd grist-widget-GCTMT
npm run demo            # console de démonstration : http://localhost:8787
```

- Maquette (écrans cibles, V2 compris) : <http://localhost:8787/maquette/index.html>
- Console dans Grist : publiez le dépôt sur GitHub Pages, puis suivez le [guide](docs/guide-mise-en-oeuvre.md). L'adresse du widget est `…/console/public/widget.html`, celle de la probe `…/probe/index.html`.
- Tests : `npm test` (sans dépendance) ; `npm run test:ui` rejoue la console et la probe dans Chromium contre un faux Grist (demande Playwright et `npm run demo` lancé) ; `npm run test:real` joue le scénario complet dans un **vrai Grist** (Docker) et `npm run collect` lance la collecte hors navigateur (voir le guide) ; `npm run test:acl` vérifie avec deux utilisateurs que le compte d'inventaire ne lit aucune donnée : voir `docs/tests.md`.

## Ce qui est dans le dépôt

| Dossier | Rôle |
| --- | --- |
| `console/` | Ground Control : interface (`public/`, `widget.html` pour Grist, `index.html` pour le serveur), collecte par l'API (`collect.mjs`), jeu de démonstration, serveur Node optionnel (`server.mjs`) |
| `local/` | Version locale (client lourd, option) : serveur sur 127.0.0.1, clé dans le profil (`store.mjs`) |
| `probe/` | Major Tom : le widget Grist (`index.html`), la collecte, les règles du compte (`acl.js`) |
| `shared/` | Code commun à la console et à la probe : fiche d'un document, moteur de règles, textes, icônes, composants CSS |
| `maquette/` | Les écrans cibles, en HTML statique, avec la V2 |
| `test/` | Essais Node et essai navigateur contre un faux Grist |
| `docs/` | Étude de l'étape 1, décisions, guide de mise en œuvre, notes d'intégration à GFS |
| `kit/` | Copie partielle du kit commun de Grist Factory (voir `kit/LISEZMOI.md`) |

## Ce qui est testé, et ce qui ne l'est pas

Testé en essais Node : le moteur de règles, la construction des fiches, la collecte par l'API et par la probe (réponses simulées), la console dans un faux document Grist, le serveur Node. Testé dans Chromium contre un faux Grist : les écrans de la console et de la probe.

**Testé dans un vrai Grist** (image Docker `gristlabs/grist`, vrai `grist-plugin-api.js`, `npm run test:real`) : chargement des deux widgets (politique de sécurité des pages), création des tables, création et publication du formulaire par le widget, dépôt de la fiche par la probe dans le Grist de la DSI (`POST /api/s/{clé}/tables/Depots/records`, l'écriture dans `Fiches` avec ce lien étant refusée), fiche sans aucune donnée, création des deux règles du compte (`rec.id > 0` accepté par Grist), collecte par l'API depuis le navigateur (CORS ouvert sur cette instance) et la probe listée dans la console.

**Ce qui remonte tout seul (0.9, `npm run test:auto`)**. Dans Grist : l'accès public (lecture ou écriture) et les suppressions, vus sans clé par la console toutes les 5 minutes ; la fiche de chaque document à chaque ouverture de sa probe. En option, avec le compte d'inventaire : la table d'appairage et les adresses citées dans les règles relues par le compte, et l'écoute en direct hors Grist (`npm run listen`), qui voit à la seconde qui change la structure. La collecte par formule `REQUEST()` est prête côté fond et essayée dans un vrai widget (`node test/real-formula.mjs`), sans écran : `REQUEST` est coupée sur le Grist de la DINUM. Voir [docs/pistes-acces.md](docs/pistes-acces.md).

**Testé avec deux utilisateurs** (`npm run test:acl`) : le compte invité en lecteur ne lit aucune donnée (records, sql, download, csv, xlsx) mais lit la structure ; un document qui a déjà des règles de table fuyait, c'est corrigé. **Les personnes** ne sont pas lisibles par ce compte (limite de Grist) : la probe les lit avec la session du propriétaire, ou la personne les importe (voir le guide).

**Pas encore vérifié** : le comportement d'une instance dont le CORS est fermé, un Grist hébergé (docs.getgrist.com ou instance DINUM : versions et réglages peuvent différer). Le bouton « Tester la connexion » de la console dit lequel de ces cas bloque.

## Niveau d'accès demandé

Les deux widgets demandent l'accès **complet** au document où ils sont posés.

- **Console** : elle crée ses tables (`Fiches`, `Depots`, `Politique`, `Alertes`, `Reglages`), y écrit les fiches et vos réglages, crée et publie le formulaire de dépôt. Elle ne lit aucun autre document par ce widget : seulement la fiche publique de chaque document (appel anonyme), et, en option, l'API avec la clé du compte d'inventaire.
- **Probe** : elle lit la structure du document (tables `_grist_*` : pages, widgets, règles, partages), jamais les tables de données, sauf la colonne d'adresses d'une table d'appairage des règles (désactivable). Elle écrit les deux règles du compte d'inventaire (au clic d'un propriétaire, seulement si la DSI a allumé ce compte) et ses propres options de widget (dernier numéro d'action vu, dernière fiche envoyée, nom saisi).

## Adresses que les widgets appellent

- `https://docs.getgrist.com/grist-plugin-api.js` · script · le script d'API des widgets de Grist · non
- serveur Grist de la personne · connect · probe : la structure du document par son jeton (`/access`, `/webhooks`, `/states`, `/snapshots`) · non
- Grist de la DSI · connect · probe : dépôt de la fiche dans le formulaire publié (`/api/s/{clé}/tables/Depots/records`) · oui, après un geste (premier « Envoyer maintenant »)
- instance à inventorier · connect · console : fiche publique de chaque document, sans clé ni cookie (public ? supprimé ?) ; en option, collecte par l'API avec la clé du compte d'inventaire · non (aucune donnée lue)

Les pages ouvrent `connect-src 'self' https:` : l'hôte Grist de la personne et celui de la DSI ne sont pas connus d'avance. Limite : toute adresse `https` est alors joignable. Aucune bibliothèque externe n'est chargée.

## Stockage

`localStorage` garde la langue et le thème choisis (`gc_lang`, `gc_theme`) et, pour la probe, l'adresse de configuration collée à la main (`gc_probe_cfg`) ; quand les options du widget sont refusées, la probe y garde aussi son état. Chaque accès est sous `try/catch` et les widgets marchent sans. La clé du compte de service n'est gardée nulle part (mémoire de la page seulement).

## Sécurité

Consignes suivies : celles des widgets de Grist Factory (règles S1 à S9). Failles : voir [SECURITY.md](SECURITY.md), jamais d'issue publique.

- S1 · tenue · politique de sécurité dans chaque page (`<meta http-equiv="Content-Security-Policy">`)
- S2 · tenue · `default-src 'none'`, `object-src`, `base-uri`, `form-action` à `'none'`
- S3 · tenue, avec l'exception dite · `connect-src 'self' https:` (serveur Grist de la personne), `img-src`, `font-src` sur `'self'`, `frame-src` et `worker-src` à `'none'`
- S4 · tenue · `script-src 'self' 'unsafe-eval'` et le script d'API de Grist par son adresse entière ; `style-src 'unsafe-inline'` pour les styles que pose ce script
- S5 · tenue · aucune bibliothèque externe ; le kit de Grist Factory est copié dans `kit/`
- S6 · tenue · aucune donnée envoyée à un service tiers ; la fiche ne part vers le Grist de la DSI qu'après un premier geste ; aucun secret dans le dépôt ni dans les documents
- S7 · tenue · `.github/dependabot.yml` (aucune dépendance npm aujourd'hui)
- S8 · non tenue · le relais des appels bloqués ne sert qu'aux apps hébergées dans GFS
- S9 · tenue · `SECURITY.md` à la racine

**Vérifié dans un vrai Grist** (Docker, `npm run test:real`, Chromium) : les deux pages démarrent avec cette politique (seul ajout pendant l'essai : l'origine `http://localhost` du Grist d'essai dans `connect-src`) ; le lien du formulaire écrit dans `Depots` et se voit refuser `Fiches` (403) ; un ancien formulaire sur `Fiches` est dépublié par la console (200 puis 403) ; la clé n'est pas écrite dans `Reglages`. **Pas vérifié** : la page servie par GitHub Pages avec le vrai script de `docs.getgrist.com`, Firefox, l'instance de la DINUM.
