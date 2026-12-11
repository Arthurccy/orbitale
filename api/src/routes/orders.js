// Routes des commandes et billets : traduit HTTP <-> appels de service. Aucune règle métier ici.
import { Router } from 'express';
import { methodNotAllowed } from '../errors.js';
import { validateBody } from '../middleware/validate.js';
import { OrderCreate, OrderPatch } from '../schemas.js';
import { toOrder, toTicket } from '../services/orders.js';

// idempotent : middleware Idempotency-Key (src/middleware/idempotency.js)
export function ordersRouter(orders, { idempotent }) {
  const r = Router();

  r.post('/orders', validateBody(OrderCreate), idempotent, async (req, res) => {
    const { order, tickets } = await orders.create(req.body);
    res.status(201).location(`/v1/orders/${order.id}`).json(toOrder(order, tickets));
  });

  r.get('/orders/:id', async (req, res) => {
    const { order, tickets } = await orders.get(req.params.id);
    res.json(toOrder(order, tickets));
  });

  r.patch('/orders/:id', validateBody(OrderPatch), async (req, res) => {
    const { order, tickets } = await orders.cancel(req.params.id);
    res.json(toOrder(order, tickets));
  });

  r.get('/orders/:id/tickets', async (req, res) => {
    const tickets = await orders.listTickets(req.params.id);
    res.json({ data: tickets.map(toTicket) });
  });

  r.get('/tickets/:id', async (req, res) => {
    res.json(toTicket(await orders.getTicket(req.params.id)));
  });

  r.all('/orders', () => {
    throw methodNotAllowed('POST');
  });
  r.all('/orders/:id', () => {
    throw methodNotAllowed('GET, PATCH');
  });
  r.all('/orders/:id/tickets', () => {
    throw methodNotAllowed('GET');
  });
  r.all('/tickets/:id', () => {
    throw methodNotAllowed('GET');
  });

  return r;
}
