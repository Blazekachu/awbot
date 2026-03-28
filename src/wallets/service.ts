import { randomUUID } from "node:crypto";
import {
  buildAdapter,
  normalizeNetwork,
  type Chain,
  type SignResult,
} from "../chains/adapter.js";
import * as agentRepo from "../storage/repositories/agentRepo.js";
import type { SqliteDb } from "../storage/sqlite.js";
import * as walletRepo from "../storage/repositories/walletRepo.js";
import type { FileVault } from "../vault/fileVault.js";

export type WalletView = {
  walletId: string;
  agentId: string;
  chain: Chain;
  network: string;
  addressDefault: string;
  createdAt: number;
};

export type CreateWalletInput = {
  agentId: string;
  chain: Chain;
  network: string;
};

export class WalletNotFoundError extends Error {
  constructor() {
    super("wallet not found");
    this.name = "WalletNotFoundError";
  }
}

function rowToView(row: walletRepo.WalletRow): WalletView {
  return {
    walletId: row.wallet_id,
    agentId: row.agent_id,
    chain: row.chain as Chain,
    network: row.network,
    addressDefault: row.address_default,
    createdAt: row.created_at,
  };
}

export type WalletService = {
  createWallet(input: CreateWalletInput): Promise<WalletView>;
  listWallets(agentId: string): Promise<WalletView[]>;
  getWallet(agentId: string, walletId: string): Promise<WalletView>;
  signWithWallet(
    agentId: string,
    walletId: string,
    payload: unknown,
  ): Promise<SignResult>;
};

export function createWalletService(deps: {
  db: SqliteDb;
  vault: FileVault;
}): WalletService {
  const { db, vault } = deps;

  return {
    async createWallet(input) {
      const { agentId, chain, network } = input;
      const normalizedNetwork = normalizeNetwork(network);
      const now = Date.now();
      agentRepo.ensureAgent(db, agentId, now);

      const adapter = buildAdapter(chain);
      const { addressDefault, keyMaterial } =
        await adapter.createWallet(normalizedNetwork);

      const vaultKeyRef = await vault.put(agentId, keyMaterial);

      const walletId = randomUUID();
      const row: walletRepo.NewWallet = {
        wallet_id: walletId,
        agent_id: agentId,
        chain,
        network: normalizedNetwork,
        vault_key_ref: vaultKeyRef,
        address_default: addressDefault,
        created_at: now,
      };
      walletRepo.insertWallet(db, row);
      return rowToView(row);
    },

    async listWallets(agentId) {
      const rows = walletRepo.listWalletsByAgent(db, agentId);
      return rows.map(rowToView);
    },

    async getWallet(agentId, walletId) {
      const row = walletRepo.getWalletByAgentAndId(db, agentId, walletId);
      if (!row) {
        throw new WalletNotFoundError();
      }
      return rowToView(row);
    },

    async signWithWallet(agentId, walletId, payload) {
      const row = walletRepo.getWalletByAgentAndId(db, agentId, walletId);
      if (!row) {
        throw new WalletNotFoundError();
      }
      const keyMaterial = await vault.get(agentId, row.vault_key_ref);
      const adapter = buildAdapter(row.chain as Chain);
      return adapter.sign(keyMaterial, payload);
    },
  };
}
