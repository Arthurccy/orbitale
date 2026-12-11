-- Schéma de départ (S3) : événements, commandes, billets.
-- Compatible SQLite et PostgreSQL (TEXT / INTEGER, identifiants UUID générés par l'application).

CREATE TABLE IF NOT EXISTS events (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  description  TEXT,
  venue        TEXT NOT NULL,
  starts_at    TEXT NOT NULL,
  capacity     INTEGER NOT NULL,
  sold         INTEGER NOT NULL DEFAULT 0,
  price_cents  INTEGER NOT NULL,
  currency     TEXT NOT NULL DEFAULT 'EUR',
  status       TEXT NOT NULL DEFAULT 'draft',
  organizer_id TEXT,
  version      INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_starts ON events (starts_at, id);

CREATE TABLE IF NOT EXISTS orders (
  id          TEXT PRIMARY KEY,
  event_id    TEXT NOT NULL REFERENCES events (id),
  user_id     TEXT,
  buyer_email TEXT NOT NULL,
  quantity    INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  currency    TEXT NOT NULL,
  status      TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id       TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders (id),
  event_id TEXT NOT NULL REFERENCES events (id),
  code        TEXT NOT NULL UNIQUE,
  price_cents INTEGER NOT NULL,              -- prix payé pour ce billet (contrat : Ticket.price)
  status      TEXT NOT NULL DEFAULT 'valid',
  used_at     TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tickets_order ON tickets (order_id);

-- Idempotence (S4) : réponse mémorisée par clé Idempotency-Key, pour rejouer une création sans doublon.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key          TEXT NOT NULL,
  scope        TEXT NOT NULL,              -- périmètre de la clé : e-mail de l'acheteur (l'utilisateur à partir de S7)
  request_hash TEXT NOT NULL,              -- empreinte SHA-256 de la requête (méthode, chemin, corps)
  status       INTEGER,                    -- statut HTTP de la réponse mémorisée
  headers      TEXT,                       -- en-têtes à rejouer (JSON)
  body         TEXT,                       -- corps de la réponse (JSON)
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  PRIMARY KEY (scope, key)
);
