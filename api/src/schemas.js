// Schémas de validation Zod (calés sur openapi.yaml).
import { z } from 'zod';
import { decodeCursor } from './cursor.js';

const isoDateTime = z.string().datetime({ offset: true, message: 'Date ISO 8601 attendue (ex. 2027-03-19T20:00:00Z)' });

// Champs d'un événement, partagés par les schémas v1 et v2 (une seule définition des bornes).
const field = {
  title: z.string().trim().min(3).max(120),
  description: z.string().max(2000).nullable(),
  venue: z.string().trim().min(2).max(120),
  startsAt: isoDateTime,
  capacity: z.number().int().min(1).max(100_000),
  amount: z.number().int().min(1).max(1_000_000), // en centimes
  currency: z.enum(['EUR']),
  createStatus: z.enum(['draft', 'published']),
  status: z.enum(['draft', 'published', 'cancelled']),
};

const notEmpty = (data) => Object.keys(data).length > 0;
const NOT_EMPTY = { message: 'Le corps doit contenir au moins un champ à modifier' };

// v1 : title, price en centimes, currency à part
export const EventCreate = z
  .object({
    title: field.title,
    description: field.description.optional(),
    venue: field.venue,
    startsAt: field.startsAt,
    capacity: field.capacity,
    price: field.amount,
    currency: field.currency.optional(),
    status: field.createStatus.optional(),
  })
  .strict();

export const EventPatch = z
  .object({
    title: field.title,
    description: field.description,
    venue: field.venue,
    startsAt: field.startsAt,
    capacity: field.capacity,
    price: field.amount,
    currency: field.currency,
    status: field.status,
  })
  .partial()
  .strict()
  .refine(notEmpty, NOT_EMPTY);

// v2 (S5) : name remplace title, price devient un objet { amount, currency }
export const EventCreateV2 = z
  .object({
    name: field.title,
    description: field.description.optional(),
    venue: field.venue,
    startsAt: field.startsAt,
    capacity: field.capacity,
    price: z.object({ amount: field.amount, currency: field.currency }).strict(),
    status: field.createStatus.optional(),
  })
  .strict();

export const EventPatchV2 = z
  .object({
    name: field.title,
    description: field.description,
    venue: field.venue,
    startsAt: field.startsAt,
    capacity: field.capacity,
    price: z.object({ amount: field.amount, currency: field.currency }).partial().strict().refine(notEmpty, NOT_EMPTY),
    status: field.status,
  })
  .partial()
  .strict()
  .refine(notEmpty, NOT_EMPTY);

// Paramètres de GET /v1/events (S5) : ils arrivent en texte, d'où z.coerce pour limit.
// Les dates sont normalisées en UTC (comme starts_at en base) ; le curseur est décodé ici,
// un curseur illisible donne donc un 422 comme n'importe quel paramètre invalide.
const toUtc = (iso) => new Date(iso).toISOString();

const listShape = {
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z
      .string()
      .max(200)
      .regex(/^[A-Za-z0-9_-]+$/, 'Curseur base64url attendu')
      .transform((text, ctx) => {
        const position = decodeCursor(text);
        if (!position) ctx.addIssue({ code: 'custom', message: 'Curseur illisible : renvoie page.nextCursor tel quel' });
        return position ?? z.NEVER;
      })
      .optional(),
    status: z.enum(['draft', 'published', 'cancelled']).optional(),
    venue: z.string().min(1).max(120).optional(),
    from: isoDateTime.transform(toUtc).optional(),
    to: isoDateTime.transform(toUtc).optional(),
    q: z.string().trim().min(1).max(60).optional(),
    sort: z.enum(['startsAt', '-startsAt']).default('startsAt'),
};
const FROM_BEFORE_TO = [(p) => !p.from || !p.to || p.from <= p.to, { message: 'from doit précéder to', path: ['to'] }];

export const EventListQuery = z.object(listShape).strict().refine(...FROM_BEFORE_TO);

// Projection v2 (bonus S5) : fields=name,startsAt → le client choisit les champs reçus (id toujours inclus).
export const V2_FIELDS = ['id', 'name', 'description', 'venue', 'startsAt', 'capacity', 'remaining', 'price', 'status', 'createdAt', 'updatedAt'];
const fields = z
  .string()
  .max(200)
  .transform((text) => text.split(',').map((f) => f.trim()))
  .pipe(z.array(z.enum(V2_FIELDS, { message: `Champs disponibles : ${V2_FIELDS.join(', ')}` })).min(1));

export const EventListQueryV2 = z.object({ ...listShape, fields: fields.optional() }).strict().refine(...FROM_BEFORE_TO);
export const EventQueryV2 = z.object({ fields: fields.optional() }).strict();

export const OrderCreate = z
  .object({
    eventId: z.uuid({ message: 'Identifiant d\'événement (UUID) attendu' }),
    quantity: z.number().int().min(1).max(10),
    buyerEmail: z.email({ message: 'Adresse e-mail invalide' }).max(254),
  })
  .strict();

export const OrderPatch = z
  .object({
    status: z.literal('cancelled'),
  })
  .strict();
