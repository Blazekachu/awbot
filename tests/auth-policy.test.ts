import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildHttpsOptions, buildServer } from "../src/server.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  ForbiddenError,
  assertWalletOwnership,
} from "../src/policy/ownership.js";
import { resolveTrustedIdentity } from "../src/auth/mtls.js";

describe("auth / policy", () => {
  describe("GET /v1/wallets", () => {
    let appNoTestId: FastifyInstance;

    beforeAll(async () => {
      appNoTestId = await buildServer({ allowInsecureTestIdentity: false });
      await appNoTestId.ready();
    });

    afterAll(async () => {
      await appNoTestId.close();
    });

    it("returns 401 when no trusted identity is present", async () => {
      const res = await appNoTestId.inject({
        method: "GET",
        url: "/v1/wallets",
      });
      expect(res.statusCode).toBe(401);
      expect(JSON.parse(res.payload)).toEqual({ error: "unauthorized" });
    });

    it("ignores x-agent-id when allowInsecureTestIdentity is false", async () => {
      const res = await appNoTestId.inject({
        method: "GET",
        url: "/v1/wallets",
        headers: { "x-agent-id": "agent-evil" },
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe("test-mode identity", () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = await buildServer({
        allowInsecureTestIdentity: true,
        nodeEnv: "test",
      });
      await app.ready();
    });

    afterAll(async () => {
      await app.close();
    });

    it("returns 401 without x-agent-id when test mode is on but header missing", async () => {
      const res = await app.inject({ method: "GET", url: "/v1/wallets" });
      expect(res.statusCode).toBe(401);
    });

    it("accepts x-agent-id when allowInsecureTestIdentity is true", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/v1/wallets",
        headers: { "x-agent-id": "agent-test" },
      });
      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.payload) as { wallets: unknown[] };
      expect(body.wallets).toEqual([]);
    });

    it("rejects x-agent-id when node env is not test", async () => {
      const nonTestApp = await buildServer({
        allowInsecureTestIdentity: true,
        nodeEnv: "development",
      });
      await nonTestApp.ready();
      try {
        const res = await nonTestApp.inject({
          method: "GET",
          url: "/v1/wallets",
          headers: { "x-agent-id": "agent-test" },
        });
        expect(res.statusCode).toBe(401);
      } finally {
        await nonTestApp.close();
      }
    });
  });

  describe("public routes", () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = await buildServer({ allowInsecureTestIdentity: false });
      await app.ready();
    });

    afterAll(async () => {
      await app.close();
    });

    it("GET /v1/health stays public without auth", async () => {
      const res = await app.inject({ method: "GET", url: "/v1/health" });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload)).toEqual({ status: "ok" });
    });

    it("GET /v1/ready stays public without auth", async () => {
      const res = await app.inject({ method: "GET", url: "/v1/ready" });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload)).toEqual({ status: "ready" });
    });
  });

  describe("assertWalletOwnership", () => {
    it("does not throw when agent ids match", () => {
      expect(() =>
        assertWalletOwnership("agent-a", "agent-a"),
      ).not.toThrow();
    });

    it("throws ForbiddenError on mismatch", () => {
      expect(() =>
        assertWalletOwnership("agent-a", "agent-b"),
      ).toThrow(ForbiddenError);
      try {
        assertWalletOwnership("agent-a", "agent-b");
      } catch (e) {
        expect(e).toBeInstanceOf(ForbiddenError);
        expect((e as ForbiddenError).statusCode).toBe(403);
      }
    });
  });

  describe("resolveTrustedIdentity mTLS", () => {
    it("returns fingerprint identity for authorized socket with cert", () => {
      const request = {
        headers: {},
        raw: {
          socket: {
            encrypted: true,
            authorized: true,
            getPeerCertificate: () => ({
              fingerprint256: "AA:BB:CC",
            }),
          },
        },
      } as unknown as FastifyRequest;

      const identity = resolveTrustedIdentity(request, {
        allowInsecureTestIdentity: false,
        nodeEnv: "production",
      });

      expect(identity).toEqual({ agentId: "AA:BB:CC", source: "mtls" });
    });

    it("returns null for unauthorized socket", () => {
      const request = {
        headers: {},
        raw: {
          socket: {
            encrypted: true,
            authorized: false,
            getPeerCertificate: () => ({
              fingerprint256: "AA:BB:CC",
            }),
          },
        },
      } as unknown as FastifyRequest;

      const identity = resolveTrustedIdentity(request, {
        allowInsecureTestIdentity: false,
        nodeEnv: "production",
      });

      expect(identity).toBeNull();
    });

    it("returns null for malformed certificate", () => {
      const request = {
        headers: {},
        raw: {
          socket: {
            encrypted: true,
            authorized: true,
            getPeerCertificate: () => ({
              fingerprint256: "   ",
            }),
          },
        },
      } as unknown as FastifyRequest;

      const identity = resolveTrustedIdentity(request, {
        allowInsecureTestIdentity: false,
        nodeEnv: "production",
      });

      expect(identity).toBeNull();
    });
  });

  describe("TLS wiring", () => {
    it("buildHttpsOptions enables TLS only when key+cert are provided", () => {
      const dir = mkdtempSync(join(tmpdir(), "agent-wallet-tls-"));
      try {
        const keyPath = join(dir, "server.key");
        const certPath = join(dir, "server.crt");
        const caPath = join(dir, "ca.crt");
        writeFileSync(keyPath, "key-pem");
        writeFileSync(certPath, "cert-pem");
        writeFileSync(caPath, "ca-pem");

        expect(
          buildHttpsOptions({
            certPath,
            requireClientCert: true,
          }),
        ).toBeUndefined();
        expect(
          buildHttpsOptions({
            keyPath,
            requireClientCert: true,
          }),
        ).toBeUndefined();

        const strictTls = buildHttpsOptions({
          keyPath,
          certPath,
          caPath,
          requireClientCert: true,
        });
        expect(strictTls).toBeDefined();
        expect(strictTls!.requestCert).toBe(true);
        expect(strictTls!.rejectUnauthorized).toBe(true);

        const permissiveTls = buildHttpsOptions({
          keyPath,
          certPath,
          requireClientCert: false,
        });
        expect(permissiveTls).toBeDefined();
        expect(permissiveTls!.requestCert).toBe(false);
        expect(permissiveTls!.rejectUnauthorized).toBe(false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});
