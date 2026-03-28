import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAddress, verifyMessage } from "ethers";
import type { FastifyInstance } from "fastify";
import { buildServer } from "../src/server.js";

const testMasterKey = "test-vault-master-key-material-1234";

function authHeaders(agentId: string): Record<string, string> {
  return { "x-agent-id": agentId };
}

describe("wallet routes", () => {
  let dir: string;
  let app: FastifyInstance;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-routes-"));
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

  it("POST /v1/wallets returns 201 and wallet view", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders("route-agent-a"), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.payload) as Record<string, unknown>;
    expect(body.agentId).toBe("route-agent-a");
    expect(body.chain).toBe("evm");
    expect(body.network).toBe("testnet");
    expect(typeof body.walletId).toBe("string");
    expect(typeof body.addressDefault).toBe("string");
    expect(body).not.toHaveProperty("vault_key_ref");
  });

  it("POST /v1/wallets returns 422 for invalid body", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders("route-agent-a"), "content-type": "application/json" },
      payload: { chain: "unknown", network: "x" },
    });
    expect(res.statusCode).toBe(422);
    const body = JSON.parse(res.payload) as { error: string };
    expect(body.error).toBe("validation_error");
  });

  it("GET /v1/wallets lists only caller wallets", async () => {
    const alice = "route-list-alice";
    const bob = "route-list-bob";

    const a1 = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders(alice), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const b1 = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders(bob), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const a2 = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders(alice), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });

    const a1Id = (JSON.parse(a1.payload) as { walletId: string }).walletId;
    const a2Id = (JSON.parse(a2.payload) as { walletId: string }).walletId;
    const b1Id = (JSON.parse(b1.payload) as { walletId: string }).walletId;

    const listAlice = await app.inject({
      method: "GET",
      url: "/v1/wallets",
      headers: authHeaders(alice),
    });
    expect(listAlice.statusCode).toBe(200);
    const aliceWallets = JSON.parse(listAlice.payload) as {
      wallets: { walletId: string }[];
    };
    expect(aliceWallets.wallets.map((w) => w.walletId).sort()).toEqual(
      [a1Id, a2Id].sort(),
    );
    expect(aliceWallets.wallets.map((w) => w.walletId)).not.toContain(b1Id);

    const listBob = await app.inject({
      method: "GET",
      url: "/v1/wallets",
      headers: authHeaders(bob),
    });
    const bobWallets = JSON.parse(listBob.payload) as {
      wallets: { walletId: string }[];
    };
    expect(bobWallets.wallets.map((w) => w.walletId)).toEqual([b1Id]);
  });

  it("GET /v1/wallets/:id returns 404 for other agent wallet", async () => {
    const owner = "route-get-owner";
    const other = "route-get-other";
    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders(owner), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const walletId = (JSON.parse(created.payload) as { walletId: string })
      .walletId;

    const res = await app.inject({
      method: "GET",
      url: `/v1/wallets/${walletId}`,
      headers: authHeaders(other),
    });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.payload)).toEqual({ error: "not_found" });
  });

  it("GET /v1/wallets/:id returns wallet for owner", async () => {
    const owner = "route-get-ok";
    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders(owner), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const w = JSON.parse(created.payload) as { walletId: string };
    const res = await app.inject({
      method: "GET",
      url: `/v1/wallets/${w.walletId}`,
      headers: authHeaders(owner),
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.payload)).toMatchObject({
      walletId: w.walletId,
      agentId: owner,
      chain: "evm",
    });
  });

  it("GET /v1/wallets/:id returns 404 for missing wallet", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/v1/wallets/missing-wallet-id",
      headers: authHeaders("route-missing-get"),
    });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.payload)).toEqual({ error: "not_found" });
  });

  it("POST /v1/wallets/:id/sign returns signature and 422 on bad body", async () => {
    const agent = "route-sign-agent";
    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders(agent), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const w = JSON.parse(created.payload) as {
      walletId: string;
      addressDefault: string;
    };

    const bad = await app.inject({
      method: "POST",
      url: `/v1/wallets/${w.walletId}/sign`,
      headers: { ...authHeaders(agent), "content-type": "application/json" },
      payload: { kind: "message" },
    });
    expect(bad.statusCode).toBe(422);

    const message = "hello routes";
    const good = await app.inject({
      method: "POST",
      url: `/v1/wallets/${w.walletId}/sign`,
      headers: { ...authHeaders(agent), "content-type": "application/json" },
      payload: { kind: "message", message },
    });
    expect(good.statusCode).toBe(200);
    const { signature } = JSON.parse(good.payload) as { signature: string };
    expect(getAddress(verifyMessage(message, signature))).toBe(
      getAddress(w.addressDefault),
    );
  });

  it("POST /v1/wallets/:id/sign returns 404 for wrong agent", async () => {
    const owner = "route-sign-owner";
    const other = "route-sign-other";
    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders(owner), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const walletId = (JSON.parse(created.payload) as { walletId: string })
      .walletId;

    const res = await app.inject({
      method: "POST",
      url: `/v1/wallets/${walletId}/sign`,
      headers: { ...authHeaders(other), "content-type": "application/json" },
      payload: { kind: "message", message: "x" },
    });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.payload)).toEqual({ error: "not_found" });
  });

  it("POST /v1/wallets/:id/sign returns 422 for oversized message payload", async () => {
    const agent = "route-sign-oversized";
    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders(agent), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const walletId = (JSON.parse(created.payload) as { walletId: string }).walletId;

    const oversized = await app.inject({
      method: "POST",
      url: `/v1/wallets/${walletId}/sign`,
      headers: { ...authHeaders(agent), "content-type": "application/json" },
      payload: { kind: "message", message: "x".repeat(4097) },
    });
    expect(oversized.statusCode).toBe(422);
    expect(JSON.parse(oversized.payload)).toMatchObject({
      error: "validation_error",
    });
  });

  it("POST /v1/wallets/:id/sign returns 404 for missing wallet", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/wallets/missing-wallet-id/sign",
      headers: {
        ...authHeaders("route-missing-sign"),
        "content-type": "application/json",
      },
      payload: { kind: "message", message: "x" },
    });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.payload)).toEqual({ error: "not_found" });
  });

  it("POST /v1/wallets/:id/address returns default address", async () => {
    const agent = "route-addr-agent";
    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...authHeaders(agent), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    const w = JSON.parse(created.payload) as {
      walletId: string;
      addressDefault: string;
    };
    const res = await app.inject({
      method: "POST",
      url: `/v1/wallets/${w.walletId}/address`,
      headers: { ...authHeaders(agent), "content-type": "application/json" },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.payload)).toEqual({ address: w.addressDefault });
  });

  it("POST /v1/wallets/:id/address returns 422 for invalid body", async () => {
    const agent = "route-addr-invalid";
    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: {
        ...authHeaders(agent),
        "content-type": "application/json",
      },
      payload: { chain: "evm", network: "testnet" },
    });
    const walletId = (JSON.parse(created.payload) as { walletId: string }).walletId;

    const res = await app.inject({
      method: "POST",
      url: `/v1/wallets/${walletId}/address`,
      headers: {
        ...authHeaders(agent),
        "content-type": "application/json",
      },
      payload: { unexpected: true },
    });
    expect(res.statusCode).toBe(422);
    expect(JSON.parse(res.payload)).toMatchObject({
      error: "validation_error",
    });
  });

  it("POST /v1/wallets returns 422 for unsupported chain network", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: {
        ...authHeaders("route-invalid-network"),
        "content-type": "application/json",
      },
      payload: { chain: "btc", network: "invalidnet" },
    });
    expect(res.statusCode).toBe(422);
    expect(JSON.parse(res.payload)).toMatchObject({
      error: "validation_error",
    });
  });

  it("wallet endpoints require authentication", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      payload: { chain: "evm", network: "testnet" },
    });
    expect(createRes.statusCode).toBe(401);
    expect(JSON.parse(createRes.payload)).toEqual({ error: "unauthorized" });

    const listRes = await app.inject({
      method: "GET",
      url: "/v1/wallets",
    });
    expect(listRes.statusCode).toBe(401);
    expect(JSON.parse(listRes.payload)).toEqual({ error: "unauthorized" });

    const getRes = await app.inject({
      method: "GET",
      url: "/v1/wallets/any-wallet-id",
    });
    expect(getRes.statusCode).toBe(401);
    expect(JSON.parse(getRes.payload)).toEqual({ error: "unauthorized" });

    const signRes = await app.inject({
      method: "POST",
      url: "/v1/wallets/any-wallet-id/sign",
      payload: { kind: "message", message: "hi" },
    });
    expect(signRes.statusCode).toBe(401);
    expect(JSON.parse(signRes.payload)).toEqual({ error: "unauthorized" });
  });

  it("applies per-agent rate limiting on wallet routes", async () => {
    const limitedApp = await buildServer({
      nodeEnv: "test",
      allowInsecureTestIdentity: true,
      databasePath: join(dir, "rate-limit.db"),
      vaultDirectory: join(dir, "rate-limit-vault"),
      walletMasterKey: testMasterKey,
      walletRouteRateLimitMaxRequests: 2,
      walletRouteRateLimitWindowMs: 60_000,
    });
    await limitedApp.ready();
    try {
      const first = await limitedApp.inject({
        method: "GET",
        url: "/v1/wallets",
        headers: authHeaders("rate-limited-agent"),
      });
      expect(first.statusCode).toBe(200);

      const second = await limitedApp.inject({
        method: "GET",
        url: "/v1/wallets",
        headers: authHeaders("rate-limited-agent"),
      });
      expect(second.statusCode).toBe(200);

      const third = await limitedApp.inject({
        method: "GET",
        url: "/v1/wallets",
        headers: authHeaders("rate-limited-agent"),
      });
      expect(third.statusCode).toBe(429);
      expect(JSON.parse(third.payload)).toEqual({ error: "rate_limited" });
    } finally {
      await limitedApp.close();
    }
  });
});

