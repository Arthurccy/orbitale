// Erreurs métier : levées par les services, elles ne connaissent RIEN de HTTP.
// Chaque erreur porte un code métier stable ; c'est le gestionnaire central (src/errors.js)
// qui choisit le statut HTTP et la représentation RFC 9457 correspondants.

export class DomainError extends Error {
  constructor(code, message, { field, current } = {}) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.field = field;
    this.current = current; // état courant de la ressource, quand le client doit le connaître
  }
}

// Ressource absente
export const notFound = (what) => new DomainError('not-found', `${what} introuvable`);

// Commandes
export const unknownEvent = () =>
  new DomainError('unknown-event', 'Aucun événement ne correspond à cet identifiant', { field: 'eventId' });

export const eventNotOnSale = (reason) => new DomainError('event-not-on-sale', reason, { field: 'eventId' });

export const soldOut = (remaining, requested) =>
  new DomainError('sold-out', `Il reste ${remaining} place(s) pour ${requested} demandée(s)`);

export const orderNotCancellable = (reason) => new DomainError('order-not-cancellable', reason);

// Événements
export const capacityBelowSold = (sold) =>
  new DomainError('capacity-below-sold', `La capacité ne peut pas être inférieure aux ${sold} billet(s) déjà vendu(s)`);

export const eventHasOrders = () =>
  new DomainError(
    'event-has-orders',
    'Cet événement a fait l\'objet de commandes (même annulées) : il ne peut plus être supprimé. Annule-le avec PATCH status = cancelled',
  );

export const invalidStatusTransition = (from, to, why = '') =>
  new DomainError('invalid-status-transition', `Passage du statut « ${from} » à « ${to} » interdit${why ? ` : ${why}` : ''}`);

// Concurrence optimiste : le client a lu une version qui n'est plus la version courante.
export const versionMismatch = (current) =>
  new DomainError('version-mismatch', 'L\'événement a été modifié entre-temps : relis-le, puis renvoie ta modification', { current });

export const startsInPast = () =>
  new DomainError('starts-in-past', 'La date de début doit être dans le futur', { field: 'startsAt' });
