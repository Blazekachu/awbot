import type { SqliteDb } from "../sqlite.js";

export type WalletRow = {
  wallet_id: string;
  agent_id: string;
  chain: string;
  network: string;
  vault_key_ref: string;
  address_default: string;
  created_at: number;
};

export type NewWallet = WalletRow;

export function insertWallet(db: SqliteDb, row: NewWallet): void {
  db.prepare(
    `INSERT INTO wallets (
      wallet_id, agent_id, chain, network, vault_key_ref, address_default, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.wallet_id,
    row.agent_id,
    row.chain,
    row.network,
    row.vault_key_ref,
    row.address_default,
    row.created_at,
  );
}

export function listWalletsByAgent(db: SqliteDb, agentId: string): WalletRow[] {
  return db
    .prepare(
      `SELECT wallet_id, agent_id, chain, network, vault_key_ref, address_default, created_at
       FROM wallets WHERE agent_id = ? ORDER BY created_at`,
    )
    .all(agentId) as WalletRow[];
}

export function getWalletByAgentAndId(
  db: SqliteDb,
  agentId: string,
  walletId: string,
): WalletRow | undefined {
  return db
    .prepare(
      `SELECT wallet_id, agent_id, chain, network, vault_key_ref, address_default, created_at
       FROM wallets WHERE agent_id = ? AND wallet_id = ?`,
    )
    .get(agentId, walletId) as WalletRow | undefined;
}

export function getWalletById(
  db: SqliteDb,
  walletId: string,
): WalletRow | undefined {
  return db
    .prepare(
      `SELECT wallet_id, agent_id, chain, network, vault_key_ref, address_default, created_at
       FROM wallets WHERE wallet_id = ?`,
    )
    .get(walletId) as WalletRow | undefined;
}
