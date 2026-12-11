# Notes S5 — Collections et versioning

Binôme : Victor HABERT, Arthur COURCHAY.

**Résultats :** `node verif/run-all.mjs s03 s04 s05` → **40/40** (17 + 11 + 12), `npm run verif:docs` 6/6, Spectral 0 erreur. Les 44 requêtes de [`docs/scenarios.http`](scenarios.http) donnent les statuts attendus, rejouées deux fois de suite sur la même base.

---

## Ce qui a été fait

| Comportement | Où | Preuve (`docs/scenarios.http`) |
|---|---|---|
| Curseur opaque (base64url de `[startsAt, id]`), `page.nextCursor`, `null` en dernière page | `src/cursor.js`, `routes/events.js` | 25, 26 |
| Tri total `starts_at, id` : aucun doublon ni trou, même avec plusieurs événements à la même heure | `services/events.js` | 25, 26 |
| En-tête `Link: <…>; rel="next"` | `routes/events.js` | 25 |
| `limit` borné 1..100, curseur illisible, `page`/`per_page` → `422` | `schemas.js` (`.strict()`) | 27, 28, 29 |
| Filtres `status`, `venue`, `from`/`to` (normalisés en UTC, `from ≤ to`), `q` | `schemas.js`, `services/events.js` | 30, 31, 32, 33 |
| `q` : `LIKE … ESCAPE '\'`, `%` et `_` sont des caractères ordinaires | `services/events.js` | 34 |
| Tri `sort=-startsAt` (condition de curseur inversée) | `services/events.js` | 30 |
| Négociation : JSON par défaut, XML sur demande, `406` problem+json sinon, `Vary: Accept`, un ETag par format | `routes/events.js`, `src/xml.js`, `etag.js` | 35, 36 |
| `/v2/events` : `name`, `price { amount, currency }`, mêmes données et même service que la v1 | `src/v2.js`, `routes/events.js` (`VERSIONS`) | 38, 40 à 44 |
| v1 dépréciée : `Deprecation`, `Sunset`, `Link rel="successor-version"` (pas sur la v2) | `middleware/deprecation.js`, `app.js` | 37, 39 |
| Contrat : v1.0 figé, v2 ajoutée, opérations v1 `deprecated: true`, rapport oasdiff commenté | `openapi-v1.0.yaml`, `openapi.yaml`, [`oasdiff.txt`](oasdiff.txt) | — |
| Bonus : mesure offset / curseur sur 50 000 événements | `api/scripts/bench.mjs` | `npm run bench` |
| Bonus : projection `fields=name,startsAt` en v2 (champ inconnu → `422`, `id` toujours inclus) | `schemas.js`, `v2.js` | — |
| Bonus : journal des appels v1 avec l'identifiant du client | `middleware/usage-log.js` | — |

---

## Offset ou curseur ?

**Avec l'offset** (`page=50&per_page=20`), la base lit et jette les 980 premières lignes avant de rendre les 20 demandées : plus la page est loin, plus c'est lent. Surtout, la page n'est définie que par sa position. Si un événement est créé ou supprimé entre deux requêtes, tout se décale d'un cran : le client voit un élément deux fois ou en saute un, sans aucun moyen de s'en apercevoir.

**Avec le curseur**, la page suivante est « ce qui vient strictement après le dernier élément vu ». Elle ne dépend pas de ce qui a changé avant ce point. La condition doit porter sur une clé de tri **totale** : `starts_at` seule ne suffit pas, car plusieurs concerts peuvent commencer à la même heure. On trie donc sur `(starts_at, id)`, l'`id` servant à départager.

Le curseur est **opaque** : le client le renvoie tel quel sans l'interpréter. On peut ainsi changer son contenu sans casser personne, et un curseur fabriqué ou abîmé donne un `422`.

Ce qu'on perd : on ne peut pas sauter directement à la page 50 ni afficher « page 3 sur 12 ». Pour un catalogue qu'on fait défiler ou qu'un client synchronise, ce n'est pas un manque.

### Mesure (`npm run bench`)

La mesure porte sur 50 000 événements et lit la page de 20 éléments qui commence après la 49 000ᵉ ligne. C'est une base SQLite en mémoire, et chaque temps est la médiane de 30 mesures :

| | offset | curseur `starts_at > ? OR (starts_at = ? AND id > ?)` | curseur `(starts_at, id) > (?, ?)` |
|---|---|---|---|
| avec l'index `(starts_at, id)` | 0,97 ms | 2,49 ms | **0,06 ms** |
| sans index | 46,50 ms | 2,50 ms | 2,18 ms |

