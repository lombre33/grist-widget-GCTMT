# Pistes pour récupérer ce qu'on ne voit pas encore

> **Intégré en 0.9** (29/11/2026) : vérification anonyme du public et des suppressions (console toutes les 5 minutes, probe, collecte), table d'appairage et adresses citées lues par le compte, exception « colonne d'adresses » posée par la probe, propriétaire d'un espace personnel, écoute en direct (`npm run listen`), compte de service natif (`npm run service-account`), collecte horaire. Essai réel : `npm run test:auto` (voir [tests.md](tests.md)).
>
> Constats nouveaux pendant l'intégration : un document **privé** mis à la corbeille rend encore 403 à l'anonyme (seul un 404 dit « supprimé ») ; un **changement de règles** n'arrive pas comme un message au compte en écoute : Grist recharge le document (on le note sans auteur et on relit la fiche) ; les widgets proposés par le Grist de la DINUM sont servis depuis `betagouv.github.io`, `gristgouv.github.io` et `grist-plugin.opendatateam.fr`, aucun sous `numerique.gouv.fr` : la lecture des personnes par la session reste dépendante de la DINUM.

Exploration du 29/11/2026, en partant de [acces-constates.md](acces-constates.md). Contraintes gardées : compte de service **lecteur**, **aucune donnée lue**, consignes S1 à S9.

Comment c'est vérifié :
- **Grist local** (image officielle, grist-core 1.7.22, deux utilisateurs) : `node test/explore-pistes.mjs` (réglages Docker en tête du script).
- **Code source** de Grist 1.7.22 (routes, CORS, webhooks, journal d'audit).
- **Grist de la DINUM**, seulement ce qu'une page publique montre (aucune connexion) : configuration de la page d'accueil et réponses de l'API à un visiteur anonyme, depuis le site de Grist et depuis un autre site.

## Ce que la DINUM fait tourner (lu sur sa page publique)

| Réglage | Valeur | Ce que ça change |
|---|---|---|
| Édition | `core` (gratuite), pas `enterprise` | **pas de journal d'audit** (il n'existe que dans l'édition complète) |
| Comptes de service natifs | **activés** (la route `/api/service-accounts` répond) | un compte d'inventaire sans boîte aux lettres, avec une clé qui expire |
| Applications OAuth | désactivées | pas de connexion « au nom de » pour la console |
| Création d'espaces d'équipe | ouverte à tous | la DSI peut avoir son propre espace pour la console |
| Domaine | `grist.numerique.gouv.fr`, chemins `/o/<espace>` | seule une page servie sous `*.numerique.gouv.fr` passe le CORS avec une clé |
| CORS, depuis un autre site | appels **anonymes** lisibles ; appels avec clé (`Authorization`) **bloqués** | voir piste A |

## Les pistes

| Piste | Débloque | Exige | Risque | Verdict |
|---|---|---|---|---|
| **A. Vérification anonyme de l'accès public** | **L'accès public**, depuis le navigateur, en continu : `GET /api/docs/{id}` sans clé rend 200 si le document est public, 403 sinon, 404 s'il est à la corbeille ou supprimé | rien (les identifiants viennent de la collecte) | nul : aucune clé, la console n'appelle que la fiche du document, jamais ses lignes | ✅ **à faire** |
| **B. Collecteur planifié** (GitHub Actions privé ou cron DSI, toutes les 15 min à 1 h) | les disparitions, retraits, changements de rôle et de règles « presque en temps réel » ; contourne le CORS (la clé reste côté serveur) | un dépôt privé ou une machine DSI ; la clé du compte en secret | la clé vit hors du navigateur (mieux) ; les métadonnées passent par GitHub si Actions | ✅ **à faire** (existe déjà, `docs/exemples/collecte.yml`, à passer en horaire) |
| **C. Compte de service natif Grist** | rien de nouveau à lire, mais plus de boîte aux lettres à créer ; clé qui expire ; rattaché à un agent de la DSI | rien de la DINUM (déjà activé) | moindre qu'un faux compte e-mail | ✅ **recommandé** pour l'installation |
| D. Webhooks Grist | rien d'utile | un propriétaire de chaque document ; domaine autorisé par la DINUM (`ALLOWED_WEBHOOK_DOMAINS`) | **envoie les lignes** (testé : le corps contient la donnée) ; impossible sur les tables de règles et de structure (404) | ❌ contraire à « aucune donnée lue » |
| E. Journal d'audit (flux de l'espace) | le vrai temps réel : suppression, corbeille, changement d'accès, modification, sans donnée | l'édition complète de Grist (payante) à la DINUM | faible | ❌ indisponible (DINUM en `core`) ; à demander à moyen terme |
| F. Rôle du compte sur l'espace ou l'organisation | voir tous les documents sans invitation | rien | **le compte lit les données** des documents sans règle (testé) ; la liste des personnes reste réduite à lui-même | ❌ à proscrire |
| G. Compte propriétaire | la liste des personnes | rien | **lit tout** (`download`, `sql`) | ❌ (déjà écarté) |
| H. Probe ou console servie depuis le domaine de Grist | la liste des personnes par la session de la personne ; la console avec clé dans le navigateur | un hébergement sous `*.numerique.gouv.fr`, donc la DINUM | faible | ⏸ à demander à la DINUM, pas faisable seuls |
| I. Proxy de la DSI (petit serveur qui ajoute la clé) | la console avec clé dans le navigateur | un serveur DSI exposé | la clé et l'inventaire concentrés sur un serveur à défendre | ⏸ inutile si B, plus risqué |
| J. Administrateur de l'instance (SCIM, API admin) | la liste des comptes de toute l'instance (pas qui a accès à quel document) | être administrateur DINUM | élevé | ❌ hors de portée et peu utile |
| K. Date des modifications par `/snapshots` | la date de la dernière modification | — | — | ❌ refusé au lecteur aveuglé (500 « because of access rules ») |

