// Tests d'intégration HTTP sur base neuve en mémoire (S6).
// TEST_DATABASE_URL=postgres://… les rejoue sur PostgreSQL (la CI le fait aussi) : certains défauts,
// comme les octets nuls, n'existent que sur cette base.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { openDb } from '../src/db/index.js';
import { createApp } from '../src/app.js';

let db;
let server;
let base;

before(async () => {
  db = await openDb(process.env.TEST_DATABASE_URL ?? 'sqlite::memory:');
  server = createApp(db, { logDeprecatedCalls: false }).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  await db?.close();
});

async function api(method, path, body, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: res.status, headers: res.headers, json, text };
}

const eventPayload = (over = {}) => ({
  title: `Concert test ${randomUUID().slice(0, 8)}`,
  venue: 'Le Zénith, Paris',
  startsAt: '2030-05-15T20:00:00.000Z',
  capacity: 100,
  price: 2500,
  status: 'published',
  ...over,
});

const orderPayload = (eventId, over = {}) => ({
  eventId,
  quantity: 1,
  buyerEmail: 'client@orbitale.test',
  ...over,
});

test('création puis lecture d\'un événement', async () => {
  const created = await api('POST', '/v1/events', eventPayload({ title: 'Nuit Orbitale' }));
  assert.equal(created.status, 201);
  assert.ok(created.headers.get('location')?.endsWith(`/v1/events/${created.json.id}`));
  assert.ok(created.headers.get('etag'));

  const fetched = await api('GET', `/v1/events/${created.json.id}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.json.id, created.json.id);
  assert.equal(fetched.json.title, 'Nuit Orbitale');
});

test('champ inconnu refusé en 422 problem+json', async () => {
  const res = await api('POST', '/v1/events', { ...eventPayload(), soldOut: true });
  assert.equal(res.status, 422);
  assert.ok(res.headers.get('content-type')?.includes('application/problem+json'));
  assert.equal(res.json.status, 422);
});

test('If-Match périmé refusé en 412', async () => {
  const created = await api('POST', '/v1/events', eventPayload());
  const etagInitial = created.headers.get('etag');

  const ok = await api('PATCH', `/v1/events/${created.json.id}`, { capacity: 120 }, { 'If-Match': etagInitial });
  assert.equal(ok.status, 200);

  const stale = await api('PATCH', `/v1/events/${created.json.id}`, { capacity: 130 }, { 'If-Match': etagInitial });
  assert.equal(stale.status, 412);
  assert.ok(stale.headers.get('content-type')?.includes('application/problem+json'));
});

test('aucune survente avec six commandes simultanées pour trois places', async () => {
  const ev = await api('POST', '/v1/events', eventPayload({ capacity: 3 }));
  assert.equal(ev.status, 201);

  const results = await Promise.all(
    Array.from({ length: 6 }, () => api('POST', '/v1/orders', orderPayload(ev.json.id, { quantity: 1 }))),
  );

  assert.equal(results.filter((r) => r.status === 201).length, 3);
  assert.equal(results.filter((r) => r.status === 409).length, 3);
});

test('un rejeu avec Idempotency-Key ne crée pas de seconde commande', async () => {
  const ev = await api('POST', '/v1/events', eventPayload({ capacity: 5 }));
  const key = randomUUID();
  const payload = orderPayload(ev.json.id, { quantity: 2 });

  const first = await api('POST', '/v1/orders', payload, { 'Idempotency-Key': key });
  const replay = await api('POST', '/v1/orders', payload, { 'Idempotency-Key': key });

  assert.equal(first.status, 201);
  assert.equal(replay.status, 201);
  assert.equal(replay.json.id, first.json.id);

  const afterEv = await api('GET', `/v1/events/${ev.json.id}`);
  assert.equal(afterEv.json.remaining, 3);
});

test('la création d\'une commande renvoie bien ses billets', async () => {
  const ev = await api('POST', '/v1/events', eventPayload({ capacity: 10, price: 3000 }));
  const order = await api('POST', '/v1/orders', orderPayload(ev.json.id, { quantity: 2 }));

  assert.equal(order.status, 201);
  assert.equal(order.json.quantity, 2);
  assert.equal(order.json.total, 6000);
  assert.ok(Array.isArray(order.json.tickets));
  assert.equal(order.json.tickets.length, 2);
  for (const ticket of order.json.tickets) {
    assert.ok(ticket.id);
    assert.ok(typeof ticket.code === 'string' && ticket.code.length > 0);
    assert.equal(ticket.status, 'valid');
  }
});

// Régressions trouvées en revue S6 : chaque bug corrigé commence par le test qui le reproduit.

// En-têtes bruts (fetch fusionne les en-têtes répétés, ce que ne font pas tous les clients).
function rawHeaders(path) {
  return new Promise((resolve, reject) => {
    http.get(`${base}${path}`, (res) => {
      res.resume();
      const headers = [];
      for (let i = 0; i < res.rawHeaders.length; i += 2) headers.push([res.rawHeaders[i].toLowerCase(), res.rawHeaders[i + 1]]);
      resolve(headers);
    }).on('error', reject);
  });
}

test('v1 paginée : un seul en-tête Link, avec successor-version et next', async () => {
  await api('POST', '/v1/events', eventPayload());
  await api('POST', '/v1/events', eventPayload());

  const links = (await rawHeaders('/v1/events?limit=1')).filter(([name]) => name === 'link');
  assert.equal(links.length, 1, 'Postman ne lit que le dernier en-tête Link quand il y en a plusieurs');
  assert.match(links[0][1], /rel="successor-version"/);
  assert.match(links[0][1], /rel="next"/);
});

test('octet nul dans un identifiant de chemin : 404, jamais 500 (PostgreSQL refuse \\0)', async () => {
  for (const [method, path] of [
    ['GET', '/v1/events/%00'],
    ['GET', '/v2/events/a%00b'],
    ['DELETE', '/v1/events/%00'],
    ['GET', '/v1/orders/%00'],
    ['GET', '/v1/orders/%00/tickets'],
    ['GET', '/v1/tickets/%00'],
  ]) {
    const res = await api(method, path);
    assert.equal(res.status, 404, `${method} ${path}`);
    assert.ok(res.headers.get('content-type')?.includes('application/problem+json'));
  }
});
