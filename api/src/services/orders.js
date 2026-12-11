// Couche service des commandes et billets : règles métier, sans rien savoir d'Express ni de HTTP.
import { randomUUID, randomBytes } from 'node:crypto';
import { notFound, unknownEvent, eventNotOnSale, soldOut, orderNotCancellable } from '../domain/errors.js';

// Code de billet lisible par une borne : ORB- suivi de 12 caractères hexadécimaux
export const ticketCode = () => 'ORB-' + randomBytes(6).toString('hex').toUpperCase();

const now = () => new Date().toISOString();

// Représentations exposées par l'API (contrat), distinctes des lignes en base
export function toTicket(t) {
  return {
    id: t.id,
    orderId: t.order_id,
    eventId: t.event_id,
    code: t.code,
    holderName: null, // pas encore collecté à la commande (contrat : nullable)
    seatNumber: null, // placement libre pour l'instant (contrat : nullable)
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
    // Création d'une commande et de ses billets, en tout ou rien.
    async create({ eventId, quantity, buyerEmail }) {
      return db.tx(async (tx) => {
        // 1. L'événement ciblé par le corps doit exister, être publié et ne pas avoir commencé.
        //    L'URI /v1/orders existe : un eventId inconnu est une donnée invalide, pas une ressource introuvable.
        const ev = await tx.get('SELECT * FROM events WHERE id = ?', [eventId]);
        if (!ev) throw unknownEvent();
        if (ev.status !== 'published') throw eventNotOnSale('Cet événement n\'est pas ouvert à la vente');
        if (new Date(ev.starts_at) <= new Date()) throw eventNotOnSale('Cet événement a déjà commencé');

        // 2. Réservation : la base vérifie ET écrit en une seule instruction.
        //    Deux commandes simultanées ne peuvent pas obtenir la dernière place.
        //    Le nombre de places restantes fait partie de la représentation : la version (donc l'ETag) change.
        const reserved = await tx.run('UPDATE events SET sold = sold + ?, version = version + 1 WHERE id = ? AND sold + ? <= capacity', [
          quantity,
          eventId,
          quantity,
        ]);
        if (reserved.changes === 0) {
          const left = await tx.get('SELECT capacity - sold AS remaining FROM events WHERE id = ?', [eventId]);
          throw soldOut(left.remaining, quantity);
        }

        // 3. La commande (total calculé par le serveur, en centimes), puis un billet par place.
        const orderId = randomUUID();
        const ts = now();
        await tx.run(
          `INSERT INTO orders (id, event_id, buyer_email, quantity, total_cents, currency, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'paid', ?)`,
          [orderId, eventId, buyerEmail, quantity, ev.price_cents * quantity, ev.currency, ts],
        );
        for (let i = 0; i < quantity; i++) {
          await tx.run(
            `INSERT INTO tickets (id, order_id, event_id, code, price_cents, status, created_at)
             VALUES (?, ?, ?, ?, ?, 'valid', ?)`,
            [randomUUID(), orderId, eventId, ticketCode(), ev.price_cents, ts],
          );
        }

        const order = await tx.get('SELECT * FROM orders WHERE id = ?', [orderId]);
        return { order, tickets: await tx.all(SELECT_ORDER_TICKETS, [orderId]) };
      });
    },

    async get(id) {
      const order = await db.get('SELECT * FROM orders WHERE id = ?', [id]);
      if (!order) throw notFound('Commande');
      return { order, tickets: await db.all(SELECT_ORDER_TICKETS, [id]) };
    },

    // Annulation : la commande et ses billets passent à « cancelled » et les places sont rendues.
    // Idempotente : annuler une commande déjà annulée ne change rien et renvoie son état (200).
    async cancel(id) {
      return db.tx(async (tx) => {
        const current = async () => ({
          order: await tx.get('SELECT * FROM orders WHERE id = ?', [id]),
          tickets: await tx.all(SELECT_ORDER_TICKETS, [id]),
        });
        const order = await tx.get('SELECT * FROM orders WHERE id = ?', [id]);
        if (!order) throw notFound('Commande');
        if (order.status === 'cancelled') return current();
        const ev = await tx.get('SELECT starts_at FROM events WHERE id = ?', [order.event_id]);
        if (new Date(ev.starts_at) <= new Date()) {
          throw orderNotCancellable('L\'événement a déjà commencé');
        }
        const used = await tx.get("SELECT COUNT(*) AS n FROM tickets WHERE order_id = ? AND status = 'used'", [id]);
        if (used.n > 0) {
          throw orderNotCancellable('Au moins un billet a déjà été utilisé');
        }

        // La condition sur le statut est revérifiée dans l'instruction : deux annulations
        // simultanées ne rendent pas deux fois les places (la seconde ne change rien).
        const r = await tx.run("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status <> 'cancelled'", [id]);
        if (r.changes === 0) return current();
        await tx.run("UPDATE tickets SET status = 'cancelled' WHERE order_id = ?", [id]);
        await tx.run('UPDATE events SET sold = sold - ?, version = version + 1 WHERE id = ?', [order.quantity, order.event_id]);

        return current();
      });
    },

    async listTickets(orderId) {
      const { tickets } = await service.get(orderId); // lève notFound si la commande n'existe pas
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