describe("wallet routes not_ready regressions", () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-routes-not-ready-"));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function withApp<T>(
    walletMasterKey: string,
    fn: (app: FastifyInstance) => Promise<T>,
  ): Promise<T> {
    const app = await buildServer({
      nodeEnv: "test",
      allowInsecureTestIdentity: true,
      databasePath: join(dir, "app.db"),
      vaultDirectory: join(dir, "vault"),
      walletMasterKey,
    });
    await app.ready();
    try {
      return await fn(app);
    } finally {
      await app.close();
    }
  }

  const notReadyCases = [
    {
      name: "empty master key",
      walletMasterKey: "",
      reason: "WALLET_MASTER_KEY must be non-empty",
    },
    {
      name: "weak master key",
      walletMasterKey: "short-key",
      reason: "WALLET_MASTER_KEY must be at least 32 characters",
    },
  ] as const;

  for (const c of notReadyCases) {
    it(`POST /v1/wallets returns 503 not_ready for ${c.name}`, async () => {
      await withApp(c.walletMasterKey, async (app) => {
        const res = await app.inject({
          method: "POST",
          url: "/v1/wallets",
          headers: {
            ...authHeaders("not-ready-create-agent"),
            "content-type": "application/json",
          },
          payload: { chain: "evm", network: "testnet" },
        });
        expect(res.statusCode).toBe(503);
        expect(JSON.parse(res.payload)).toEqual({
          error: "not_ready",
          reason: c.reason,
        });
      });
    });

    it(`POST /v1/wallets/:walletId/sign returns 503 not_ready for ${c.name}`, async () => {
      const walletId = await withApp(testMasterKey, async (app) => {
        const create = await app.inject({
          method: "POST",
          url: "/v1/wallets",
          headers: {
            ...authHeaders("not-ready-sign-agent"),
            "content-type": "application/json",
          },
          payload: { chain: "evm", network: "testnet" },
        });
        expect(create.statusCode).toBe(201);
        return (JSON.parse(create.payload) as { walletId: string }).walletId;
      });

      await withApp(c.walletMasterKey, async (app) => {
        const res = await app.inject({
          method: "POST",
          url: `/v1/wallets/${walletId}/sign`,
          headers: {
            ...authHeaders("not-ready-sign-agent"),
            "content-type": "application/json",
          },
          payload: { kind: "message", message: "not-ready-sign-message" },
        });
        expect(res.statusCode).toBe(503);
        expect(JSON.parse(res.payload)).toEqual({
          error: "not_ready",
          reason: c.reason,
        });
      });
    });
  }
});
