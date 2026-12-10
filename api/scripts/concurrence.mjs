// Bonus S3 : la réservation résiste-t-elle aux commandes simultanées ?
// Un événement de 3 places, 10 commandes d'une place envoyées EN MÊME TEMPS.
// Usage (API démarrée) : npm run concurrence   ou   API_URL=http://localhost:8000 node scripts/concurrence.mjs
const API = (process.env.API_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const CAPACITE = 3;
const COMMANDES = 10;

const json = (method, path, body) =>
  fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const creation = await json('POST', '/v1/events', {
  title: 'Test de concurrence',
  venue: 'Salle de test',
  startsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  capacity: CAPACITE,
  price: 1000,
  status: 'published',
});
if (creation.status !== 201) {
  console.error(`Création de l'événement impossible (${creation.status}) : ${await creation.text()}`);
  process.exit(1);
}
const { id: eventId } = await creation.json();

const reponses = await Promise.all(
  Array.from({ length: COMMANDES }, (_, i) =>
    json('POST', '/v1/orders', { eventId, quantity: 1, buyerEmail: `client${i}@orbitale.test` }),
  ),
);
const statuts = reponses.map((r) => r.status);
const crees = statuts.filter((s) => s === 201).length;
const complets = statuts.filter((s) => s === 409).length;

const ev = await (await json('GET', `/v1/events/${eventId}`)).json();

console.log(`Statuts reçus      : ${statuts.join(', ')}`);
console.log(`201 Created        : ${crees} (attendu : ${CAPACITE})`);
console.log(`409 Conflict       : ${complets} (attendu : ${COMMANDES - CAPACITE})`);
console.log(`Places restantes   : ${ev.remaining} (attendu : 0)`);

const ok = crees === CAPACITE && complets === COMMANDES - CAPACITE && ev.remaining === 0;
console.log(ok ? '\nAucune survente : la réservation est atomique.' : '\nSURVENTE ou incohérence détectée !');
process.exitCode = ok ? 0 : 1;
