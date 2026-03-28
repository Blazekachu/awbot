import type { SqliteDb } from "../sqlite.js";

export type AgentRow = {
  agent_id: string;
  created_at: number;
};

export function insertAgent(db: SqliteDb, agentId: string, createdAt: number): void {
  db.prepare(
    `INSERT INTO agents (agent_id, created_at) VALUES (?, ?)`,
  ).run(agentId, createdAt);
}

export function getAgent(db: SqliteDb, agentId: string): AgentRow | undefined {
  return db
    .prepare(`SELECT agent_id, created_at FROM agents WHERE agent_id = ?`)
    .get(agentId) as AgentRow | undefined;
}

/** Ensures a row exists so wallet FK inserts succeed; does not update existing agents. */
export function ensureAgent(db: SqliteDb, agentId: string, createdAt: number): void {
  db.prepare(
    `INSERT OR IGNORE INTO agents (agent_id, created_at) VALUES (?, ?)`,
  ).run(agentId, createdAt);
}