## Ce qui reste hors de portée

- **La liste complète des personnes** (et les accès hérités des autres personnes) : aucune route ne la donne à un lecteur (`/docs`, `/workspaces`, `/orgs` `…/access` rendent seulement le compte lui-même ; `usersForViewAs` 403 ; usage 403). Voies complètes : le copier-coller dans la probe (actuel), ou la piste H avec la DINUM. Voies partielles : voir la suite ci-dessous.
- **Le temps réel strict** : sans journal d'audit, le mieux est B (collecte fréquente) + A (accès public vérifié par la console à chaque ouverture).
- **Distinguer « règles retirées » de « jamais posées »** sans lire de données : impossible côté compte ; la probe, elle, relit les règles dans le document et le dit à son prochain dépôt.

## À savoir pour la piste A

- Un document **invité et public** rend `public: false` au compte invité sur `/access` : seule la vérification anonyme est fiable.
- Un document public est lisible par n'importe qui, y compris ses lignes : la règle de la probe ne masque les données qu'au compte. La console ne doit appeler que `/api/docs/{id}`.
- Un document public mis à la corbeille ou supprimé rend 404 à l'anonyme (testé) : la console ne distingue pas les deux, la collecte si.

## Suite : niveau du public et identification des personnes

Essais : `node test/explore-personnes.mjs` et `node test/explore-ecoute.mjs` (même Grist local).

### Accès public : lecteur ou éditeur

La fiche anonyme (`GET /api/docs/{id}` sans clé) donne le niveau : `access: "viewers"` ou `access: "editors"` (testé, et un anonyme écrit bien dans un document public en éditeur). Un document dans un **espace** rendu public rend aussi 200 et son niveau. La console peut donc afficher « public en lecture » ou « public en écriture » (bien plus grave).

### Ce que le compte apprend des personnes, sans lire de données

| Source | Ce qu'on obtient | Condition | Testé |
|---|---|---|---|
| Règle d'attribut utilisateur dans `_grist_ACLRules` | **si des permissions avancées s'appuient sur une table d'appairage, laquelle et sur quelle colonne** (`{"tableId":"Equipes","lookupColId":"Courriel","charId":"Email"}`) | règle « voir les règles » | ✅ |
| Formules des règles | **les adresses citées en dur** (`user.Email in ['chef@…', 'adjoint@…']`) | règle « voir les règles » | ✅ |
| Colonnes de la table d'appairage | noms et types des colonnes (pas les valeurs) | aucune | ✅ |
| **Exception « colonne d'adresses seulement »** posée par la probe : `+R` pour le compte sur la seule colonne (`Equipes:Courriel`) | **les adresses de la table d'appairage, à chaque collecte**, sans attendre l'ouverture de la probe ; les autres colonnes rendent `CENSORED` | la probe l'ajoute à « Activer l'inventaire » | ✅ aucune fuite par `records`, `data`, `csv`, `xlsx` (ouvert et relu), `download` 403, `sql` 403, autres tables vides |
| Document d'un **espace personnel** | le **nom affiché** du propriétaire (pas son adresse) | aucune | ✅ |
| **Écoute en direct** (WebSocket de Grist avec la clé du compte) | **qui modifie la structure, et quand, à la seconde** (adresse de l'auteur, heure, numéro d'action) ; la fermeture immédiate quand le document part à la corbeille | un programme qui reste connecté à chaque document | ✅ ; les modifications de **données** ne sont pas transmises au compte aveuglé (filtrées par Grist) |
| Présence (qui a le document ouvert) | rien | il faut être éditeur | code de Grist |
| Historique des actions | rien | il faut tout pouvoir lire | code de Grist |
| `_grist_ACLPrincipals` | rien (seulement les groupes Owners, Editors…) | — | ✅ |

Limites : la table d'appairage dit **qui les règles désignent**, pas **qui a accès** (une personne invitée peut ne pas y être, et l'inverse). L'exception demande d'adapter `planBlindRules` (aujourd'hui, une règle sur `Equipes:Courriel` serait vue comme une ressource à masquer, et la probe ajouterait un `-R` devant). L'écoute en direct garde chaque document ouvert sur le serveur de la DINUM : à réserver à quelques documents sensibles, et à leur en parler avant.

## Recommandation

1. **A** dans la console : un appel anonyme par document suivi, au chargement puis toutes les quelques minutes, alerte « document public en lecture » ou, plus grave, « en écriture ». Petit, sans droit, sans risque.
2. **B** en horaire plutôt qu'en nuit : c'est la seule façon d'avoir les disparitions et les changements d'accès vite, et ça règle le CORS sans proxy.
3. **C** dans le guide d'installation : créer le compte d'inventaire comme compte de service natif.
4. **Personnes, en partiel** : lire dans les règles (par le compte) la table d'appairage et les adresses citées, et ajouter à la probe l'exception « colonne d'adresses seulement » pour que la collecte les relise seule. Garder le copier-coller pour la liste complète.
5. À demander à la DINUM, sans bloquer : un hébergement des pages sous `numerique.gouv.fr` (liste des personnes) ou, plus tard, le journal d'audit.

Non testé en réel : un vrai compte sur le Grist de la DINUM (tout ce qui demande une connexion), les webhooks et les comptes natifs sur l'instance DINUM, la planification GitHub Actions vers la DINUM (filtrage éventuel des adresses de GitHub).
