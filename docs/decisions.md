# Décisions et backlog

## Décisions (28/11/2026)

- Une seule instance, principalement celle de la DINUM. La DSI n'y a ni accès admin, ni accès à la base ou au stockage.
- Pas de clé API par défaut : la probe-widget est le capteur principal, posée sur la page d'une table souvent active.
- La probe remonte la date de dernière action (`/states` + sondage tant que la page est ouverte, `/snapshots` si stockage S3).
- Option compte de service « aveugle aux données » (invité en lecteur + règles avancées qui masquent les lignes et autorisent la lecture des règles), documentée dans le tutoriel du widget.
- Installation assistée : la probe crée les règles et envoie la fiche à la DSI ; l'owner invite le compte manuellement dans « Partager », après la création des règles.

## Idées V2

- Règles de sécurité définies côté DSI (ex. pas de widget hors liste de confiance, pas de partage public, pas de webhook externe), avec alertes affichées dans la probe quand une règle n'est pas respectée.
