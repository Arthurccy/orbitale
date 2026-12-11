// Couche routes : traduit HTTP <-> appels de service. Aucune règle métier ici.
import { Router } from 'express';
import { validateBody, validateQuery } from '../middleware/validate.js';
import { EventCreate, EventPatch, EventListQuery } from '../schemas.js';
import { toEvent } from '../services/events.js';
import { etagOf, etagOfPage, noneMatchHits, expectedVersion } from '../etag.js';
import { preconditionRequired, notAcceptable } from '../errors.js';
import { toXml } from '../xml.js';
import { encodeCursor } from '../cursor.js';

// Réponse avec l'ETag de l'événement, pour que le client puisse revalider ou modifier sous condition.
const sendEvent = (res, ev, status = 200) => res.status(status).set('ETag', etagOf(ev)).json(toEvent(ev));

export function eventsRouter(events) {
  const r = Router();

  r.get('/', validateQuery(EventListQuery), async (req, res) => {
    const { limit } = req.validQuery;
    const { items, hasMore } = await events.list(req.validQuery);
    const nextCursor = hasMore ? encodeCursor(items.at(-1)) : null;
    const body = { data: items.map(toEvent), page: { limit, nextCursor } };
    // Lien vers la page suivante (RFC 8288) : mêmes paramètres, avec le nouveau curseur.
    if (nextCursor) {
      const next = new URL(req.originalUrl, 'http://orbitale');
      next.searchParams.set('cursor', nextCursor);
      res.append('Link', `<${next.pathname}${next.search}>; rel="next"`);
    }
    // Cache conditionnel sur la page renvoyée (bonus S4).
    const etag = etagOfPage(body);
    res.set('ETag', etag);
    if (noneMatchHits(req.get('If-None-Match'), etag)) return res.status(304).end();
    res.json(body);
  });

  // Négociation de contenu : Accept choisit le format (JSON par défaut), 406 si aucun ne convient.
  r.get('/:id', async (req, res) => {
    const ev = await events.get(req.params.id);
    res.vary('Accept'); // la réponse dépend de Accept : un cache partagé doit en tenir compte
    // Cache conditionnel : le client a déjà la version courante dans ce format → 304, sans corps.
    const send = (format, write) => {
      const etag = etagOf(ev, format);
      res.set('ETag', etag);
      if (noneMatchHits(req.get('If-None-Match'), etag)) return res.status(304).end();
      write();
    };
    res.format({
      'application/json': () => send('json', () => res.json(toEvent(ev))),
      'application/xml': () => send('xml', () => res.type('application/xml').send(toXml('event', toEvent(ev)))),
      default: () => {
        throw notAcceptable();
      },
    });
  });

  r.post('/', validateBody(EventCreate), async (req, res) => {
    const ev = await events.create(req.body);
    res.location(`/v1/events/${ev.id}`);
    sendEvent(res, ev, 201);
  });

  r.patch('/:id', validateBody(EventPatch), async (req, res) => {
    // Concurrence optimiste : on ne modifie que la version que le client a lue (ETag renvoyé dans If-Match).
    const ifMatch = req.get('If-Match');
    if (!ifMatch) throw preconditionRequired();
    const ev = await events.update(req.params.id, req.body, { expectedVersion: expectedVersion(ifMatch, req.params.id) });
    sendEvent(res, ev);
  });

  r.delete('/:id', async (req, res) => {
    await events.remove(req.params.id);
    res.status(204).end();
  });

  return r;
}
