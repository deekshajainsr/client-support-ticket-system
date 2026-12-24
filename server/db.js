import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const TABLES = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('customer', 'agent', 'admin'))
);
CREATE TABLE IF NOT EXISTS tickets (
  id          INTEGER PRIMARY KEY,
  title       TEXT NOT NULL,
  description TEXT NOT NULL,
  priority    TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  customer_id INTEGER NOT NULL REFERENCES users(id),
  assignee_id INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS comments (
  id         INTEGER PRIMARY KEY,
  ticket_id  INTEGER NOT NULL REFERENCES tickets(id),
  author_id  INTEGER NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
-- One row per status change or assignment, so a ticket's history can be shown.
CREATE TABLE IF NOT EXISTS ticket_events (
  id         INTEGER PRIMARY KEY,
  ticket_id  INTEGER NOT NULL REFERENCES tickets(id),
  actor_id   INTEGER NOT NULL REFERENCES users(id),
  field      TEXT NOT NULL CHECK (field IN ('status', 'assignee')),
  old_value  TEXT,
  new_value  TEXT,
  created_at TEXT NOT NULL
);`;

// Each list filter gets an index that also gives the newest-first order,
// so the database reads one page of rows instead of scanning and sorting.
const INDEXES = `
CREATE INDEX IF NOT EXISTS idx_tickets_created          ON tickets (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_status_created   ON tickets (status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_customer_created ON tickets (customer_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_assignee_created ON tickets (assignee_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_comments_ticket          ON comments (ticket_id);
CREATE INDEX IF NOT EXISTS idx_events_ticket            ON ticket_events (ticket_id);`;

export function openDb(path, { indexes = true } = {}) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  db.exec(TABLES);
  if (indexes) db.exec(INDEXES);
  return db;
}

export function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
