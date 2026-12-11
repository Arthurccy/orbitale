// Couche routes : traduit HTTP <-> appels de service. Aucune règle métier ici.
// Une seule fabrique pour toutes les versions (S5) : la version ne change que la validation des
// entrées et la représentation des sorties ; les services, donc les règles métier, sont les mêmes.
import { Router } from 'express';
import { validateBody, validateQuery } from '../middleware/validate.js';
import { EventCreate, EventPatch, EventCreateV2, EventPatchV2, EventListQuery, EventListQueryV2, EventQueryV2 } from '../schemas.js';
import { toEvent } from '../services/events.js';
import { etagOf, etagOfPage, noneMatchHits, expectedVersion } from '../etag.js';
import { preconditionRequired, notAcceptable, methodNotAllowed } from '../errors.js';
import { toXml } from '../xml.js';
import { encodeCursor } from '../cursor.js';
import { addLink } from '../link.js';
import { toV2, fromV2, project } from '../v2.js';

// Ce qui distingue une version : schémas d'entrée, représentation de sortie, traduction de l'entrée.
// La v2 accepte en plus fields (projection) ; la v1 garde son contrat (paramètre inconnu → 422).
const pass = (req, res, next) => next();
const VERSIONS = {
  1: { create: EventCreate, patch: EventPatch, list: EventListQuery, read: pass, present: toEvent, fromInput: (body) => body },
  2: {
    create: EventCreateV2,
    patch: EventPatchV2,
    list: EventListQueryV2,
    read: validateQuery(EventQueryV2),
    present: (ev, fields) => project(toV2(ev), fields),
    fromInput: fromV2,
  },
};

export function eventsRouter(events, version = 1) {
  const { create, patch, list, read, present, fromInput } = VERSIONS[version];
  const r = Router();

  // Réponse avec l'ETag de l'événement, pour que le client puisse revalider ou modifier sous condition.
  const sendEvent = (res, ev, status = 200) => res.status(status).set('ETag', etagOf(ev)).json(present(ev));

  r.get('/', validateQuery(list), async (req, res) => {
    const { limit } = req.validQuery;
    const { items, hasMore } = await events.list(req.validQuery);
    const nextCursor = hasMore ? encodeCursor(items.at(-1)) : null;
    const body = { data: items.map((ev) => present(ev, req.validQuery.fields)), page: { limit, nextCursor } };
    // Lien vers la page suivante (RFC 8288) : mêmes paramètres, avec le nouveau curseur.
    if (nextCursor) {
      const next = new URL(req.originalUrl, 'http://orbitale');
      next.searchParams.set('cursor', nextCursor);
      addLink(res, `<${next.pathname}${next.search}>; rel="next"`);
    }
    // Cache conditionnel sur la page renvoyée (bonus S4).
    const etag = etagOfPage(body);
    res.set('ETag', etag);
    if (noneMatchHits(req.get('If-None-Match'), etag)) return res.status(304).end();
    res.json(body);
  });

  // Négociation de contenu : Accept choisit le format (JSON par défaut), 406 si aucun ne convient.
  r.get('/:id', read, async (req, res) => {
    const fields = req.validQuery?.fields;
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
      'application/json': () => send('json', () => res.json(present(ev, fields))),
      'application/xml': () => send('xml', () => res.type('application/xml').send(toXml('event', present(ev, fields)))),
      default: () => {
        throw notAcceptable();
      },
    });
  });

  r.post('/', validateBody(create), async (req, res) => {
    const ev = await events.create(fromInput(req.body));
    res.location(`/v${version}/events/${ev.id}`);
    sendEvent(res, ev, 201);
  });

  r.patch('/:id', validateBody(patch), async (req, res) => {
    // Concurrence optimiste : on ne modifie que la version que le client a lue (ETag renvoyé dans If-Match).
    const ifMatch = req.get('If-Match');
    if (!ifMatch) throw preconditionRequired();
    const ev = await events.update(req.params.id, fromInput(req.body), { expectedVersion: expectedVersion(ifMatch, req.params.id) });
    sendEvent(res, ev);
  });

  r.delete('/:id', async (req, res) => {
    await events.remove(req.params.id);
    res.status(204).end();
  });

  r.all('/', () => {
    throw methodNotAllowed('GET, POST');
  });
  r.all('/:id', () => {
    throw methodNotAllowed('GET, PATCH, DELETE');
  });

  return r;
}
