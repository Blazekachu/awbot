import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildServer } from "../../src/server.js";

const testMasterKey = "test-vault-master-key-material-1234";

function headers(agentId: string): Record<string, string> {
  return { "x-agent-id": agentId };
}

describe("integration: agent isolation", () => {
  let dir: string;
  let app: FastifyInstance;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-isolation-"));
    app = await buildServer({
      nodeEnv: "test",
      allowInsecureTestIdentity: true,
      databasePath: join(dir, "app.db"),
      vaultDirectory: join(dir, "vault"),
      walletMasterKey: testMasterKey,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("hides cross-agent GET /v1/wallets/:id as 404 not_found", async () => {
    const owner = "iso-owner-get";
    const intruder = "iso-intruder-get";
    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...headers(owner), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    expect(created.statusCode).toBe(201);
    const { walletId } = JSON.parse(created.payload) as { walletId: string };

    const res = await app.inject({
      method: "GET",
      url: `/v1/wallets/${walletId}`,
      headers: headers(intruder),
    });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.payload)).toEqual({ error: "not_found" });
  });

  it("hides cross-agent POST .../sign as 404 not_found", async () => {
    const owner = "iso-owner-sign";
    const intruder = "iso-intruder-sign";
    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...headers(owner), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const { walletId } = JSON.parse(created.payload) as { walletId: string };

    const res = await app.inject({
      method: "POST",
      url: `/v1/wallets/${walletId}/sign`,
      headers: { ...headers(intruder), "content-type": "application/json" },
      payload: { kind: "message", message: "cross-agent" },
    });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.payload)).toEqual({ error: "not_found" });
  });

  it("hides cross-agent POST .../address as 404 not_found", async () => {
    const owner = "iso-owner-addr";
    const intruder = "iso-intruder-addr";
    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...headers(owner), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const { walletId } = JSON.parse(created.payload) as { walletId: string };

    const res = await app.inject({
      method: "POST",
      url: `/v1/wallets/${walletId}/address`,
      headers: { ...headers(intruder), "content-type": "application/json" },
      payload: {},
    });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.payload)).toEqual({ error: "not_found" });
  });

  it("lists are scoped per agent identity", async () => {
    const a = "iso-list-a";
    const b = "iso-list-b";
    const wA = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...headers(a), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const wB = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...headers(b), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const idA = (JSON.parse(wA.payload) as { walletId: string }).walletId;
    const idB = (JSON.parse(wB.payload) as { walletId: string }).walletId;

    const listA = await app.inject({
      method: "GET",
      url: "/v1/wallets",
      headers: headers(a),
    });
    const idsA = (
      JSON.parse(listA.payload) as { wallets: { walletId: string }[] }
    ).wallets.map((w) => w.walletId);
    expect(idsA).toContain(idA);
    expect(idsA).not.toContain(idB);

    const listB = await app.inject({
      method: "GET",
      url: "/v1/wallets",
      headers: headers(b),
    });
    const idsB = (
      JSON.parse(listB.payload) as { wallets: { walletId: string }[] }
    ).wallets.map((w) => w.walletId);
    expect(idsB).toContain(idB);
    expect(idsB).not.toContain(idA);
  });

  it("returns 404 for a truly missing wallet id", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/wallets/missing-wallet-id",
      headers: headers("iso-missing"),
    });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.payload)).toEqual({ error: "not_found" });
  });
});
