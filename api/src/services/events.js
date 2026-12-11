// Couche service : les règles métier des événements, sans rien savoir d'Express ni de HTTP.
import { randomUUID } from 'node:crypto';
import {
  notFound,
  capacityBelowSold,
  eventHasOrders,
  invalidStatusTransition,
  startsInPast,
  versionMismatch,
} from '../domain/errors.js';

const now = () => new Date().toISOString();
const toUtc = (iso) => new Date(iso).toISOString();
const isPast = (iso) => new Date(iso) <= new Date();
// Recherche LIKE : % et _ sont des jokers SQL, et \ notre caractère d'échappement ; on les neutralise.
const escapeLike = (text) => text.replace(/[\\%_]/g, '\\$&');

// Représentation exposée par l'API (contrat) ≠ ligne en base (snake_case, colonnes internes)
export function toEvent(ev) {
  return {
    id: ev.id,
    title: ev.title,
    description: ev.description ?? null,
    venue: ev.venue,
    startsAt: ev.starts_at,
    capacity: ev.capacity,
    remaining: ev.capacity - ev.sold,
    price: ev.price_cents,
    currency: ev.currency,
    status: ev.status,
    createdAt: ev.created_at,
    updatedAt: ev.updated_at,
  };
}

// Correspondance champ API -> colonne SQL autorisée pour le PATCH (liste blanche).
// Le SQL du PATCH n'est construit QU'À PARTIR de cette table, jamais à partir des clés reçues.
const PATCH_COLUMNS = {
  title: 'title',
  description: 'description',
  venue: 'venue',
  startsAt: 'starts_at',
  capacity: 'capacity',
  price: 'price_cents',
  currency: 'currency',
  status: 'status',
};

// Normalisations appliquées avant écriture
const NORMALISE = { startsAt: toUtc };

// Cycle de vie d'un événement : transitions de statut autorisées.
// « cancelled » est définitif : un événement annulé ne se remet pas en vente.
const TRANSITIONS = {
  draft: ['published', 'cancelled'],
  published: ['draft', 'cancelled'],
  cancelled: [],
};

function checkTransition(current, to) {
  if (to === current.status) return;
  if (!TRANSITIONS[current.status].includes(to)) {
    throw invalidStatusTransition(current.status, to, current.status === 'cancelled' ? 'un événement annulé est définitif' : '');
  }
  if (current.status === 'published' && to === 'draft' && current.sold > 0) {
    throw invalidStatusTransition(current.status, to, 'des billets ont déjà été vendus');
  }
}

const findEvent = async (db, id) => {
  const ev = await db.get('SELECT * FROM events WHERE id = ?', [id]);
  if (!ev) throw notFound('Événement');
  return ev;
};