La mesure a fait apparaître un problème inattendu. La forme du curseur donnée dans le support, avec `OR`, est correcte, mais SQLite n'en tire qu'un parcours de l'index depuis le début (`EXPLAIN QUERY PLAN` affiche `SCAN … USING INDEX`). Elle n'était donc pas plus rapide que l'offset. La comparaison de lignes `(starts_at, id) > (?, ?)` produit exactement le même résultat, mais SQLite (comme PostgreSQL) va directement à la bonne position dans l'index (`SEARCH`). Avec elle, le curseur est environ 15 fois plus rapide que l'offset, quelle que soit la profondeur de la page. Le service utilise maintenant cette forme ; les parcours complets, dans les deux sens de tri et avec des événements à la même heure, restent identiques et sans doublon.

---

## Compatible ou cassant ?

Une évolution est **compatible** si un client écrit pour l'ancien contrat continue de fonctionner sans modification :

- ajouter un champ dans une réponse, un paramètre optionnel ou une nouvelle route (`/v2/events`) ;
- ajouter un format de réponse (XML) quand JSON reste le format par défaut ;
- marquer une opération `deprecated: true` et envoyer des en-têtes `Deprecation` et `Sunset` : le client est prévenu, rien ne change pour lui.

Elle est **cassante** sinon :

- renommer ou supprimer un champ (`title` → `name`) ;
- changer le type d'un champ (`price` nombre → objet) ;
- rendre obligatoire ce qui ne l'était pas ;
- supprimer un paramètre ou en refuser un qui était accepté.

C'est pour ces changements de la v2 qu'on crée un nouveau préfixe au lieu de modifier la v1.

**Ce que dit oasdiff.** Le rapport complet et commenté est dans [`docs/oasdiff.txt`](oasdiff.txt). Il relève quatre changements sur `GET /v1/events` :

- **2 « error » : `venue` a désormais `minLength: 1` et `maxLength: 120`.** Le contrat a changé, pas le comportement : l'API refusait déjà ces valeurs depuis la S4, mais `openapi-v1.0.yaml` ne le documentait pas. C'est un écart entre le contrat et le code, que la S5 corrige. Bonne leçon : oasdiff compare des contrats, pas des serveurs, et il a mis au jour un trou de la v1.0.
- **2 « warning » : `page` et `per_page` sont supprimés.** C'est le seul vrai changement de comportement : ces paramètres donnent maintenant un `422`. Nous l'assumons, parce que la séance demande de remplacer l'offset par le curseur et qu'un `422` explicite vaut mieux qu'une pagination silencieusement fausse. Dans un vrai projet, on les aurait d'abord dépréciés (acceptés et signalés), comme oasdiff le recommande, ou retirés seulement en v2.

Tout le reste est additif (v2, filtres, XML) ou relève de la dépréciation (la v1 est annoncée, pas retirée), et oasdiff ne le signale pas.

---

## Quand éteindre la v1 ?

La date est annoncée depuis le premier jour de la v2 : `Sunset: Wed, 30 Jun 2027 00:00:00 GMT`. Les clients ont six mois pour migrer, et la date figure dans les en-têtes, dans le contrat et dans la description de l'API.

Mais une date seule ne suffit pas : il faut savoir **qui** appelle encore la v1. C'est le rôle du journal `deprecated-api-call` (bonus B3). Chaque appel à `/v1/events` y produit une ligne JSON avec le client (`X-Client-Id`, ou à défaut une empreinte hachée de l'IP et du User-Agent), la route, le statut et la durée. En comptant les clients distincts par semaine, on peut :

1. contacter ceux qui restent, avec la liste de leurs appels ;
2. éteindre à la date prévue si le compteur est à zéro, ou repousser la date (en changeant l'en-tête `Sunset`) si un client important n'a pas pu migrer ;
3. après la date, répondre `410 Gone` avec un problem+json qui pointe vers `/v2/events` pendant quelque temps, plutôt qu'un `404` qui ferait croire à une erreur de l'URL.

Côté code, l'extinction est simple : la v1 et la v2 partagent le même service et la même base, seule la couche de présentation diffère (`VERSIONS` dans `routes/events.js`). Retirer la v1 revient à supprimer une ligne dans `app.js` et l'entrée `1` de `VERSIONS`.

---

## Limites

- **Le curseur fige la position, pas les données.** Un événement modifié entre deux pages (par exemple sa date avancée) peut apparaître deux fois ou pas du tout. C'est inhérent à toute pagination sans instantané.
- **Le curseur n'est pas signé.** Un client peut décoder le base64url et fabriquer un curseur valide. Il n'obtient rien de plus qu'avec les filtres, mais un HMAC rendrait le curseur réellement opaque.
- **Le XML est une sérialisation simple** de la représentation JSON, sans schéma XSD publié.
- **La projection `fields`** ne s'applique qu'à la v2 : la v1 garde son contrat tel quel.
