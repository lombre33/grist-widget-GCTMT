# Ground Control et Major Tom

Inventaire des documents Grist d'une même instance, pour une DSI : qui a accès à quoi, à quoi ressemblent les documents, quels widgets personnalisés (et quelles adresses), quelles règles d'accès avancées, quel partage public, quels invités. **Jamais la donnée.**

Le nom vient de « Grist Control to Major Tom » : la console de la DSI est **Ground Control**, la probe posée dans chaque document est **Major Tom**.

Version : **0.5 (POC)**. Licence GPL v3, charte et kit de Grist Factory.

## Le principe

```
 Compte de service de la DSI ──────────────► Ground Control (console)
 (lecteur + 2 règles : lignes masquées,        ▲   fiche par document, alertes, règles de sécurité
  règles d'accès lisibles)                     │
                                               │ POST /api/probe (clé de la probe)
 Major Tom (probe, widget en accès complet) ───┘
   · aide le propriétaire à installer le compte
   · envoie la fiche du document
   · affiche les alertes de sécurité dans le document
```

- **API seule** : la console lit chaque document avec le compte de service de la DSI. Ce compte est invité en **lecteur** et deux règles avancées lui masquent toutes les lignes, donc il voit la structure, les accès, les widgets et les règles, sans lire une donnée.
- **La probe sert à installer et à montrer** : elle crée les deux règles (propriétaire seulement), indique l'adresse à inviter dans « Partager », envoie sa propre fiche (utile pour la date de dernière action et pour les documents que le compte ne voit pas encore) et affiche au propriétaire les alertes de son document.
- **Règles de sécurité (V2, déjà amorcées)** : la DSI règle les gravités, les hôtes de widgets de confiance et les domaines internes ; la console et la probe évaluent les mêmes règles avec le même code (`shared/rules.js`).

## Essayer en deux minutes

```sh
git clone https://github.com/lombre33/grist-widget-GCTMT
cd grist-widget-GCTMT
npm run demo            # console avec 6 documents fictifs : http://localhost:8787
```

- Console : <http://localhost:8787/>, puis « Lancer la collecte ».
- Maquette (écrans cibles, V2 compris) : <http://localhost:8787/maquette/index.html>
- Probe hors de Grist : elle doit tourner dans Grist. Voir le guide, ou `npm run test:ui` pour la voir contre un faux Grist.
- Tests : `npm test` (26 essais, sans dépendance).

## Brancher sur une vraie instance

```sh
GRIST_URL=https://grist.exemple.gouv.fr \
GRIST_API_KEY=<clé du compte de service> \
PROBE_SECRET=<une longue valeur aléatoire> \
CONSOLE_TOKEN=<jeton pour ouvrir la console> \
npm start
```

Le guide pas à pas (compte de service, installation d'une probe, hébergement) : [docs/guide-mise-en-oeuvre.md](docs/guide-mise-en-oeuvre.md).

## Ce qui est dans le dépôt

| Dossier | Rôle |
| --- | --- |
| `console/` | Ground Control : serveur Node sans dépendance (`server.mjs`), collecte par l'API (`collect.mjs`), jeu de démonstration, interface (`public/`) |
| `probe/` | Major Tom : le widget Grist (`index.html`), la collecte, les règles du compte (`acl.js`) |
| `shared/` | Code commun à la console et à la probe : fiche d'un document, moteur de règles, textes, icônes, composants CSS |
| `maquette/` | Les écrans cibles, en HTML statique, avec la V2 |
| `test/` | Essais Node et essai navigateur contre un faux Grist |
| `docs/` | Étude de l'étape 1, décisions, guide de mise en œuvre, notes d'intégration à GFS |
| `kit/` | Copie partielle du kit commun de Grist Factory (voir `kit/LISEZMOI.md`) |

## Ce qui est testé, et ce qui ne l'est pas

Testé : le moteur de règles, la construction des fiches, la collecte par l'API et par la probe (contre des réponses simulées), le serveur (clé de la probe, filtrage des champs, politique), l'interface de la console et de la probe dans Chromium contre un faux Grist.

**Pas encore testé sur une vraie instance** (les cases de l'étape 2 de l'étude) : le format exact des actions qui créent les règles du compte, l'effet de la condition `rec.id > 0` sur la structure visible, la lecture des tables `_grist_*` par le compte lecteur, et les routes `usersForViewAs` et `/states` avec le jeton d'un widget. Le guide dit comment le vérifier en dix minutes.
