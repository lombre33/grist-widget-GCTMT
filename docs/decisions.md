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

## Backlog

- Tester sur une instance réelle les points listés dans `guide-mise-en-oeuvre.md`, section 4.
- Règles personnalisées par périmètre (organisation, espace), délai de mise en conformité, message aux propriétaires, e-mail récapitulatif.
- Demandes de dérogation depuis la probe, suivi de conformité par espace.
- Plusieurs clés de comptes de service.
- Mettre à jour l'étude (colonne « collecteur central avec clé API admin » de la matrice, ligne de fin des recommandations) pour refléter l'architecture API seule.
- Intégration à GFS : voir `gfs-integration.md`.
