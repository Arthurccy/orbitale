# Orbitale — API RESTful de Billetterie & Contrôle d'Accès

Dépôt officiel du projet fil rouge **Orbitale** (M2 Web Services — Lydia KAHOUADJI).

Orbitale est une plateforme de billetterie d'événements et de spectacles conçue selon une architecture orientée services (SOA / RESTful), desservant trois types de clients :
1. **Front-office Web** (catalogue public, commande de billets)
2. **Application Mobile** (consultation de billets dématérialisés)
3. **Bornes physiques d'entrée** (contrôle d'accès et scan de QR codes)

---

## 📂 Structure du dépôt et livrables

```text
orbitale/
├── .github/workflows/ci.yml # Livrable S6 : CI (Spectral, tests SQLite + PostgreSQL, run-all, Newman, Schemathesis)
├── .spectral.yaml          # Règles de gouvernance d'API & règle maison "orbitale-pas-de-verbe"
├── docker-compose.yml      # S6 : PostgreSQL 16 + Adminer (http://localhost:8081)
├── openapi.yaml            # Contrat d'API standardisé OpenAPI 3.1.0 (source de vérité), v1 dépréciée + v2 (S5)
├── openapi-v1.0.yaml       # Livrable S5 : le contrat v1 tel que publié avant la S5, figé (base de comparaison oasdiff)
├── README.md               # Documentation générale du projet
├── api/                    # Livrable S3 : API Node.js (Express + SQLite) en trois couches
│   ├── src/routes/         #   HTTP : validation, appel du service, statut et représentation
│   ├── src/services/       #   Règles métier (aucun code HTTP)
│   ├── src/domain/         #   Erreurs métier nommées (sans statut HTTP)
│   ├── src/db/             #   Accès aux données : SQL paramétré, transactions, schema.sql
│   ├── src/schemas.js      #   Schémas Zod, reflet du contrat OpenAPI
│   ├── src/errors.js       #   Problem (RFC 9457) et gestionnaire d'erreurs central
│   ├── src/etag.js         #   ETag et requêtes conditionnelles (S4)
│   ├── src/cursor.js       #   Curseur opaque de pagination (S5)
│   ├── src/v2.js, xml.js   #   Représentation v2 et sérialisation XML (S5)
│   ├── src/middleware/     #   Validation, Idempotency-Key (S4), dépréciation et journal de la v1 (S5)
│   ├── test/api.test.js    #   Livrable S6 : tests d'intégration HTTP (node:test), base neuve à chaque exécution
│   └── scripts/            #   Bonus : concurrence (S3), même clé d'idempotence (S4), mesure offset/curseur (S5)
├── postman/                # Livrable S6 : collection de recette, exécutée par Newman
├── verif/                  # Scripts de vérification fournis (verif_s03/04/05.mjs, run-all.mjs)
└── docs/
    ├── notes_s1.md         # Livrable S1 : Réponses détaillées au TP guidé (HTTP, Cache, Erreurs, Richardson)
    ├── ressources.md       # Livrable S1 : Modèle de ressources, relations (Mermaid), endpoints & choix de design
    ├── mock.png            # Livrable S2 : Capture d'écran des tests d'exécution contre le mock Prism
    ├── swagger.png         # Livrable S2 : Le contrat affiché dans Swagger UI (servi par l'API sur /docs)
    ├── notes_s3.md         # Livrable S3 : Choix du 409 pour la suppression, autres choix, bonus
    ├── notes_s4.md         # Livrable S4 : 422 ou 409 pour une clé réutilisée, choix et limites
    ├── notes_s5.md         # Livrable S5 : offset ou curseur, compatible ou cassant, quand éteindre la v1
    ├── oasdiff.txt         # Livrable S5 : changements cassants entre openapi-v1.0.yaml et openapi.yaml, commentés
    ├── schemathesis.md     # Livrable S6 : chaque échec Schemathesis analysé (corrigé, contrat corrigé ou faux positif)
    └── scenarios.http      # Livrables S4 et S5 : une requête rejouable par comportement (REST Client)
```

---

## 🎯 Livrables par Séance

