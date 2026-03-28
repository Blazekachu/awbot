import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getAddress, verifyMessage } from "ethers";
import { openDatabase, type SqliteDb } from "../src/storage/sqlite.js";
import * as agentRepo from "../src/storage/repositories/agentRepo.js";
import * as walletRepo from "../src/storage/repositories/walletRepo.js";
import { createFileVault } from "../src/vault/fileVault.js";
import {
  createWalletService,
  WalletNotFoundError,
} from "../src/wallets/service.js";

const testMasterKey = "test-vault-master-key-material-1234";

describe("wallet service", () => {
  let dir: string;
  let lastDb: SqliteDb | undefined;

  afterEach(() => {
    lastDb?.close();
    lastDb = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function setup() {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-svc-"));
    const dbPath = join(dir, "app.db");
    const vaultDir = join(dir, "vault");
    const db = openDatabase(dbPath);
    lastDb = db;
    const vault = createFileVault({ rootDir: vaultDir, masterKey: testMasterKey });
    const service = createWalletService({ db, vault });
    return { db, service };
  }

  it("createWallet returns view without private key or vault ref", async () => {
    const { service } = setup();
    const view = await service.createWallet({
      agentId: "agent-1",
      chain: "evm",
      network: "testnet",
    });

    expect(view.walletId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(view.agentId).toBe("agent-1");
    expect(view.chain).toBe("evm");
    expect(view.network).toBe("testnet");
    expect(view.addressDefault).toMatch(/^0x[a-fA-F0-9]{40}$/);
    expect(view.createdAt).toBeGreaterThan(0);
    expect(view).not.toHaveProperty("vault_key_ref");
    expect(view).not.toHaveProperty("keyMaterial");
  });

  it("listWallets returns only that agent wallets", async () => {
    const { service } = setup();
    const a1 = await service.createWallet({
      agentId: "alice",
      chain: "evm",
      network: "testnet",
    });
    const b1 = await service.createWallet({
      agentId: "bob",
      chain: "evm",
      network: "testnet",
    });
    const a2 = await service.createWallet({
      agentId: "alice",
      chain: "evm",
      network: "testnet",
    });

    const alice = await service.listWallets("alice");
    const bob = await service.listWallets("bob");

    expect(alice.map((w) => w.walletId).sort()).toEqual(
      [a1.walletId, a2.walletId].sort(),
    );
    expect(bob.map((w) => w.walletId)).toEqual([b1.walletId]);
  });

  it("getWallet hides non-owned ids as not_found", async () => {
    const { service } = setup();
    const w = await service.createWallet({
      agentId: "owner",
      chain: "evm",
      network: "testnet",
    });

    const got = await service.getWallet("owner", w.walletId);
    expect(got.walletId).toBe(w.walletId);

    await expect(service.getWallet("other", w.walletId)).rejects.toThrow(
      WalletNotFoundError,
    );
  });

  it("signWithWallet loads key from vault and verifies", async () => {
    const { service } = setup();
    const w = await service.createWallet({
      agentId: "signer",
      chain: "evm",
      network: "testnet",
    });
    const message = "hello from service";
    const { signature } = await service.signWithWallet(
      "signer",
      w.walletId,
      { kind: "message", message },
    );
    expect(getAddress(verifyMessage(message, signature))).toBe(
      getAddress(w.addressDefault),
    );
  });

  it("signWithWallet hides non-owned ids as not_found", async () => {
    const { service } = setup();
    const w = await service.createWallet({
      agentId: "a",
      chain: "evm",
      network: "testnet",
    });
    await expect(
      service.signWithWallet("b", w.walletId, {
        kind: "message",
        message: "x",
      }),
    ).rejects.toThrow(WalletNotFoundError);
  });

  it("cross-agent lookup and missing wallet both resolve as not_found", async () => {
    const { db, service } = setup();
    agentRepo.insertAgent(db, "agent-x", Date.now());
    const row = {
      wallet_id: "shared-id",
      agent_id: "agent-x",
      chain: "evm",
      network: "testnet",
      vault_key_ref: "ref",
      address_default: "0xabc",
      created_at: 1,
    };
    walletRepo.insertWallet(db, row);
    agentRepo.insertAgent(db, "agent-y", Date.now());

    await expect(
      service.getWallet("agent-y", "shared-id"),
    ).rejects.toThrow(WalletNotFoundError);
    await expect(
      service.getWallet("agent-y", "truly-missing-id"),
    ).rejects.toThrow(WalletNotFoundError);
  });
});
