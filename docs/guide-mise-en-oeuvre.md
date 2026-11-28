# Guide de mise en œuvre

Ce guide va de la DSI (une fois pour toute l'instance) jusqu'au propriétaire d'un document (une fois par document).

## 1. Côté DSI, une seule fois

### Le compte de service

1. Dans Grist, créez un compte de service (par exemple `inventaire@dsi.gouv.fr`) et sa clé API. Un compte de service appartient à son créateur : faites-le depuis un compte DSI, pas depuis le compte d'un agent.
2. Gardez la clé : elle va dans `GRIST_API_KEY` de la console. **Elle n'est jamais donnée aux agents.**

### La console

```sh
GRIST_URL=https://grist.exemple.gouv.fr \
GRIST_API_KEY=<clé du compte de service> \
PROBE_SECRET=<longue valeur aléatoire> \
CONSOLE_TOKEN=<jeton pour ouvrir l'interface> \
DATA_DIR=/var/lib/ground-control \
npm start
```

| Variable | Rôle |
| --- | --- |
| `GRIST_URL`, `GRIST_API_KEY` | L'instance et la clé du compte de service. Sans elles, la console ne collecte pas (la probe fonctionne quand même). |
| `PROBE_SECRET` | La clé que les probes présentent pour envoyer leur fiche. Obligatoire. |
| `CONSOLE_TOKEN` | Si défini, l'interface exige `Authorization: Bearer …`. À mettre derrière votre authentification habituelle (proxy, SSO). |
| `DEMO=1` | Jeu de démonstration, sans instance. |
| `DATA_DIR`, `PORT` | Où la console garde son état (`state.json`, `policy.json`) et son port (8787). |

Mettez la console en **HTTPS** : la probe refuse une console en `http://` (sauf `localhost`).

### Les règles de sécurité

Dans Ground Control, ouvrez « Règles de sécurité » :

- **Adresse du compte de la DSI** : la même que le compte de service. La probe la propose aux propriétaires, et la règle « invité externe » ne la signale pas.
- **Hôtes de widgets de confiance** : un hôte par ligne, `.exemple.fr` couvre les sous-domaines.
- **Domaines internes** : les adresses hors de ces domaines sont des invités externes.
- Gravité et activation de chaque règle.

Les probes lisent cette politique à chaque ouverture : un changement s'applique partout sans rien réinstaller.

### Héberger la probe

La probe est un dossier statique (`probe/`, avec `shared/` et `kit/`, tout est dans le dépôt). Publiez le dépôt sur GitHub Pages (Settings, Pages, branche `main`, dossier racine) ou sur votre hébergement statique : l'adresse est `https://<compte>.github.io/<dépôt>/probe/index.html`. Un dépôt privé n'a Pages que sur certaines offres GitHub, et la page n'est alors pas lisible par Grist : le dépôt doit être public, ou la probe copiée sur un hébergement accessible. Le script `grist-plugin-api.js` vient de `https://docs.getgrist.com` : si votre instance interdit ce domaine, hébergez-en une copie et changez la balise `<script>` de `probe/index.html`.

L'adresse à donner aux agents :

```
https://<hébergement>/probe/index.html?console=https://<console>&key=<PROBE_SECRET>
```

La clé de la probe n'ouvre qu'une chose : envoyer une fiche (structure, sans donnée) et lire la politique. Elle est visible de qui peut lire la configuration du widget, comme n'importe quelle adresse de widget : ne la réutilisez pas ailleurs, et changez-la si elle fuit.

## 2. Côté propriétaire du document

1. Ajoutez un **widget personnalisé** sur une page de table souvent active (la probe date la dernière action quand la page est ouverte). Collez l'adresse reçue de la DSI, choisissez l'accès **complet**.
2. Onglet **Installation**, étape 1 : cliquez sur **Activer l'inventaire**. La probe crée deux règles avancées pour le compte d'inventaire : ses lignes sont masquées, et il peut voir les règles d'accès.
3. Étape 2 : copiez l'adresse du compte, ouvrez **Partager** et invitez-la en **Lecteur**. L'invitation n'est proposée qu'après l'étape 1 : tant que les règles n'existent pas, le compte verrait les données.
4. La probe détecte l'invitation, affiche « Inventaire actif » et envoie la fiche à la DSI.

Un éditeur qui ouvre la probe voit une collecte partielle : la liste des personnes et les règles d'accès sont réservées aux propriétaires.

## 3. Ce que la DSI voit, et ne voit pas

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

## 4. Vérifier sur une instance de test (dix minutes)

Ces points n'ont été essayés que contre des réponses simulées. Dans un document de test, avec la probe posée :

1. Cliquez sur **Activer l'inventaire**, puis ouvrez « Règles d'accès » de Grist : deux règles au mémo « Ground Control : compte d'inventaire » doivent exister, la première **avant** la règle par défaut.
2. Invitez le compte en lecteur, ouvrez le document avec lui (ou « Voir en tant que ») : les tables doivent apparaître **vides**, avec leurs colonnes. Si les tables disparaissent ou si les lignes restent lisibles, la condition `rec.id > 0` est à revoir (`probe/acl.js`, `ruleFormulas`).
3. Dans la console, « Lancer la collecte » : le document doit sortir avec ses widgets (adresses), ses règles et ses personnes.
4. Si « Activer l'inventaire » échoue, le message d'erreur de Grist s'affiche dans la probe : le format des actions est dans `planBlindRules`.

## 5. Dernière action

L'API ne donne qu'un numéro d'action, sans date. La probe garde le dernier numéro vu et l'heure à laquelle il est apparu (dans le navigateur de la personne qui ouvre la page) ; la console fait pareil à chaque collecte. La précision est celle de la fréquence d'ouverture ou de collecte. Les actions de la probe elle-même (création des règles) ne comptent pas.

## 6. Option : partager la clé d'un compte de service

Si une équipe préfère ne pas inviter le compte dans « Partager », elle peut créer son propre compte de service, l'inviter en lecteur avec les mêmes deux règles, et donner sa clé à la console (une clé par équipe). Le POC lit une seule clé ; plusieurs clés demandent une petite extension de `console/collect.mjs`. À éviter par défaut : une clé qui circule est un secret de plus à garder.
