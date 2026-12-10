// Couche service : les règles métier des événements, sans rien savoir d'Express ni de HTTP.
import { randomUUID } from 'node:crypto';
import { notFound, conflict } from '../errors.js';

const now = () => new Date().toISOString();
const toUtc = (iso) => new Date(iso).toISOString();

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

// Liste blanche : champ du contrat -> colonne en base.
// Le SQL du PATCH n'est construit QU'À PARTIR de cette table, jamais à partir des clés reçues.
const COLONNES = {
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

const capacityTooLow = (sold) =>
  conflict('capacity-below-sold', 'Capacité insuffisante', `La capacité ne peut pas être inférieure aux ${sold} billet(s) déjà vendu(s)`);

export function eventsService(db) {
  const service = {
    async list({ status, venue, page = 1, per_page: perPage = 20 } = {}) {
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
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      return db.all(`SELECT * FROM events ${clause} ORDER BY starts_at, id LIMIT ? OFFSET ?`, [
        ...params,
        perPage,
        (page - 1) * perPage,
      ]);
    },

    async get(id) {
      const ev = await db.get('SELECT * FROM events WHERE id = ?', [id]);
      if (!ev) throw notFound('Événement');
      return ev;
    },

    async create(input) {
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
      return service.get(id);
    },

    async update(id, patch) {
      const current = await service.get(id); // lève notFound si l'événement n'existe pas

      // Règle métier : la capacité ne descend jamais sous le nombre de billets vendus.
      if (patch.capacity !== undefined && patch.capacity < current.sold) throw capacityTooLow(current.sold);

      const sets = [];
      const params = [];
      for (const [champ, colonne] of Object.entries(COLONNES)) {
        if (patch[champ] === undefined) continue;
        sets.push(`${colonne} = ?`);
        params.push(NORMALISE[champ] ? NORMALISE[champ](patch[champ]) : patch[champ]);
      }
      sets.push('updated_at = ?', 'version = version + 1');
      params.push(now());

      // La condition « sold <= capacity » est revérifiée par la base, dans la même instruction :
      // une vente concurrente arrivée entre la lecture et l'écriture ne peut pas être violée.
      const r = await db.run(`UPDATE events SET ${sets.join(', ')} WHERE id = ? AND sold <= ?`, [
        ...params,
        id,
        patch.capacity ?? current.capacity,
      ]);
      if (r.changes === 0) {
        const fresh = await service.get(id);
        throw capacityTooLow(fresh.sold);
      }
      return service.get(id);
    },

    async remove(id) {
      await service.get(id); // lève notFound si l'événement n'existe pas

      // Règle métier : un événement qui a fait l'objet de ventes ne se supprime pas (il s'annule).
      // La condition est vérifiée par la base dans l'instruction DELETE elle-même.
      const r = await db.run(
        `DELETE FROM events
          WHERE id = ? AND sold = 0
            AND NOT EXISTS (SELECT 1 FROM orders WHERE event_id = ?)`,
        [id, id],
      );
      if (r.changes === 0) {
        throw conflict(
          'event-has-sales',
          'Événement avec des ventes',
          'Des billets ont été vendus pour cet événement : annule-le (PATCH status = cancelled) au lieu de le supprimer',
        );
      }
    },
  };
  return service;
}