### Séance 1 — Fondamentaux REST & Styles d'API
- [📘 `docs/notes_s1.md`](docs/notes_s1.md) :
  - **Anatomie HTTP** : Décorticage des requêtes/réponses réelles (`curl -v`), version HTTP/1.1, rôle des en-têtes (`Content-Type`, `Cache-Control`, `ETag`, `X-RateLimit-Remaining`).
  - **Cache conditionnel** : Validation de `If-None-Match` renvoyant `304 Not Modified` avec corps vide ; intérêt pour la bande passante mobile et les quotas.
  - **Gestion des erreurs & RFC 9457** : Analyse comparative GitHub vs geo.api.gouv.fr, mise en évidence de l'anti-pattern `200 OK []` et réécriture standardisée `application/problem+json`.
  - **Pagination** : En-tête standard `Link` (RFC 8288) et négociation de contenu (`Accept`).
  - **Échelle de maturité de Richardson** : Analyse critique des niveaux 0 à 3 et positionnement d'Orbitale au **Niveau 2**.
- [🏛️ `docs/ressources.md`](docs/ressources.md) :
  - Modélisation des 5 ressources cœur : **Événement**, **Utilisateur**, **Commande**, **Billet**, **Scan**.
  - Diagramme Entité-Relation Mermaid avec cardinalités.
  - Tableau des endpoints `/v1/...` (méthodes, succès `200`/`201`/`204`, erreurs pertinentes `400`/`404`/`409`/`422`).
  - Défense argumentée des 3 choix clés de conception pour la soutenance (Pourquoi `PATCH` vs `PUT`, annulation sans verbe d'action, et création de la ressource `Scan` pour les bornes).

### Séance 2 — Design-First avec OpenAPI
- [📜 `openapi.yaml`](openapi.yaml) :
  - Contrat complet en **OpenAPI 3.1.0** couvrant l'ensemble des opérations du tableau S1 (Événements, Commandes dont l'annulation via `PATCH /v1/orders/{orderId}`, Billets, Scans).
  - Principe *« Lire n'est pas écrire »* : séparation stricte de la représentation lue (`Event`) et des schémas d'écriture (`EventCreate`, `EventPatch`) avec `additionalProperties: false`.
  - Champs calculés et horodatages en `readOnly: true`.
  - Montants financiers exprimés en centimes entiers (`3900` pour 39,00 €).
  - Schémas d'erreurs partagés via `$ref` vers `Problem` et `ValidationProblem` en `application/problem+json`.
  - Code de billet sécurisé validé par regex (`pattern: '^ORB-[0-9A-F]{12}$'`).
- [⚙️ `.spectral.yaml`](.spectral.yaml) :
  - Règles de style et de gouvernance d'API.
  - **Règle maison `orbitale-pas-de-verbe`** : Interdit tout segment d'URI qui commence par un verbe d'action (`/v1/createEvent`, `/v1/orders/{id}/cancel`, `/v1/get-orders`), sans faux positif sur `/v1/addresses` ou `/v1/listings`.
  - **Règle bonus `orbitale-param-id`** : Impose que tout paramètre de chemin se termine par `Id` (`eventId`, `orderId`, `ticketId`).
- [🖼️ `docs/mock.png`](docs/mock.png) :
  - Capture attestant de la simulation du serveur mock Prism sur les cas `200 OK`, `201 Created` (avec `Location`), `422 Unprocessable Entity` (rejet strict) et `404 Not Found`.
