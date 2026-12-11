// Bonus S5 : page lointaine en offset ou en curseur, sur 50 000 événements générés.
// Base SQLite en mémoire (le schéma de l'API, avec l'index (starts_at, id) créé en S3).
// Usage : npm run bench   (N=100000 npm run bench pour plus de lignes)
import { randomUUID } from 'node:crypto';
import { openDb } from '../src/db/index.js';

const N = Number(process.env.N ?? 50_000);
const LIMIT = 20;
const RUNS = 30;
const db = await openDb('sqlite::memory:');

// 1. Génération : N événements, plusieurs par jour (des égalités sur starts_at, départagées par id).
const t0 = performance.now();
await db.tx(async (tx) => {
  const ts = new Date().toISOString();
  for (let i = 0; i < N; i++) {
    const startsAt = new Date(Date.UTC(2027, 0, 1) + Math.floor(i / 4) * 3_600_000).toISOString();
    await tx.run(
      `INSERT INTO events (id, title, venue, starts_at, capacity, price_cents, status, created_at, updated_at)
       VALUES (?, ?, 'Bercy', ?, 100, 2500, 'published', ?, ?)`,
      [randomUUID(), `Concert ${i}`, startsAt, ts, ts],
    );
  }
});
console.log(`${N} événements générés en ${Math.round(performance.now() - t0)} ms`);

// Page lointaine : celle qui commence après la position `skip`.
const skip = N - 1_000;
const anchor = await db.get('SELECT starts_at, id FROM events ORDER BY starts_at, id LIMIT 1 OFFSET ?', [skip - 1]);

const offsetPage = () => db.all('SELECT * FROM events ORDER BY starts_at, id LIMIT ? OFFSET ?', [LIMIT, skip]);
// Curseur, forme du support : correcte, mais SQLite n'en tire qu'un parcours d'index depuis le début (SCAN).
const cursorOr = () =>
  db.all('SELECT * FROM events WHERE (starts_at > ? OR (starts_at = ? AND id > ?)) ORDER BY starts_at, id LIMIT ?', [
    anchor.starts_at,
    anchor.starts_at,
    anchor.id,
    LIMIT,
  ]);
// Curseur, comparaison de lignes (row value) : SQLite et PostgreSQL vont directement à la position (SEARCH).
const cursorRow = () =>
  db.all('SELECT * FROM events WHERE (starts_at, id) > (?, ?) ORDER BY starts_at, id LIMIT ?', [anchor.starts_at, anchor.id, LIMIT]);

// Médiane de RUNS mesures (la première exécution chauffe les caches).
async function median(fn) {
  await fn();
  const times = [];
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    await fn();
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(RUNS / 2)];
}

const ref = JSON.stringify(await offsetPage());
const same = ref === JSON.stringify(await cursorOr()) && ref === JSON.stringify(await cursorRow());
const rows = [];
for (const index of ['avec index (starts_at, id)', 'sans index']) {
  if (index === 'sans index') await db.exec('DROP INDEX idx_events_starts');
  rows.push({ index, offset: await median(offsetPage), or: await median(cursorOr), row: await median(cursorRow) });
}

const ms = (v) => `${v.toFixed(2).padStart(7)} ms`;
console.log(`\nPage de ${LIMIT} éléments après ${skip} lignes (médiane de ${RUNS} mesures) — mêmes résultats : ${same}`);
console.log('                              offset    curseur (OR)  curseur (row value)');
for (const r of rows) console.log(`${r.index.padEnd(28)} ${ms(r.offset)}  ${ms(r.or)}    ${ms(r.row)}`);
await db.close();
