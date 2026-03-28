import type { SqliteDb } from "../sqlite.js";

export type AuditRow = {
  id: number;
  agent_id: string | null;
  action: string;
  detail: string | null;
  created_at: number;
};

export type NewAuditEvent = {
  agent_id?: string | null;
  action: string;
  detail?: string | null;
  created_at: number;
};

export function insertAuditEvent(db: SqliteDb, row: NewAuditEvent): void {
  db.prepare(
    `INSERT INTO audit_events (agent_id, action, detail, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(row.agent_id ?? null, row.action, row.detail ?? null, row.created_at);
}

export function listAuditByAgent(db: SqliteDb, agentId: string): AuditRow[] {
  return db
    .prepare(
      `SELECT id, agent_id, action, detail, created_at
       FROM audit_events WHERE agent_id = ? ORDER BY id`,
    )
    .all(agentId) as AuditRow[];
}
