import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildServer } from "../src/server.js";

const validKey = "test-vault-master-key-material-1234";

describe("GET /v1/ready", () => {
  describe("master key policy", () => {
    it("returns 503 when master key is empty", async () => {
      const app = await buildServer({ walletMasterKey: "" });
      await app.ready();
      try {
        const res = await app.inject({ method: "GET", url: "/v1/ready" });
        expect(res.statusCode).toBe(503);
        expect(JSON.parse(res.payload)).toEqual({
          status: "not_ready",
          reason: "WALLET_MASTER_KEY must be non-empty",
        });
      } finally {
        await app.close();
      }
    });

    it("returns 503 when master key is too short", async () => {
      const app = await buildServer({
        walletMasterKey: "x".repeat(31),
      });
      await app.ready();
      try {
        const res = await app.inject({ method: "GET", url: "/v1/ready" });
        expect(res.statusCode).toBe(503);
        expect(JSON.parse(res.payload)).toEqual({
          status: "not_ready",
          reason: "WALLET_MASTER_KEY must be at least 32 characters",
        });
      } finally {
        await app.close();
      }
    });

    it("returns 200 when master key meets minimum strength", async () => {
      const app = await buildServer({ walletMasterKey: validKey });
      await app.ready();
      try {
        const res = await app.inject({ method: "GET", url: "/v1/ready" });
        expect(res.statusCode).toBe(200);
        expect(JSON.parse(res.payload)).toEqual({ status: "ready" });
      } finally {
        await app.close();
      }
    });
  });

  describe("with vitest default WALLET_MASTER_KEY", () => {
    let app: FastifyInstance;

    beforeAll(async () => {
      app = await buildServer();
      await app.ready();
    });

    afterAll(async () => {
      await app.close();
    });

    it("is ready when env supplies a valid key", async () => {
      const res = await app.inject({ method: "GET", url: "/v1/ready" });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.payload)).toEqual({ status: "ready" });
    });
  });
});
