import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAddress, verifyMessage } from "ethers";
import type { FastifyInstance } from "fastify";
import type { AuditEvent } from "../../src/audit/logger.js";
import {
  createAuditLogger,
  sanitizeMetadata,
} from "../../src/audit/logger.js";
import { buildServer } from "../../src/server.js";

const testMasterKey = "test-vault-master-key-material-1234";

/** Typical secp256k1 private key hex length (without 0x). */
const PRIVKEY_HEX_LEN = 64;

function headers(agentId: string): Record<string, string> {
  return { "x-agent-id": agentId };
}

function auditPayloadHasLeaks(json: string, secretMessage: string): boolean {
  if (json.includes(secretMessage)) {
    return true;
  }
  const hexKeyLike = new RegExp(`0x[a-fA-F0-9]{${PRIVKEY_HEX_LEN}}`);
  if (hexKeyLike.test(json)) {
    return true;
  }
  if (json.includes("keyMaterial") || json.includes("privateKey")) {
    return true;
  }
  return false;
}

describe("integration: signing and audit hygiene", () => {
  let dir: string;
  let app: FastifyInstance;
  const auditEvents: AuditEvent[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-signing-"));
    const audit = createAuditLogger({
      sink: (e) => {
        auditEvents.push(e);
      },
    });
    app = await buildServer({
      nodeEnv: "test",
      allowInsecureTestIdentity: true,
      databasePath: join(dir, "app.db"),
      vaultDirectory: join(dir, "vault"),
      walletMasterKey: testMasterKey,
      auditLogger: audit,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("verifies EVM personal_sign output and audit stream omits secrets", async () => {
    const agent = "signing-integration-agent";
    const secretMessage =
      "unique-signing-payload-do-not-log-7f3c9e2a1b4d8e6c";

    const created = await app.inject({
      method: "POST",
      url: "/v1/wallets",
      headers: { ...headers(agent), "content-type": "application/json" },
      payload: { chain: "evm", network: "testnet" },
    });
    expect(created.statusCode).toBe(201);
    const w = JSON.parse(created.payload) as {
      walletId: string;
      addressDefault: string;
    };

    const signRes = await app.inject({
      method: "POST",
      url: `/v1/wallets/${w.walletId}/sign`,
      headers: { ...headers(agent), "content-type": "application/json" },
      payload: { kind: "message", message: secretMessage },
    });
    expect(signRes.statusCode).toBe(200);
    const { signature } = JSON.parse(signRes.payload) as { signature: string };
    expect(getAddress(verifyMessage(secretMessage, signature))).toBe(
      getAddress(w.addressDefault),
    );

    const auditJson = JSON.stringify(auditEvents);
    expect(auditPayloadHasLeaks(auditJson, secretMessage)).toBe(false);

    const signAudits = auditEvents.filter((e) => e.action === "wallet.sign");
    expect(signAudits.length).toBeGreaterThanOrEqual(2);
    const completed = signAudits.find(
      (e) => e.outcome === "success" && e.metadata?.signatureLength != null,
    );
    expect(completed).toBeDefined();
    expect(completed!.metadata).not.toHaveProperty("message");
    expect(completed!.metadata).not.toHaveProperty("privateKey");
    expect(completed!.metadata).not.toHaveProperty("keyMaterial");
  });
});

describe("sanitizeMetadata", () => {
  it("redacts key-like fields, buffers, and message bodies", () => {
    const sanitized = sanitizeMetadata({
      walletId: "w1",
      message: "super-secret",
      keyMaterial: Buffer.from("deadbeef", "hex"),
      nested: { privateKey: "x" },
      longBlob: "x".repeat(200),
    });
    expect(sanitized).toMatchObject({
      walletId: "w1",
      message: { redacted: true, length: 12 },
      keyMaterial: "[REDACTED]",
      nested: { privateKey: "[REDACTED]" },
      longBlob: { redacted: true, length: 200 },
    });
  });

  it("redacts Buffer/Uint8Array values nested inside arrays and objects", () => {
    const buf = Buffer.from([222, 173, 190, 239]);
    const u8 = new Uint8Array([1, 2, 3, 4]);
    const sanitized = sanitizeMetadata({
      arrBuffers: [buf, Buffer.from([170, 187])],
      arrUint8: [u8, new Uint8Array([9, 8])],
      nested: {
        deep: [[buf], [{ value: u8 }]],
      },
    });

    expect(sanitized).toMatchObject({
      arrBuffers: [
        { redacted: true, byteLength: 4 },
        { redacted: true, byteLength: 2 },
      ],
      arrUint8: [
        { redacted: true, byteLength: 4 },
        { redacted: true, byteLength: 2 },
      ],
      nested: {
        deep: [[{ redacted: true, byteLength: 4 }], [{ value: { redacted: true, byteLength: 4 } }]],
      },
    });

    const json = JSON.stringify(sanitized);
    expect(json).not.toContain("[222,173,190,239]");
    expect(json).not.toContain("[170,187]");
    expect(json).not.toContain("[1,2,3,4]");
    expect(json).not.toContain("[9,8]");
  });
});
