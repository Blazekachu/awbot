import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/storage/sqlite.js";
import * as agentRepo from "../src/storage/repositories/agentRepo.js";
import * as auditRepo from "../src/storage/repositories/auditRepo.js";
import * as walletRepo from "../src/storage/repositories/walletRepo.js";

describe("storage / wallets by agent", () => {
  let dir: string;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("listWalletsByAgent returns only rows for that agent", () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-bot-"));
    const dbPath = join(dir, "test.db");
    const db = openDatabase(dbPath);
    const t = 1_700_000_000_000;

    agentRepo.insertAgent(db, "agent-a", t);
    agentRepo.insertAgent(db, "agent-b", t);

    walletRepo.insertWallet(db, {
      wallet_id: "w-a1",
      agent_id: "agent-a",
      chain: "eth",
      network: "mainnet",
      vault_key_ref: "vk-a1",
      address_default: "0xaa",
      created_at: t,
    });
    walletRepo.insertWallet(db, {
      wallet_id: "w-b1",
      agent_id: "agent-b",
      chain: "eth",
      network: "mainnet",
      vault_key_ref: "vk-b1",
      address_default: "0xbb",
      created_at: t + 1,
    });
    walletRepo.insertWallet(db, {
      wallet_id: "w-a2",
      agent_id: "agent-a",
      chain: "btc",
      network: "mainnet",
      vault_key_ref: "vk-a2",
      address_default: "bc1-a2",
      created_at: t + 2,
    });

    const forA = walletRepo.listWalletsByAgent(db, "agent-a");
    const forB = walletRepo.listWalletsByAgent(db, "agent-b");

    expect(forA.map((w) => w.wallet_id).sort()).toEqual(["w-a1", "w-a2"]);
    expect(forB.map((w) => w.wallet_id)).toEqual(["w-b1"]);
    db.close();
  });

  it("agentRepo inserts and gets an agent", () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-bot-"));
    const dbPath = join(dir, "test.db");
    const db = openDatabase(dbPath);
    const t = 1_700_000_000_111;

    agentRepo.insertAgent(db, "agent-c", t);

    expect(agentRepo.getAgent(db, "agent-c")).toEqual({
      agent_id: "agent-c",
      created_at: t,
    });
    expect(agentRepo.getAgent(db, "missing")).toBeUndefined();
    db.close();
  });

  it("auditRepo inserts and lists events by agent", () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-bot-"));
    const dbPath = join(dir, "test.db");
    const db = openDatabase(dbPath);
    const t = 1_700_000_000_222;

    agentRepo.insertAgent(db, "agent-d", t);
    agentRepo.insertAgent(db, "agent-e", t);

    auditRepo.insertAuditEvent(db, {
      agent_id: "agent-d",
      action: "wallet.created",
      detail: "w-d1",
      created_at: t,
    });
    auditRepo.insertAuditEvent(db, {
      agent_id: "agent-e",
      action: "wallet.created",
      detail: "w-e1",
      created_at: t + 1,
    });
    auditRepo.insertAuditEvent(db, {
      agent_id: "agent-d",
      action: "wallet.used",
      detail: "w-d1",
      created_at: t + 2,
    });

    const forD = auditRepo.listAuditByAgent(db, "agent-d");
    const forE = auditRepo.listAuditByAgent(db, "agent-e");

    expect(forD.map((e) => e.action)).toEqual(["wallet.created", "wallet.used"]);
    expect(forE.map((e) => e.action)).toEqual(["wallet.created"]);
    db.close();
  });

  it("wallet insert fails when agent does not exist", () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-bot-"));
    const dbPath = join(dir, "test.db");
    const db = openDatabase(dbPath);

    expect(() =>
      walletRepo.insertWallet(db, {
        wallet_id: "w-unknown",
        agent_id: "no-agent",
        chain: "eth",
        network: "mainnet",
        vault_key_ref: "vk-unknown",
        address_default: "0xunknown",
        created_at: 1_700_000_000_333,
      }),
    ).toThrowError(/FOREIGN KEY constraint failed/);

    db.close();
  });
});
