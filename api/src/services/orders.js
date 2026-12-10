// Couche service des commandes et billets.
import { randomUUID, randomBytes } from 'node:crypto';
import { notFound, conflict, unprocessable } from '../errors.js';

// Code de billet lisible par une borne : ORB- suivi de 12 caractères hexadécimaux
export const ticketCode = () => 'ORB-' + randomBytes(6).toString('hex').toUpperCase();

const now = () => new Date().toISOString();

export function toTicket(t) {
  return {
    id: t.id,
    orderId: t.order_id,
    eventId: t.event_id,
    code: t.code,
    holderName: null,
    seatNumber: null,
    price: t.price_cents,
    status: t.status,
    usedAt: t.used_at ?? null,
    createdAt: t.created_at,
  };
}

export function toOrder(o, tickets) {
  return {
    id: o.id,
    eventId: o.event_id,
    buyerEmail: o.buyer_email,
    quantity: o.quantity,
    total: o.total_cents,
    currency: o.currency,
    status: o.status,
    tickets: tickets.map(toTicket),
    createdAt: o.created_at,
  };
}

const SELECT_ORDER_TICKETS = 'SELECT * FROM tickets WHERE order_id = ? ORDER BY code';

export function ordersService(db) {
  const service = {
    async create({ eventId, quantity, buyerEmail }) {
      return db.tx(async (tx) => {
        const ev = await tx.get('SELECT * FROM events WHERE id = ?', [eventId]);
        if (!ev) {
          throw unprocessable('eventId', 'Aucun événement ne correspond à cet identifiant');
        }
        if (ev.status !== 'published') {
          throw unprocessable('eventId', 'Cet événement n\'est pas ouvert à la vente');
        }

        // Réservation atomique pour éviter la survente en cas de requêtes simultanées
        const updated = await tx.run('UPDATE events SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity', [
          quantity,
          eventId,
          quantity,
        ]);
        if (updated.changes === 0) {
          const row = await tx.get('SELECT capacity - sold AS remaining FROM events WHERE id = ?', [eventId]);
          throw conflict('sold-out', 'Places insuffisantes', `Il reste ${row.remaining} place(s) pour ${quantity} demandée(s)`);
        }

        const orderId = randomUUID();
        const ts = now();
        const total = ev.price_cents * quantity;

        await tx.run(
          `INSERT INTO orders (id, event_id, buyer_email, quantity, total_cents, currency, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'paid', ?)`,
          [orderId, eventId, buyerEmail, quantity, total, ev.currency, ts],
        );

        for (let i = 0; i < quantity; i++) {
          await tx.run(
            `INSERT INTO tickets (id, order_id, event_id, code, price_cents, status, created_at)
             VALUES (?, ?, ?, ?, ?, 'valid', ?)`,
            [randomUUID(), orderId, eventId, ticketCode(), ev.price_cents, ts],
          );
        }

        const order = await tx.get('SELECT * FROM orders WHERE id = ?', [orderId]);
        const tickets = await tx.all(SELECT_ORDER_TICKETS, [orderId]);
        return { order, tickets };
      });
    },

    async get(id) {
      const order = await db.get('SELECT * FROM orders WHERE id = ?', [id]);
      if (!order) throw notFound('Commande');
      const tickets = await db.all(SELECT_ORDER_TICKETS, [id]);
      return { order, tickets };
    },

    async cancel(id) {
      return db.tx(async (tx) => {
        const order = await tx.get('SELECT * FROM orders WHERE id = ?', [id]);
        if (!order) throw notFound('Commande');

        if (order.status === 'cancelled') {
          throw conflict('order-not-cancellable', 'Commande non annulable', 'Cette commande est déjà annulée');
        }

        const ev = await tx.get('SELECT starts_at FROM events WHERE id = ?', [order.event_id]);
        if (new Date(ev.starts_at) <= new Date()) {
          throw conflict('order-not-cancellable', 'Commande non annulable', 'L\'événement a déjà commencé');
        }

        const used = await tx.get("SELECT COUNT(*) AS n FROM tickets WHERE order_id = ? AND status = 'used'", [id]);
        if (used.n > 0) {
          throw conflict('order-not-cancellable', 'Commande non annulable', 'Au moins un billet a déjà été utilisé');
        }

        const res = await tx.run("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status <> 'cancelled'", [id]);
        if (res.changes === 0) {
          throw conflict('order-not-cancellable', 'Commande non annulable', 'Cette commande est déjà annulée');
        }

        await tx.run("UPDATE tickets SET status = 'cancelled' WHERE order_id = ?", [id]);
        await tx.run('UPDATE events SET sold = sold - ? WHERE id = ?', [order.quantity, order.event_id]);

        const updatedOrder = await tx.get('SELECT * FROM orders WHERE id = ?', [id]);
        const tickets = await tx.all(SELECT_ORDER_TICKETS, [id]);
        return { order: updatedOrder, tickets };
      });
    },

    async listTickets(orderId) {
      const { tickets } = await service.get(orderId);
      return tickets;
    },

    async getTicket(id) {
      const ticket = await db.get('SELECT * FROM tickets WHERE id = ?', [id]);
      if (!ticket) throw notFound('Billet');
      return ticket;
    },
  };

  return service;
}
