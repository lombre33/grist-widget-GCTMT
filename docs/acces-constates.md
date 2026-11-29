# Ce qu'on peut lire, ou pas : constats sur un vrai Grist

Constaté sur l'image officielle `gristlabs/grist` (29/11/2026), avec deux utilisateurs : un propriétaire et le **compte d'inventaire**, invité en **lecteur** avec les deux règles posées par la probe. Essais rejouables : `npm run test:acl`, `npm run test:real`, `npm run test:tracking` (voir [tests.md](tests.md)).

Pas encore vérifié sur le Grist de la DINUM (version et réglages d'hébergement peuvent différer).

Pistes pour aller plus loin (webhooks, comptes natifs, accès public, collecte planifiée…) : [pistes-acces.md](pistes-acces.md).

## ✅ Accessible

**Au compte d'inventaire, par l'API :**

- la liste des organisations, espaces et documents qu'il voit, avec nom, dates de création et de modification ;
- la structure : tables, nombre de colonnes, pages ;
- les widgets personnalisés : adresse, page, niveau d'accès (aucun, lecture de la table, complet) ;
- les règles d'accès du document (grâce à la règle « voir les règles » posée pour lui) ;
- les formulaires et pages publiés par lien (sans la clé du lien) ;
- le numéro de la dernière action du document (pas sa date) ;
- **son propre rôle** dans le document (direct ou hérité de l'espace ou de l'organisation) ;
- **pourquoi un document a disparu** : à la corbeille (404 « Document is deleted »), supprimé (404 « document not found ») ou accès retiré (403).

**À la probe, dans le document :**

- la même structure, les widgets et les règles (tables `_grist_*`) ;
- le numéro de la dernière action et la date de la dernière sauvegarde ;
- les webhooks, si c'est un propriétaire qui a la page ouverte ;
- les adresses e-mail de la table d'appairage des règles (la seule colonne d'adresses, jamais les autres).

**Sans aucune clé (visiteur anonyme), depuis n'importe quel site, constaté aussi sur le Grist de la DINUM (0.9) :**

- **l'accès public et son niveau** : `GET /api/docs/{id}` rend 200 avec `access: "viewers"` ou `"editors"` ; 403 si le document n'est pas public ;
- **la suppression définitive** de n'importe quel document (404) ; la corbeille seulement pour un document public (un privé à la corbeille rend encore 403).

**Au compte d'inventaire, en plus (0.9) :**

- la **table d'appairage** des règles avancées (laquelle, sur quelle colonne) et les **adresses écrites dans les formules** des règles ;
- les **adresses de la table d'appairage**, si la probe a posé l'exception « colonne d'adresses » (les autres colonnes arrivent `CENSORED` ; aucune fuite par `records`, `data`, `csv`, `xlsx` ; `download` et `sql` refusés) ;
- le **nom affiché du propriétaire** d'un document d'espace personnel ;
- en **écoute en direct** (WebSocket avec sa clé) : l'adresse de l'auteur et l'heure de chaque changement de structure ; la fermeture immédiate à la corbeille ; un rechargement (sans auteur) après un changement de règles. Les changements de données ne lui parviennent pas.

## ❌ Non accessible

- **Les données des tables, par le compte d'inventaire** : voulu, et vérifié sur toutes les routes (`records`, `data`, `sql`, `download`, `csv`, `xlsx`).
- La liste complète des personnes, par le compte d'inventaire : un lecteur ne voit que lui-même (l'accès public, lui, se voit sans clé, voir plus haut).
- La présence (qui a le document ouvert) : réservée aux éditeurs. L'historique des actions : il faut pouvoir tout lire. L'auteur d'un changement de règles.
- La liste des personnes par le jeton d'un widget (`/access` et `/usersForViewAs` : 403).
- Les webhooks, pour un lecteur (403).
- Le vrai nom du document depuis la probe (Grist rend l'identifiant) : la personne le saisit.
- Le stockage du navigateur dans un widget : la probe garde son état dans les options du widget.
- **Un propriétaire ne peut pas être rendu aveugle** : il lit les données par le téléchargement, quelles que soient les règles.
- Depuis GitHub Pages, l'API avec une clé depuis le navigateur : Grist refuse les autres sites (CORS).
- L'instant exact où une probe est retirée : elle ne prévient pas, on le voit à la collecte suivante (ou à la seconde avec l'écoute en direct, qui voit le changement de pages).
- Le journal d'audit : il n'existe que dans l'édition payante de Grist ; la DINUM fait tourner l'édition gratuite (`core`).

## ⚠️ Conditionnel

| Quoi | À quelle condition |
|---|---|
| Liste des personnes | Lue par la probe avec la session de la personne **si la probe est servie depuis le même domaine que Grist** ; sinon, copier-coller dans la probe. |
| Collecte depuis la console (navigateur) | **Si la console est servie depuis le même domaine que Grist** ; sinon, le collecteur lancé depuis une machine (`npm run collect`). |
| Règles d'accès vues par le compte | **Seulement si la règle « voir les règles » est en place.** Sans elle, Grist renvoie une liste **vide** (pas d'erreur) : on ne peut pas distinguer « règles retirées » de « jamais posées ». La console le signale comme un compte non aveugle. |
| Document sans aucune règle | Le compte voit la règle vide par défaut : la console conclut, à juste titre, que rien ne masque les données. |
| Retrait de l'accès au document | Sans effet **si le compte hérite d'un accès par l'espace ou l'organisation** : il garde la main. |
| Webhooks | Si la probe est ouverte par un propriétaire. |
| Date de la dernière action | La probe la note quand elle voit le numéro changer ; la collecte n'a que le numéro et la date de modification. |
| Changement de droits | Visible après le cache de Grist (5 secondes). |
| Probe active | Elle ne dépose qu'à l'ouverture de sa page (au plus une fois par jour si rien ne change) et après un premier clic d'accord. Une page peu ouverte = une probe silencieuse. |

## Ce que la console détecte, et quand

| Cas | Détecté | Comment |
|---|---|---|
| Probe retirée | à la collecte suivante | la probe avait déposé, la collecte ne voit plus son widget |
| Probe désactivée (accès réduit) | à la collecte suivante | le widget est là, sans « accès complet » |
| Probe silencieuse | en continu | rien reçu depuis 14 jours (réglable) alors que le document a changé |
| Probe jamais reçue | à la collecte suivante | widget posé, aucune fiche |
| Probe à mettre à jour | au dépôt | version ancienne ou adresse d'avant le dernier changement des règles |
| Document à la corbeille / supprimé | à la collecte suivante | réponse de Grist au compte |
| Accès du compte retiré | à la collecte suivante | 403, ou une fiche de probe arrivée après la dernière vue |
| Compte éditeur ou propriétaire | à la collecte suivante | son rôle dans `/access` |
| Règles du compte retirées ou modifiées | à la collecte suivante | règles relues à chaque collecte |

« À la collecte suivante » : planifier le collecteur (par exemple toutes les heures) donne une vue presque en temps réel. Les fiches des probes, elles, s'affichent dès leur dépôt : la console relit le document toutes les 30 secondes.
