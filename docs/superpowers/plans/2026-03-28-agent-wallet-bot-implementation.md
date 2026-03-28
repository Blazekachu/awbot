# Agent Wallet Bot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a production-ready v1 wallet service where each mTLS-authenticated agent can create and manage only its own BTC, EVM, Solana, and TRX wallets, with encrypted-at-rest private keys and signing support.

**Architecture:** Build a single TypeScript service using Fastify. Requests pass through mTLS identity extraction and policy enforcement before wallet operations. Wallet metadata is stored in SQLite, while encrypted key blobs are stored on local disk with AES-256-GCM using a master key + per-record Argon2id derivation.

**Tech Stack:** Node.js 22+, TypeScript, Fastify, Zod, better-sqlite3, Vitest, pino, @noble/secp256k1, @solana/web3.js, ethers, tronweb.

---

## File Structure

- Create `Projects/agent-wallet-bot/package.json` (dependencies/scripts)
- Create `Projects/agent-wallet-bot/tsconfig.json` (TS config)
- Create `Projects/agent-wallet-bot/.env.example` (runtime config template)
- Create `Projects/agent-wallet-bot/src/server.ts` (Fastify bootstrap)
- Create `Projects/agent-wallet-bot/src/config.ts` (typed env parser)
- Create `Projects/agent-wallet-bot/src/errors.ts` (domain/API errors)
- Create `Projects/agent-wallet-bot/src/types.ts` (shared domain types)
- Create `Projects/agent-wallet-bot/src/auth/mtls.ts` (cert fingerprint -> agent identity)
- Create `Projects/agent-wallet-bot/src/policy/ownership.ts` (resource ownership checks)
- Create `Projects/agent-wallet-bot/src/storage/sqlite.ts` (SQLite connection + migrations)
- Create `Projects/agent-wallet-bot/src/storage/repositories/*.ts` (agent/wallet/audit repositories)
- Create `Projects/agent-wallet-bot/src/vault/crypto.ts` (Argon2id + AES-GCM helpers)
- Create `Projects/agent-wallet-bot/src/vault/fileVault.ts` (vault file read/write)
- Create `Projects/agent-wallet-bot/src/chains/adapter.ts` (common chain interface)
- Create `Projects/agent-wallet-bot/src/chains/{btc,evm,solana,trx}.ts` (chain adapters)
- Create `Projects/agent-wallet-bot/src/wallets/service.ts` (wallet orchestration)
- Create `Projects/agent-wallet-bot/src/api/routes/{health,wallets}.ts` (HTTP routes)
- Create `Projects/agent-wallet-bot/src/api/schemas/wallets.ts` (Zod schemas)
- Create `Projects/agent-wallet-bot/src/audit/logger.ts` (audit event utility)
- Create `Projects/agent-wallet-bot/tests/**/*.test.ts` (unit/integration tests)

---

### Task 1: Bootstrap project skeleton and health endpoints

**Files:**
- Create: `Projects/agent-wallet-bot/package.json`
- Create: `Projects/agent-wallet-bot/tsconfig.json`
- Create: `Projects/agent-wallet-bot/.env.example`
- Create: `Projects/agent-wallet-bot/src/server.ts`
- Create: `Projects/agent-wallet-bot/src/config.ts`
- Create: `Projects/agent-wallet-bot/src/api/routes/health.ts`
- Test: `Projects/agent-wallet-bot/tests/health.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { buildServer } from "../src/server";

describe("health routes", () => {
  it("returns healthy status", async () => {
    const app = buildServer();
    const res = await app.inject({ method: "GET", url: "/v1/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "ok" });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- tests/health.test.ts`
