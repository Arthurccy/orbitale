// Test de concurrence : 10 commandes simultanées sur un événement de 3 places.
const baseUrl = (process.env.API_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const capacity = 3;
const totalOrders = 10;

function apiFetch(method, path, body) {
  return fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

const createRes = await apiFetch('POST', '/v1/events', {
  title: 'Test de concurrence',
  venue: 'Salle de test',
  startsAt: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
  capacity,
  price: 1000,
  status: 'published',
});

if (createRes.status !== 201) {
  console.error(`Échec création événement (${createRes.status}) :`, await createRes.text());
  process.exit(1);
}

const { id: eventId } = await createRes.json();

const requests = [];
for (let i = 0; i < totalOrders; i++) {
  requests.push(
    apiFetch('POST', '/v1/orders', {
      eventId,
      quantity: 1,
      buyerEmail: `client${i}@orbitale.test`,
    }),
  );
}

const responses = await Promise.all(requests);
const statuses = responses.map((r) => r.status);
const created = statuses.filter((s) => s === 201).length;
const conflicts = statuses.filter((s) => s === 409).length;

const eventRes = await apiFetch('GET', `/v1/events/${eventId}`);
const ev = await eventRes.json();

console.log('Statuts :', statuses.join(', '));
console.log(`201 : ${created}/${capacity} | 409 : ${conflicts}/${totalOrders - capacity} | Restantes : ${ev.remaining}`);

if (created === capacity && conflicts === totalOrders - capacity && ev.remaining === 0) {
  console.log('OK : pas de survente.');
} else {
  console.error('KO : incohérence détectée.');
  process.exit(1);
}
