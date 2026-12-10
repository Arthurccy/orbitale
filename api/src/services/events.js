// Couche service : les règles métier des événements, sans rien savoir d'Express ni de HTTP.
import { randomUUID } from 'node:crypto';
import { notFound, conflict } from '../errors.js';

const now = () => new Date().toISOString();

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

// Correspondance champ API -> colonne SQL autorisée pour le PATCH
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

export function eventsService(db) {
  const service = {
    async list({ status, venue, page = 1, per_page: perPage = 20 } = {}) {
      const conditions = [];
      const params = [];

      if (status) {
        conditions.push('status = ?');
        params.push(status);
      }
      if (venue) {
        conditions.push('venue = ?');
        params.push(venue);
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const offset = (page - 1) * perPage;

      return db.all(`SELECT * FROM events ${where} ORDER BY starts_at, id LIMIT ? OFFSET ?`, [
        ...params,
        perPage,
        offset,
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
          new Date(input.startsAt).toISOString(),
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
      const current = await service.get(id);

      if (patch.capacity !== undefined && patch.capacity < current.sold) {
        throw conflict(
          'capacity-below-sold',
          'Capacité insuffisante',
          `La capacité ne peut pas être inférieure aux ${current.sold} billet(s) déjà vendu(s)`,
        );
      }

      const sets = [];
      const params = [];
      for (const [field, col] of Object.entries(PATCH_COLUMNS)) {
        if (patch[field] === undefined) continue;
        sets.push(`${col} = ?`);
        params.push(field === 'startsAt' ? new Date(patch[field]).toISOString() : patch[field]);
      }
      sets.push('updated_at = ?', 'version = version + 1');
      params.push(now());

      // On revérifie sold <= capacity en base pour éviter une race condition avec une vente
      const targetCapacity = patch.capacity ?? current.capacity;
      const res = await db.run(`UPDATE events SET ${sets.join(', ')} WHERE id = ? AND sold <= ?`, [
        ...params,
        id,
        targetCapacity,
      ]);

      if (res.changes === 0) {
        const fresh = await service.get(id);
        throw conflict(
          'capacity-below-sold',
          'Capacité insuffisante',
          `La capacité ne peut pas être inférieure aux ${fresh.sold} billet(s) déjà vendu(s)`,
        );
      }

      return service.get(id);
    },

    async remove(id) {
      await service.get(id);

      const res = await db.run(
        `DELETE FROM events
         WHERE id = ? AND sold = 0
           AND NOT EXISTS (SELECT 1 FROM orders WHERE event_id = ?)`,
        [id, id],
      );

      if (res.changes === 0) {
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