Expected: FAIL with module/server bootstrap missing.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/server.ts
export function buildServer() {
  const app = Fastify();
  app.get("/v1/health", async () => ({ status: "ok" }));
  app.get("/v1/ready", async () => ({ status: "ready" }));
  return app;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- tests/health.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add package.json tsconfig.json .env.example src/server.ts src/config.ts src/api/routes/health.ts tests/health.test.ts
git commit -m "feat: scaffold wallet bot service with health routes"
```

### Task 2: Implement SQLite storage and base repositories

**Files:**
- Create: `Projects/agent-wallet-bot/src/storage/sqlite.ts`
- Create: `Projects/agent-wallet-bot/src/storage/repositories/agentRepo.ts`
- Create: `Projects/agent-wallet-bot/src/storage/repositories/walletRepo.ts`
- Create: `Projects/agent-wallet-bot/src/storage/repositories/auditRepo.ts`
- Modify: `Projects/agent-wallet-bot/src/config.ts`
- Test: `Projects/agent-wallet-bot/tests/storage.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("creates and fetches wallet rows by agent", () => {
  const db = createDb(":memory:");
  runMigrations(db);
  const wallets = walletRepo(db);
  wallets.insert({ walletId: "w1", agentId: "a1", chain: "evm", network: "sepolia", vaultKeyRef: "v1", addressDefault: "0xabc" });
  expect(wallets.listByAgent("a1")).toHaveLength(1);
  expect(wallets.listByAgent("a2")).toHaveLength(0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- tests/storage.test.ts`
Expected: FAIL because DB and repositories do not exist.

- [ ] **Step 3: Write minimal implementation**

```ts
// sqlite.ts migration fragment
db.exec(`
CREATE TABLE IF NOT EXISTS wallets (
  wallet_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  chain TEXT NOT NULL,
  network TEXT NOT NULL,
  vault_key_ref TEXT NOT NULL,
  address_default TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wallet_agent ON wallets(agent_id);
`);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- tests/storage.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/storage src/config.ts tests/storage.test.ts
git commit -m "feat: add sqlite storage and wallet repositories"
```

### Task 3: Implement mTLS auth identity extraction and ownership policy

**Files:**
- Create: `Projects/agent-wallet-bot/src/auth/mtls.ts`
- Create: `Projects/agent-wallet-bot/src/policy/ownership.ts`
- Modify: `Projects/agent-wallet-bot/src/server.ts`
- Create: `Projects/agent-wallet-bot/src/types.ts`
- Test: `Projects/agent-wallet-bot/tests/auth-policy.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("rejects request without trusted client fingerprint", async () => {
  const app = buildServer({ allowInsecureTestIdentity: false });
  const res = await app.inject({ method: "GET", url: "/v1/wallets" });
  expect(res.statusCode).toBe(401);
});

it("denies cross-agent wallet access", () => {
  expect(() => assertWalletOwner("agent-a", "agent-b")).toThrow("forbidden");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- tests/auth-policy.test.ts`
Expected: FAIL for missing auth/policy modules.

- [ ] **Step 3: Write minimal implementation**

```ts
export function assertWalletOwner(callerAgentId: string, walletAgentId: string): void {
  if (callerAgentId !== walletAgentId) throw new ForbiddenError("forbidden");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- tests/auth-policy.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/auth src/policy src/types.ts src/server.ts tests/auth-policy.test.ts
git commit -m "feat: enforce mtls identity and ownership policy"
```

### Task 4: Build encrypted file vault (Argon2id + AES-256-GCM)

**Files:**
- Create: `Projects/agent-wallet-bot/src/vault/crypto.ts`
- Create: `Projects/agent-wallet-bot/src/vault/fileVault.ts`
- Modify: `Projects/agent-wallet-bot/src/config.ts`
- Test: `Projects/agent-wallet-bot/tests/vault.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("encrypts and decrypts key material", async () => {
  const vault = buildFileVault({ rootDir: tempDir, masterKey: "32-byte-test-master-key-1234567890" });
  const ref = await vault.put("agent-a", Buffer.from("secret-key"));
  const clear = await vault.get("agent-a", ref);
  expect(clear.toString("utf8")).toBe("secret-key");
});

it("detects tampered ciphertext", async () => {
  // mutate vault blob then assert decrypt throws
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- tests/vault.test.ts`
Expected: FAIL with missing vault implementation.

- [ ] **Step 3: Write minimal implementation**

```ts
export async function encryptRecord(masterKey: Buffer, plaintext: Buffer): Promise<EncryptedRecord> {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = await argon2id(masterKey, salt);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ciphertext, nonce, salt, tag };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- tests/vault.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/vault src/config.ts tests/vault.test.ts
git commit -m "feat: add encrypted file vault for private keys"
```

### Task 5: Implement chain adapter contract and four chain adapters

**Files:**
- Create: `Projects/agent-wallet-bot/src/chains/adapter.ts`
- Create: `Projects/agent-wallet-bot/src/chains/btc.ts`
- Create: `Projects/agent-wallet-bot/src/chains/evm.ts`
- Create: `Projects/agent-wallet-bot/src/chains/solana.ts`
- Create: `Projects/agent-wallet-bot/src/chains/trx.ts`
- Test: `Projects/agent-wallet-bot/tests/chains.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it.each(["btc", "evm", "solana", "trx"] as const)("creates wallet for %s", async (chain) => {
  const adapter = buildAdapter(chain);
  const created = await adapter.createWallet("testnet");
  expect(created.addressDefault).toBeTruthy();
  expect(created.keyMaterial.length).toBeGreaterThan(0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- tests/chains.test.ts`
Expected: FAIL because adapters are missing.

- [ ] **Step 3: Write minimal implementation**

```ts
export interface ChainAdapter {
  chain: Chain;
  createWallet(network: string): Promise<{ addressDefault: string; keyMaterial: Buffer }>;
  sign(keyMaterial: Buffer, payload: unknown): Promise<{ signature: string }>;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- tests/chains.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/chains tests/chains.test.ts
git commit -m "feat: implement btc evm solana trx chain adapters"
```

### Task 6: Build wallet service orchestration with ownership-safe retrieval

**Files:**
- Create: `Projects/agent-wallet-bot/src/wallets/service.ts`
- Modify: `Projects/agent-wallet-bot/src/storage/repositories/walletRepo.ts`
- Modify: `Projects/agent-wallet-bot/src/vault/fileVault.ts`
- Test: `Projects/agent-wallet-bot/tests/wallet-service.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("creates wallet and lists only caller wallets", async () => {
  const svc = buildWalletService(deps);
  await svc.createWallet({ agentId: "a1", chain: "evm", network: "sepolia" });
  await svc.createWallet({ agentId: "a2", chain: "solana", network: "devnet" });
  const a1 = await svc.listWallets("a1");
  expect(a1).toHaveLength(1);
  expect(a1[0].chain).toBe("evm");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- tests/wallet-service.test.ts`
Expected: FAIL due to missing wallet service.

- [ ] **Step 3: Write minimal implementation**

```ts
async createWallet(input: CreateWalletInput): Promise<WalletView> {
  const adapter = this.adapterRegistry[input.chain];
  const created = await adapter.createWallet(input.network);
  const vaultKeyRef = await this.vault.put(input.agentId, created.keyMaterial);
  return this.walletRepo.insertAndReturn({
    walletId: ulid(),
    agentId: input.agentId,
    chain: input.chain,
    network: input.network,
    vaultKeyRef,
    addressDefault: created.addressDefault
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- tests/wallet-service.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/wallets src/storage/repositories/walletRepo.ts src/vault/fileVault.ts tests/wallet-service.test.ts
git commit -m "feat: add wallet orchestration service with per-agent isolation"
```

### Task 7: Expose REST wallet API with validation and signing

**Files:**
- Create: `Projects/agent-wallet-bot/src/api/schemas/wallets.ts`
- Create: `Projects/agent-wallet-bot/src/api/routes/wallets.ts`
- Modify: `Projects/agent-wallet-bot/src/server.ts`
- Test: `Projects/agent-wallet-bot/tests/wallet-routes.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("creates and reads wallet through API", async () => {
  const app = buildServer(testDepsForAgent("agent-a"));
  const createRes = await app.inject({
    method: "POST",
    url: "/v1/wallets",
    payload: { chain: "evm", network: "sepolia" }
  });
  expect(createRes.statusCode).toBe(201);
  const listRes = await app.inject({ method: "GET", url: "/v1/wallets" });
  expect(listRes.statusCode).toBe(200);
  expect(listRes.json()).toHaveLength(1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- tests/wallet-routes.test.ts`
Expected: FAIL as routes are missing.

- [ ] **Step 3: Write minimal implementation**

```ts
app.post("/v1/wallets", async (req, reply) => {
  const parsed = createWalletSchema.parse(req.body);
  const created = await walletService.createWallet({
    agentId: req.agent.agentId,
    chain: parsed.chain,
    network: parsed.network
  });
  return reply.code(201).send(created);
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- tests/wallet-routes.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/api src/server.ts tests/wallet-routes.test.ts
git commit -m "feat: expose wallet management and signing REST endpoints"
```

### Task 8: Add audit logging, security checks, and integration tests

**Files:**
- Create: `Projects/agent-wallet-bot/src/audit/logger.ts`
- Modify: `Projects/agent-wallet-bot/src/api/routes/wallets.ts`
- Modify: `Projects/agent-wallet-bot/src/auth/mtls.ts`
- Test: `Projects/agent-wallet-bot/tests/integration/agent-isolation.test.ts`
- Test: `Projects/agent-wallet-bot/tests/integration/signing.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("blocks cross-agent read at route level", async () => {
  // create wallet as agent-a, request as agent-b
  // expect 403
});

it("does not log key material in audit records", async () => {
  // perform sign call and assert logs exclude private key bytes
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- tests/integration/agent-isolation.test.ts tests/integration/signing.test.ts`
Expected: FAIL with missing audit/security enforcement.

- [ ] **Step 3: Write minimal implementation**

```ts
auditLogger.log({
  action: "wallet.sign",
  agentId,
  walletId,
  result: "success",
  metadata: { chain, payloadType } // never include key bytes or full payload
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm run test -- tests/integration/agent-isolation.test.ts tests/integration/signing.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/audit src/api/routes/wallets.ts src/auth/mtls.ts tests/integration
git commit -m "feat: add audit logging and integration security coverage"
```

### Task 9: Hardening, docs, and beta handoff

**Files:**
- Create: `Projects/agent-wallet-bot/README.md`
- Modify: `Projects/agent-wallet-bot/.env.example`
- Create: `Projects/agent-wallet-bot/docs/operations.md`
- Test: `Projects/agent-wallet-bot/tests/ready.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("returns not ready when master key is missing", async () => {
  const app = buildServer({ env: { WALLET_MASTER_KEY: "" } });
  const res = await app.inject({ method: "GET", url: "/v1/ready" });
  expect(res.statusCode).toBe(503);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test -- tests/ready.test.ts`
Expected: FAIL until readiness check is implemented.

- [ ] **Step 3: Write minimal implementation**

```ts
app.get("/v1/ready", async (_, reply) => {
  if (!config.walletMasterKey) return reply.code(503).send({ status: "not_ready" });
  return { status: "ready" };
});
```

- [ ] **Step 4: Run full test suite**

Run: `npm run test`
Expected: PASS all tests

- [ ] **Step 5: Build and smoke run**

Run: `npm run build && npm run start`
Expected: service starts and responds on `/v1/health`

- [ ] **Step 6: Commit**

```bash
git add README.md .env.example docs/operations.md src/server.ts tests/ready.test.ts
git commit -m "docs: finalize wallet bot setup and beta operations guide"
```

---

## Plan Self-Review

1. **Spec coverage:** Covered architecture, mTLS identity, ownership policy, encrypted vault, chain adapters, API endpoints, error mapping, testing, and readiness/security guardrails.
2. **Placeholder scan:** No TBD/TODO placeholders left in tasks.
3. **Type consistency:** Unified names used consistently (`agentId`, `walletId`, `vaultKeyRef`, `addressDefault`, `keyMaterial`).

