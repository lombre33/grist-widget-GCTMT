# Pistes pour récupérer ce qu'on ne voit pas encore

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

- **La liste des personnes** (et les accès hérités des autres personnes) : aucune route ne la donne à un lecteur (`/docs`, `/workspaces`, `/orgs` `…/access` rendent seulement le compte lui-même ; `usersForViewAs` 403 ; usage 403). Seules voies : le copier-coller dans la probe (actuel), ou la piste H avec la DINUM.
- **Le temps réel strict** : sans journal d'audit, le mieux est B (collecte fréquente) + A (accès public vérifié par la console à chaque ouverture).
- **Distinguer « règles retirées » de « jamais posées »** sans lire de données : impossible côté compte ; la probe, elle, relit les règles dans le document et le dit à son prochain dépôt.

## À savoir pour la piste A

- Un document **invité et public** rend `public: false` au compte invité sur `/access` : seule la vérification anonyme est fiable.
- Un document public est lisible par n'importe qui, y compris ses lignes : la règle de la probe ne masque les données qu'au compte. La console ne doit appeler que `/api/docs/{id}`.
- Un document public mis à la corbeille ou supprimé rend 404 à l'anonyme (testé) : la console ne distingue pas les deux, la collecte si.

## Recommandation

1. **A** dans la console : un appel anonyme par document suivi, au chargement puis toutes les quelques minutes, alerte « document public ». Petit, sans droit, sans risque.
2. **B** en horaire plutôt qu'en nuit : c'est la seule façon d'avoir les disparitions et les changements d'accès vite, et ça règle le CORS sans proxy.
3. **C** dans le guide d'installation : créer le compte d'inventaire comme compte de service natif.
4. À demander à la DINUM, sans bloquer : un hébergement des pages sous `numerique.gouv.fr` (liste des personnes) ou, plus tard, le journal d'audit.

Non testé en réel : un vrai compte sur le Grist de la DINUM (tout ce qui demande une connexion), les webhooks et les comptes natifs sur l'instance DINUM, la planification GitHub Actions vers la DINUM (filtrage éventuel des adresses de GitHub).
