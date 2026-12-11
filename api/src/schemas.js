// Schémas de validation Zod (calés sur openapi.yaml).
import { z } from 'zod';
import { decodeCursor } from './cursor.js';

const isoDateTime = z.string().datetime({ offset: true, message: 'Date ISO 8601 attendue (ex. 2027-03-19T20:00:00Z)' });

export const EventCreate = z
  .object({
    title: z.string().trim().min(3).max(120),
    description: z.string().max(2000).nullable().optional(),
    venue: z.string().trim().min(2).max(120),
    startsAt: isoDateTime,
    capacity: z.number().int().min(1).max(100_000),
    price: z.number().int().min(1).max(1_000_000), // en centimes
    currency: z.enum(['EUR']).optional(),
    status: z.enum(['draft', 'published']).optional(),
  })
  .strict();

export const EventPatch = z
  .object({
    title: z.string().trim().min(3).max(120),
    description: z.string().max(2000).nullable(),
    venue: z.string().trim().min(2).max(120),
    startsAt: isoDateTime,
    capacity: z.number().int().min(1).max(100_000),
    price: z.number().int().min(1).max(1_000_000),
    currency: z.enum(['EUR']),
    status: z.enum(['draft', 'published', 'cancelled']),
  })
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Le corps doit contenir au moins un champ à modifier',
  });

// Paramètres de GET /v1/events (S5) : ils arrivent en texte, d'où z.coerce pour limit.
// Les dates sont normalisées en UTC (comme starts_at en base) ; le curseur est décodé ici,
// un curseur illisible donne donc un 422 comme n'importe quel paramètre invalide.
const toUtc = (iso) => new Date(iso).toISOString();

export const EventListQuery = z
  .object({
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
  })
  .strict()
  .refine((p) => !p.from || !p.to || p.from <= p.to, { message: 'from doit précéder to', path: ['to'] });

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
