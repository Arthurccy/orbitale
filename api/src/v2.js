// Représentation v2 des événements (S5) : name à la place de title, price en { amount, currency }.
// Aucune règle métier ici : la v2 ne fait que traduire, dans les deux sens, autour des mêmes services.
import { toEvent } from './services/events.js';

// Sortie : on part de la représentation v1, pour que les deux versions restent deux vues d'une même ressource.
export function toV2(ev) {
  const { title, price, currency, ...rest } = toEvent(ev);
  return { ...rest, name: title, price: { amount: price, currency } };
}

// Projection (bonus) : ne garde que les champs demandés, l'identifiant toujours compris.
export function project(representation, fields) {
  if (!fields) return representation;
  return Object.fromEntries(Object.entries(representation).filter(([k]) => k === 'id' || fields.includes(k)));
}

// Entrée : un corps v2 validé → l'entrée attendue par le service (format v1).
export function fromV2(input) {
  const { name, price, ...rest } = input;
  return {
    ...rest,
    ...(name !== undefined && { title: name }),
    ...(price?.amount !== undefined && { price: price.amount }),
    ...(price?.currency !== undefined && { currency: price.currency }),
  };
}