- [📖 Swagger UI](#4-lire-la-documentation-swagger-ui) (étape 5) : l'API sert la documentation interactive sur **`/docs`**, construite à partir du contrat `openapi.yaml` du dépôt (servi tel quel sur `/openapi.yaml`). Les opérations sont regroupées par tag et chaque schéma d'erreur est consultable ([`docs/swagger.png`](docs/swagger.png)). `npm run verif:docs` le vérifie.

### Séance 3 — CRUD en couches et validation
- [🧱 `api/`](api/) : la vraie API, **17/17** au script `verif/verif_s03.mjs`.
  - **Trois couches** : routes (HTTP), services (règles métier), accès aux données (SQL). Aucune règle métier dans les routes, aucun code HTTP dans les services : ils lèvent des erreurs métier (`src/domain/errors.js`) que le gestionnaire central (`src/errors.js`) traduit en statut HTTP.
  - **Validation déclarative** (Zod, `.strict()`) à l'entrée : `400` JSON illisible, `415` mauvais `Content-Type`, `422` corps contraire au contrat, avec la liste des champs fautifs.
  - **CRUD des événements** : `201` + `Location`, `PATCH` construit depuis une liste blanche de colonnes, `409` si la capacité passe sous les ventes, `DELETE` en `204`/`404`/`409`.
  - **Commandes et billets** : création dans une transaction, réservation atomique en une seule instruction SQL (`409` si complet, `422` si l'événement est inconnu ou non publié), un billet `ORB-` par place.
  - **Bonus** : annulation `PATCH /v1/orders/{orderId}` qui libère les places, et test de concurrence (10 commandes simultanées pour 3 places → 3 × `201`, 7 × `409`).
- [📝 `docs/notes_s3.md`](docs/notes_s3.md) : choix du `409` pour la suppression d'un événement vendu, alternatives écartées, résultat du test de concurrence.

### Séance 4 — Robustesse HTTP
- [🧱 `api/`](api/) : **11/11** à `verif/verif_s04.mjs`, toujours **17/17** à `verif/verif_s03.mjs`.
  - **ETag et cache conditionnel** : `ETag: "ev-<id>-v<version>"` sur `GET`, `POST` et `PATCH` d'un événement, `304` sans corps sur `If-None-Match`.
  - **Concurrence optimiste** : `PATCH` exige `If-Match` (`428` sinon), `412` avec l'ETag courant si la version est périmée, version vérifiée dans l'`UPDATE` lui-même.
  - **Idempotence** : `Idempotency-Key` sur `POST /v1/orders` (table `idempotency_keys`) : rejeu à l'identique avec `Idempotent-Replayed: true`, `422` si la clé sert à une autre commande, `400` si elle est mal formée.
  - **Annulation idempotente** : annuler une commande déjà annulée renvoie `200` sans rien changer.
  - **Bonus** : `409` si la même clé est encore en cours (`npm run idempotence`), expiration des clés après 24 h avec nettoyage, ETag faible et `304` sur la liste des événements.
- [🧪 `docs/scenarios.http`](docs/scenarios.http) : 24 requêtes rejouables, une par comportement.
- [📝 `docs/notes_s4.md`](docs/notes_s4.md) : pourquoi `422` et pas `409` pour une clé réutilisée, choix et limites.

### Séance 5 — Collections et versioning
- [🧱 `api/`](api/) : **40/40** à `node verif/run-all.mjs s03 s04 s05` (17 + 11 + 12).
  - **Pagination par curseur** : `GET /v1/events?limit=20&cursor=…` → `{ data, page: { limit, nextCursor } }` et `Link: <…>; rel="next"`. Le curseur est opaque, le tri est total (`startsAt` puis `id`) et la taille est bornée (`422` au-delà de 100). `page` et `per_page` sont retirés.
  - **Filtres et tri** : `status`, `venue`, `from`/`to` (ISO 8601, normalisés en UTC), `q` (recherche insensible à la casse, `%` et `_` traités comme des caractères ordinaires), `sort=-startsAt`.
  - **Négociation de contenu** : JSON par défaut, `Accept: application/xml` → XML, sinon `406` problem+json. `Vary: Accept` et un ETag par format.
  - **v2** : `/v2/events` expose `name` et `price { amount, currency }` sur les mêmes données que la v1. Un événement créé ou modifié dans une version est lisible dans l'autre.
  - **Dépréciation de la v1** : `Deprecation`, `Sunset: Wed, 30 Jun 2027 00:00:00 GMT`, `Link: </v2/events>; rel="successor-version"`.
  - **Bonus** : mesure offset/curseur sur 50 000 événements (`npm run bench`), projection `fields=name,startsAt` en v2, journal des appels à la v1 avec l'identifiant du client.
- [📜 `openapi-v1.0.yaml`](openapi-v1.0.yaml) (figé) et [`openapi.yaml`](openapi.yaml) (v2.0.0) ; [📄 `docs/oasdiff.txt`](docs/oasdiff.txt) : le rapport `oasdiff breaking` commenté.
- [🧪 `docs/scenarios.http`](docs/scenarios.http) : requêtes 25 à 44 pour la S5.
- [📝 `docs/notes_s5.md`](docs/notes_s5.md) : offset ou curseur (avec la mesure), compatible ou cassant, quand éteindre la v1.

### Séance 6 — Tests et intégration continue
- [⚙️ Pipeline GitHub Actions](https://github.com/Mazakushi/orbitale/actions/workflows/ci.yml) ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) : à chaque push sur `main` et chaque pull request, sur une machine neuve avec un vrai PostgreSQL 16 :
  1. lint Spectral du contrat ;
  2. tests d'intégration sur SQLite en mémoire, puis sur PostgreSQL ;
  3. `run-all.mjs s03 s04 s05` (40/40) contre l'API démarrée sur PostgreSQL ;
  4. recette Newman ;
  5. Schemathesis, avec les quatre phases (examples, coverage, fuzzing, stateful).
- **PostgreSQL** : l'adaptateur `api/src/db/index.js` choisit la base selon `DATABASE_URL` (`?` converti en `$1, $2…`, transaction sur une connexion dédiée). Même résultat aux vérifications que sur SQLite.
- [🧪 `api/test/api.test.js`](api/test/api.test.js) : 8 tests d'intégration en moins de 2 s, sans serveur lancé à côté :
  - les 6 demandés : création puis lecture, champ inconnu en `422`, `If-Match` périmé en `412`, pas de survente avec 6 commandes simultanées pour 3 places, rejeu `Idempotency-Key` sans doublon, la commande renvoie ses billets ;
  - 2 régressions trouvées en revue : un seul en-tête `Link`, octet nul dans le chemin en `404` et non `500`.
- [📮 `postman/orbitale.postman_collection.json`](postman/orbitale.postman_collection.json) : la recette fournie, plus la lecture d'un événement en v2 et la dépréciation de la v1 (9 requêtes, 11 assertions).
- [📝 `docs/schemathesis.md`](docs/schemathesis.md) : défauts trouvés et corrigés (`405` + `Allow`, octets nuls, `errors` dans la `422` d'idempotence, projection v2), faux positifs justifiés (`428`, curseur, `/v1/scans` pas encore implémenté).

---

## 🚀 Guide d'Exécution & Vérification

### 0. Démarrer l'API (S3)
Node.js 22.5 ou plus est requis (SQLite intégré via `node:sqlite`).
```bash
cd api
npm install
npm run dev            # API sur http://localhost:3000, base SQLite ./orbitale.db
```
Dans un second terminal, depuis la racine du dépôt :
```bash
node verif/verif_s03.mjs          # attendu : 17 réussi(s), 0 échec(s)
node verif/verif_s04.mjs          # attendu : 11 réussi(s), 0 échec(s)
node verif/run-all.mjs s03 s04 s05   # S3 à S5 d'un coup (ou cd api && npm run verif:all) : attendu 40/40
cd api && npm run concurrence     # bonus S3 : 10 commandes simultanées pour 3 places
npm run idempotence               # bonus S4 : 5 requêtes simultanées avec la même Idempotency-Key (n'a pas besoin de l'API démarrée)
npm run bench                     # bonus S5 : page lointaine en offset et en curseur sur 50 000 événements (base en mémoire)
```
Après une modification de `api/src/db/schema.sql`, supprimer `api/orbitale.db` (et `orbitale.db-wal`, `orbitale.db-shm` s'ils existent) pour repartir d'une base neuve.

### 1. Valider le contrat avec le linter Spectral
```bash
# Vérification complète des règles de style (0 erreur attendue)
npx --yes @stoplight/spectral-cli@6 lint openapi.yaml
```

### 2. Démarrer le serveur Mock (Prism)
Le mock Prism permet aux équipes clientes (front web et mobile) de développer immédiatement sans attendre l'implémentation finale du backend :
```bash
# Lancement du mock sur le port 4010
npx --yes @stoplight/prism-cli@5 mock openapi.yaml -p 4010
```
*Alternative avec Docker :*
```bash
docker run --rm -p 4010:4010 -v "${PWD}/openapi.yaml:/tmp/openapi.yaml" stoplight/prism:5 mock -h 0.0.0.0 -p 4010 -m false /tmp/openapi.yaml
```

### 3. Tester le Mock avec cURL

```bash
# 1. Lecture d'un événement (200 OK)
curl -i http://localhost:4010/v1/events/6f1c2b8e-4f3a-4e8b-9a51-2d7c0f9e1a23

# 2. Création valide d'un événement (201 Created + en-tête Location)
curl -i -X POST http://localhost:4010/v1/events \
  -H "Content-Type: application/json" \
  -d '{"title":"Nuit électro","venue":"Le Zénith, Paris","startsAt":"2027-03-19T20:00:00.000Z","capacity":6000,"price":3900,"currency":"EUR","status":"published"}'

# 3. Création invalide interceptée par le contrat (422 Unprocessable Entity)
curl -i -X POST http://localhost:4010/v1/events \
  -H "Content-Type: application/json" \
  -d '{"title":"x"}'

# 4. Forcer un cas d'erreur 404 (404 Not Found au format RFC 9457)
curl -i -H "Prefer: code=404" http://localhost:4010/v1/events/6f1c2b8e-4f3a-4e8b-9a51-2d7c0f9e1a23

# 5. Annuler une commande sans verbe dans l'URI (200 OK)
curl -i -X PATCH http://localhost:4010/v1/orders/a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d   -H "Content-Type: application/json" -d '{"status":"cancelled"}'

# 6. Événement complet à la commande (409 Conflict)
curl -i -X POST -H "Prefer: code=409" http://localhost:4010/v1/orders   -H "Content-Type: application/json"   -d '{"eventId":"6f1c2b8e-4f3a-4e8b-9a51-2d7c0f9e1a23","quantity":2,"buyerEmail":"alice@example.com"}'
```

### 4. Lire la documentation (Swagger UI)
Trois façons d'afficher le contrat, au choix :

1. **Servie par l'API** (recommandé, rien à installer) : démarrer l'API (`cd api && npm run dev`), puis ouvrir **http://localhost:3000/docs**. Le contrat brut est sur http://localhost:3000/openapi.yaml. Le bouton « Try it out » envoie les requêtes à l'API locale (serveur `http://localhost:3000`) ; choisir `http://localhost:4010` dans la liste « Servers » pour viser le mock Prism.
   ```bash
   cd api && npm run verif:docs   # vérifie /docs, /openapi.yaml, les tags et les erreurs en $ref
   ```
2. **Avec Docker** (commande du support, section 6) :
   ```bash
   docker run --rm -p 8080:8080 -e SWAGGER_JSON=/spec/openapi.yaml -v "${PWD}":/spec swaggerapi/swagger-ui
   # puis http://localhost:8080
   ```
3. **Dans VS Code** : extension « OpenAPI (Swagger) Editor », puis ouvrir `openapi.yaml` et lancer l'aperçu.

Swagger UI est servi en local (paquet `swagger-ui-dist`, sans CDN) et le validateur en ligne de Swagger est désactivé : le contrat ne quitte jamais la machine.

### 5. Tests, PostgreSQL et recette (S6)
```bash
cd api && npm test                # 8 tests d'intégration, base SQLite neuve en mémoire, aucun serveur à lancer
```
Sur PostgreSQL (Docker), depuis la racine du dépôt :
```bash
docker compose up -d              # PostgreSQL + Adminer (http://localhost:8081, serveur postgres, orbitale / orbitale)
cd api
TEST_DATABASE_URL=postgres://orbitale:orbitale@localhost:5432/orbitale npm test
DATABASE_URL=postgres://orbitale:orbitale@localhost:5432/orbitale npm start
```
Puis, l'API démarrée, depuis la racine du dépôt :
```bash
node verif/run-all.mjs s03 s04 s05                                   # attendu : 40/40
npx --yes newman run postman/orbitale.postman_collection.json --env-var baseUrl=http://localhost:3000
pip install schemathesis
st run openapi.yaml --url http://localhost:3000 --max-examples 50 --exclude-path /v1/scans --exclude-checks positive_data_acceptance,missing_required_header
```
Si le port 5432 est déjà pris par un PostgreSQL installé sur le poste, changer le port publié dans `docker-compose.yml` (par exemple `"55432:5432"`) et dans l'URL.

---

## 🎓 Principes d'Architecture à Défendre en Soutenance

1. **L'approche Design-First :** Le contrat est rédigé et validé collectivement avant d'écrire une seule ligne de code serveur. Le mock Prism débloque immédiatement les équipes clientes.
2. **Interface uniforme & orientation ressource :** L'URI nomme la ressource (`/v1/events`), le verbe HTTP porte l'intention. Aucune action procédurale n'apparaît dans l'URL.
3. **Le contrôle d'accès matérialisé en ressource :** Les bornes effectuent `POST /v1/scans` (création d'un événement de pointage) au lieu d'un verbe `/validateTicket`, garantissant l'audit trail, la traçabilité temporelle et la détection des fraudes.
4. **Mutation d'état via `PATCH` :** L'annulation d'une commande s'opère par `PATCH /v1/orders/{id}` avec `{"status":"cancelled"}`, évitant la surcharge et les écrasements concurrents de `PUT`.
5. **Erreurs standardisées (RFC 9457) :** Toutes les erreurs 4xx/5xx répondent en `application/problem+json` avec des propriétés exploitables par les machines (`type`, `status`) et claires pour les humains (`title`, `detail`).
