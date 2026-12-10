// Schémas de validation Zod : ils reflètent le contrat OpenAPI (components/schemas).
// .strict() refuse tout champ que le contrat ne prévoit pas (protection contre le mass assignment).
import { z } from 'zod';

const isoDateTime = z.string().datetime({ offset: true, message: 'Date ISO 8601 attendue (ex. 2027-03-19T20:00:00Z)' });

// Champs modifiables d'un événement, partagés par la création et la modification partielle.
const eventFields = {
  title: z.string().trim().min(3).max(120),
  description: z.string().max(2000).nullable(),
  venue: z.string().trim().min(2).max(120),
  startsAt: isoDateTime,
  capacity: z.number().int().min(1).max(100_000),
  price: z.number().int().min(1).max(1_000_000), // en centimes, strictement positif (contrat)
  currency: z.enum(['EUR']),
};

// EventCreate (contrat) : title, venue, startsAt, capacity et price sont obligatoires.
export const EventCreate = z
  .object({
    ...eventFields,
    description: eventFields.description.optional(),
    currency: eventFields.currency.optional(),
    status: z.enum(['draft', 'published']).optional(),
  })
  .strict();

// EventPatch (contrat) : tous les champs optionnels, « cancelled » autorisé, corps vide refusé.
export const EventPatch = z
  .object({
    ...eventFields,
    status: z.enum(['draft', 'published', 'cancelled']),
  })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: 'Le corps doit contenir au moins un champ à modifier' });

// Paramètres de GET /v1/events (contrat) : filtres et pagination.
export const EventListQuery = z
  .object({
    status: z.enum(['draft', 'published', 'cancelled']).optional(),
    venue: z.string().min(1).max(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    per_page: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

// OrderCreate (contrat) : l'acheteur ne fournit ni prix ni total, calculés par le serveur.
export const OrderCreate = z
  .object({
    eventId: z.uuid({ message: 'Identifiant d\'événement (UUID) attendu' }),
    quantity: z.number().int().min(1).max(10),
    buyerEmail: z.email({ message: 'Adresse e-mail invalide' }).max(254),
  })
  .strict();

// OrderPatch (contrat) : seule la transition vers « cancelled » est exposée au client.
// Un client ne peut donc pas se déclarer lui-même « paid ».
export const OrderPatch = z
  .object({
    status: z.literal('cancelled'),
  })
  .strict();
