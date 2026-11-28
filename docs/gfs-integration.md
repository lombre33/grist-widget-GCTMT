# Intégration possible à GFS

Notes de la lecture du kit de GFS (`lombre33/grist-widget-gfs`, `prototype/`), pour une intégration future de Ground Control.

## Ce qui est repris dans le POC

- **Les pastilles d'état** de la fenêtre « Dépendances et sécurité » de GFS (`css/dependencies.css`) : ok, info, avertissement, grave, discret. Ground Control les reprend sous les noms `chip-ok`, `chip-info`, `chip-warn`, `chip-critical`, `chip-muted` (`shared/gc.css`), et l'état se lit toujours au mot et à l'icône, jamais à la couleur seule.
- **Filtres et lignes dépliables** : les filtres de la vue « Documents » et le tiroir d'un document suivent la même logique.
- **Hôtes de confiance** : la liste de `securite.json` de GFS (sources signées et figées) devient `trustedWidgetHosts` ; la règle « version non figée » reprend l'idée d'adresses figées (`@version`, `@commit`).

## Idées à reprendre ensuite

- Lire directement `bibliotheques/securite.json` de GFS comme source de la liste de confiance, au lieu d'une liste saisie à la main.
- Une signature ou une empreinte pour la probe elle-même : elle est un widget en accès complet, sa légitimité repose sur son hébergement.
- Afficher dans la fenêtre « Sécurité » de GFS les alertes de Ground Control pour le document ouvert (la probe fournit déjà le texte et la gravité).

## Ce qui rend l'intégration simple

- La console et la probe n'ont aucune dépendance et pas d'étape de construction, comme le kit.
- Les composants sont écrits avec `h()` du kit, sans `innerHTML` ni attribut `style`, sous une politique de sécurité stricte.
- Les textes sont bilingues avec `I18n` du kit.
