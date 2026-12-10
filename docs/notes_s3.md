# TP Séance 3 — Du mock à la vraie API
## Notes et choix de conception (Livrable S3)

**Projet :** Orbitale  
**Binôme :** Arthur COURCHAY — Victor HABERT  
**Module :** M2 Web Services — CRUD en couches et validation  
**Date :** 10 décembre 2026  

---

## Bonus — Dix commandes simultanées pour trois places

Script : [`api/scripts/concurrence.mjs`](../api/scripts/concurrence.mjs) (`npm run concurrence`, API démarrée).  
Il crée un événement de 3 places, puis envoie 10 commandes d'une place en parallèle (`Promise.all`).

**Résultat obtenu :**

```text
Statuts reçus      : 201, 201, 201, 409, 409, 409, 409, 409, 409, 409
201 Created        : 3 (attendu : 3)
409 Conflict       : 7 (attendu : 7)
Places restantes   : 0 (attendu : 0)
```

**Pourquoi il n'y a pas de survente :** la réservation tient en une seule instruction SQL, qui vérifie et écrit en même temps :

```sql
UPDATE events SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity
```

Si la condition n'est plus vraie, la base ne modifie aucune ligne (`changes = 0`) et le service lève l'erreur `sold-out`, traduite en `409 Conflict`. Avec la version « je lis le nombre de places, je compare, puis j'écris », deux requêtes peuvent lire « 1 place libre » au même instant et passer toutes les deux.

**Limite honnête de l'expérience :** avec SQLite, l'adaptateur fourni sérialise déjà les transactions (`BEGIN IMMEDIATE` et une file d'attente), donc même la version naïve donnerait ici 3 × `201`. L'instruction unique devient indispensable avec PostgreSQL (S6), où plusieurs transactions s'exécutent réellement en parallèle : c'est elle qui garantit l'absence de survente, quel que soit le moteur.
