# Ground Control et Major Tom

Inventaire des documents Grist d'une même instance, pour une DSI : qui a accès à quoi, à quoi ressemblent les documents, quels widgets personnalisés (et quelles adresses), quelles règles d'accès avancées, quel partage public, quels invités. **Jamais la donnée.**

Le nom vient de « Grist Control to Major Tom » : la console de la DSI est **Ground Control**, la probe posée dans chaque document est **Major Tom**.

Version : **0.5 (POC)**. Licence GPL v3, charte et kit de Grist Factory.

## Le principe

La DSI a un **Grist dédié** (un document à elle). La console y vit comme un widget, ses données sont des tables de ce document, et il n'y a aucun serveur à héberger.

```
 Document Grist de la DSI                          Documents des agents
 ┌───────────────────────────────┐                 ┌─────────────────────────────┐
 │ Widget Ground Control         │  API + clé du   │ Major Tom (probe, widget en │
 │  · tables : Fiches, Politique,│◄─ compte de ────│  accès complet)             │
 │    Alertes, Reglages          │   service       │  · crée les 2 règles du     │
 │  · collecte par l'API         │                 │    compte, aide à l'inviter │
 │  · règles de sécurité         │◄── formulaire ──│  · dépose sa fiche          │
 └───────────────────────────────┘    publié       │  · montre les alertes       │
                                                   └─────────────────────────────┘
```

- **Console = widget dans le Grist de la DSI.** Elle lit chaque document avec le compte de service de la DSI (invité en **lecteur**, avec deux règles avancées qui lui masquent toutes les lignes) : elle voit la structure, les accès, les widgets et les règles, jamais une donnée.
- **La probe sert à installer et à montrer.** Elle crée les deux règles (propriétaire seulement), donne l'adresse à inviter dans « Partager », **dépose sa fiche dans un formulaire publié du Grist de la DSI** et affiche au propriétaire les alertes de son document.
- **Règles de sécurité** : la DSI règle les gravités, les hôtes de widgets de confiance et les domaines internes. La console et la probe évaluent les mêmes règles avec le même code (`shared/rules.js`). La probe reçoit la politique dans son adresse.
- Il existe aussi une variante avec un petit serveur Node (`npm start`), utile pour essayer et pour une console hors de Grist. Les deux partagent la même interface.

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
| `probe/` | Major Tom : le widget Grist (`index.html`), la collecte, les règles du compte (`acl.js`) |
| `shared/` | Code commun à la console et à la probe : fiche d'un document, moteur de règles, textes, icônes, composants CSS |
| `maquette/` | Les écrans cibles, en HTML statique, avec la V2 |
| `test/` | Essais Node et essai navigateur contre un faux Grist |
| `docs/` | Étude de l'étape 1, décisions, guide de mise en œuvre, notes d'intégration à GFS |
| `kit/` | Copie partielle du kit commun de Grist Factory (voir `kit/LISEZMOI.md`) |

## Ce qui est testé, et ce qui ne l'est pas

Testé en essais Node : le moteur de règles, la construction des fiches, la collecte par l'API et par la probe (réponses simulées), la console dans un faux document Grist, le serveur Node. Testé dans Chromium contre un faux Grist : les écrans de la console et de la probe.

**Testé dans un vrai Grist** (image Docker `gristlabs/grist`, vrai `grist-plugin-api.js`, `npm run test:real`) : chargement des deux widgets (politique de sécurité des pages), création des tables, création et publication du formulaire par le widget, dépôt de la fiche par la probe dans le Grist de la DSI (`POST /api/s/{clé}/tables/Fiches/records`), fiche sans aucune donnée, création des deux règles du compte (`rec.id > 0` accepté par Grist), collecte par l'API depuis le navigateur (CORS ouvert sur cette instance) et la probe listée dans la console.

**Testé avec deux utilisateurs** (`npm run test:acl`) : le compte invité en lecteur ne lit aucune donnée (records, sql, download, csv, xlsx) mais lit la structure ; un document qui a déjà des règles de table fuyait, c'est corrigé. **Les personnes** ne sont pas lisibles par ce compte (limite de Grist) : la probe les lit avec la session du propriétaire, ou la personne les importe (voir le guide).

**Pas encore vérifié** : le comportement d'une instance dont le CORS est fermé, un Grist hébergé (docs.getgrist.com ou instance DINUM : versions et réglages peuvent différer). Le bouton « Tester la connexion » de la console dit lequel de ces cas bloque.
