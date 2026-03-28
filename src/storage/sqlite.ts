import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type SqliteDb = InstanceType<typeof Database>;

const MIGRATION_V1 = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS agents (
  agent_id TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wallets (
  wallet_id TEXT PRIMARY KEY NOT NULL,
  agent_id TEXT NOT NULL REFERENCES agents(agent_id),
  chain TEXT NOT NULL,
  network TEXT NOT NULL,
  vault_key_ref TEXT NOT NULL,
  address_default TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wallets_agent_id ON wallets(agent_id);

CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT REFERENCES agents(agent_id),
  action TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
);
`;

export function migrate(db: SqliteDb): void {
  const v = Number(db.pragma("user_version", { simple: true }));
  if (v >= 1) return;
  db.exec(MIGRATION_V1);
  db.pragma("user_version = 1");
}

export function openDatabase(databasePath: string): SqliteDb {
  if (!databasePath.startsWith(":memory:")) {
    mkdirSync(dirname(databasePath), { recursive: true });
  }
  const db = new Database(databasePath);
  migrate(db);
  return db;
}
