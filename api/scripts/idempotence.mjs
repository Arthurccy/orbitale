// Bonus S4 : plusieurs POST /v1/orders avec la même Idempotency-Key envoyés EN MÊME TEMPS.
// Le script démarre sa propre instance de l'API (base SQLite en mémoire) et ajoute 30 ms de latence
// à chaque transaction, comme une vraie base distante : sans cette latence, la première requête
// est entièrement traitée avant que la suivante ne lise la clé, et on ne verrait jamais le cas « en cours ».
// Attendu : un seul 201 « neuf », les autres en 409 (requête déjà en cours), une seule place vendue,
// puis un rejeu (201 + Idempotent-Replayed: true) une fois la première terminée.
// Usage : npm run idempotence
import { openDb } from '../src/db/index.js';
import { createApp } from '../src/app.js';

const db = await openDb('sqlite::memory:');
const tx = db.tx.bind(db);
db.tx = (fn) => tx(async (t) => {
  await new Promise((r) => setTimeout(r, 30));
  return fn(t);
});

const server = createApp(db).listen(0);
const API = `http://localhost:${server.address().port}`;

const post = (path, body, headers = {}) =>
  fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

const ev = await (
  await post('/v1/events', {
    title: 'Idempotence simultanée',
    venue: 'Le Zénith, Paris',
    startsAt: new Date(Date.now() + 30 * 864e5).toISOString(),
    capacity: 3,
    price: 2500,
    status: 'published',
  })
).json();

const key = `simultane-${Date.now()}`;
const order = { eventId: ev.id, quantity: 1, buyerEmail: 'simultane@orbitale.test' };
const N = 5;
const responses = await Promise.all(Array.from({ length: N }, () => post('/v1/orders', order, { 'Idempotency-Key': key })));
const labels = responses.map((r) => (r.headers.get('idempotent-replayed') ? `${r.status} rejeu` : `${r.status}`));
const replay = await post('/v1/orders', order, { 'Idempotency-Key': key });
const { remaining } = await (await fetch(`${API}/v1/events/${ev.id}`)).json();

const count = (l) => labels.filter((x) => x === l).length;
console.log(`${N} requêtes simultanées : ${labels.join(', ')}`);
console.log(`201 neufs : ${count('201')} (attendu : 1) | 409 en cours : ${count('409')} (attendu : ${N - 1})`);
console.log(`Rejeu après coup        : ${replay.status}, Idempotent-Replayed: ${replay.headers.get('idempotent-replayed')}`);
console.log(`Places restantes        : ${remaining} (attendu : 2)`);
const ok = count('201') === 1 && count('409') === N - 1 && replay.headers.get('idempotent-replayed') === 'true' && remaining === 2;
console.log(ok ? 'OK : une seule commande créée.' : 'KO');

server.close();
await db.close();
process.exitCode = ok ? 0 : 1;