export function eventsService(db) {
  return {
    // Une page de la liste, triée par (starts_at, id) : tri total, deux événements à la même heure
    // sont départagés par leur identifiant. On lit limit + 1 lignes pour savoir s'il reste une page.
    // sort = '-startsAt' : ordre décroissant, et la condition du curseur s'inverse (« strictement avant »).
    async list({ status, venue, from, to, q, sort = 'startsAt', limit = 20, cursor } = {}) {
      // Filtres optionnels : fragments SQL fixes, valeurs toujours passées en paramètres.
      const where = [];
      const params = [];
      if (status) {
        where.push('status = ?');
        params.push(status);
      }
      if (venue) {
        where.push('venue = ?');
        params.push(venue);
      }
      // from / to : dates déjà normalisées en UTC par la validation, comparables à starts_at.
      if (from) {
        where.push('starts_at >= ?');
        params.push(from);
      }
      if (to) {
        where.push('starts_at <= ?');
        params.push(to);
      }
      // Recherche insensible à la casse dans le titre (LOWER des deux côtés : SQLite et PostgreSQL).
      if (q) {
        where.push("LOWER(title) LIKE ? ESCAPE '\\'");
        params.push(`%${escapeLike(q.toLowerCase())}%`);
      }
      // Curseur : uniquement les lignes situées strictement après (startsAt, id) du dernier élément vu,
      // dans le sens du tri. Comparaison de lignes (row value), équivalente à
      // « starts_at > ? OR (starts_at = ? AND id > ?) » mais que SQLite et PostgreSQL résolvent
      // en allant directement à la position dans l'index (starts_at, id) : voir npm run bench.
      const desc = sort === '-startsAt';
      if (cursor) {
        where.push(`(starts_at, id) ${desc ? '<' : '>'} (?, ?)`);
        params.push(cursor.startsAt, cursor.id);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const order = desc ? 'starts_at DESC, id DESC' : 'starts_at, id';
      const rows = await db.all(`SELECT * FROM events ${clause} ORDER BY ${order} LIMIT ?`, [...params, limit + 1]);
      return { items: rows.slice(0, limit), hasMore: rows.length > limit };
    },

    async get(id) {
      return findEvent(db, id);
    },

    async create(input) {
      if (isPast(input.startsAt)) throw startsInPast();
      const id = randomUUID();
      const ts = now();
      await db.run(
        `INSERT INTO events (id, title, description, venue, starts_at, capacity, price_cents, currency, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.title,
          input.description ?? null,
          input.venue,
          toUtc(input.startsAt),
          input.capacity,
          input.price,
          input.currency ?? 'EUR',
          input.status ?? 'draft',
          ts,
          ts,
        ],
      );
      return findEvent(db, id);
    },

    // Modification partielle, dans une transaction : l'annulation d'un événement annule aussi
    // ses commandes et ses billets, en tout ou rien.
    // expectedVersion : version lue par le client (null = n'importe laquelle, cas de « If-Match: * »).
    async update(id, patch, { expectedVersion = null } = {}) {
      return db.tx(async (tx) => {
        const current = await findEvent(tx, id);
        const version = expectedVersion ?? current.version;
        if (current.version !== version) throw versionMismatch(current);

        if (patch.status !== undefined) checkTransition(current, patch.status);
        if (patch.startsAt !== undefined && isPast(patch.startsAt)) throw startsInPast();

        // Règle métier : la capacité ne descend jamais sous le nombre de billets vendus.
        if (patch.capacity !== undefined && patch.capacity < current.sold) throw capacityBelowSold(current.sold);

        const sets = [];
        const params = [];
        for (const [champ, colonne] of Object.entries(PATCH_COLUMNS)) {
          if (patch[champ] === undefined) continue;
          sets.push(`${colonne} = ?`);
          params.push(NORMALISE[champ] ? NORMALISE[champ](patch[champ]) : patch[champ]);
        }
        sets.push('updated_at = ?', 'version = version + 1');
        params.push(now());

        // Vérification de la version ET écriture dans la même instruction : si une autre requête
        // est passée entre-temps, aucune ligne ne correspond. « sold <= capacity » est revérifié aussi.
        const r = await tx.run(`UPDATE events SET ${sets.join(', ')} WHERE id = ? AND version = ? AND sold <= ?`, [
          ...params,
          id,
          version,
          patch.capacity ?? current.capacity,
        ]);
        if (r.changes === 0) {
          const latest = await findEvent(tx, id);
          if (latest.version !== version) throw versionMismatch(latest);
          throw capacityBelowSold(latest.sold);
        }

        // Annulation de l'événement : ses commandes et ses billets encore valides sont annulés.
        if (patch.status === 'cancelled' && current.status !== 'cancelled') {
          await tx.run("UPDATE tickets SET status = 'cancelled' WHERE event_id = ? AND status = 'valid'", [id]);
          await tx.run("UPDATE orders SET status = 'cancelled' WHERE event_id = ? AND status <> 'cancelled'", [id]);
          await tx.run('UPDATE events SET sold = 0 WHERE id = ?', [id]);
        }

        return findEvent(tx, id);
      });
    },

    async remove(id) {
      await findEvent(db, id);

      // Règle métier : un événement qui a fait l'objet de commandes ne se supprime pas (il s'annule).
      // La condition est vérifiée par la base dans l'instruction DELETE elle-même.
      const r = await db.run(
        `DELETE FROM events
          WHERE id = ? AND sold = 0
            AND NOT EXISTS (SELECT 1 FROM orders WHERE event_id = ?)`,
        [id, id],
      );
      if (r.changes === 0) throw eventHasOrders();
    },
  };
}
