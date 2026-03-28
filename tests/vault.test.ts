import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateWalletMasterKeyStrength } from "../src/config.js";
import { decryptAesGcm, encryptAesGcm } from "../src/vault/crypto.js";
import { createFileVault } from "../src/vault/fileVault.js";

const testMasterKey = "test-vault-master-key-material-1234";

describe("vault / crypto", () => {
  it("encryptAesGcm round-trips plaintext", async () => {
    const plain = Buffer.from("secret-key-bytes", "utf8");
    const blob = await encryptAesGcm(plain, testMasterKey);
    const out = await decryptAesGcm(blob, testMasterKey);
    expect(out.equals(plain)).toBe(true);
  });

  it("decrypt fails when ciphertext is tampered", async () => {
    const blob = await encryptAesGcm("hello", testMasterKey);
    const tampered = Buffer.from(blob);
    tampered[tampered.length - 1] ^= 0xff;
    await expect(decryptAesGcm(tampered, testMasterKey)).rejects.toThrow();
  });

  it("decrypt fails with wrong master key", async () => {
    const blob = await encryptAesGcm("data", testMasterKey);
    await expect(decryptAesGcm(blob, "other-key")).rejects.toThrow();
  });

  it("decrypt fails with mismatched AAD context", async () => {
    const blob = await encryptAesGcm("ctx", testMasterKey, "agent:a/ref:1");
    await expect(
      decryptAesGcm(blob, testMasterKey, "agent:a/ref:2"),
    ).rejects.toThrow();
  });

  it("decrypt rejects too-short blob format", async () => {
    await expect(decryptAesGcm(Buffer.from([1, 2, 3]), testMasterKey)).rejects.toThrow(
      /ciphertext too short/,
    );
  });

  it("decrypt rejects unsupported version", async () => {
    const blob = await encryptAesGcm("versioned", testMasterKey);
    const wrongVersion = Buffer.from(blob);
    wrongVersion[0] = 99;
    await expect(decryptAesGcm(wrongVersion, testMasterKey)).rejects.toThrow(
      /unsupported format version/,
    );
  });
});

describe("config / wallet master key policy", () => {
  it("rejects empty and short keys", () => {
    expect(validateWalletMasterKeyStrength(undefined)).toEqual({
      ok: false,
      reason: "WALLET_MASTER_KEY must be non-empty",
    });
    expect(validateWalletMasterKeyStrength("   ")).toEqual({
      ok: false,
      reason: "WALLET_MASTER_KEY must be non-empty",
    });
    expect(validateWalletMasterKeyStrength("short-key-123")).toEqual({
      ok: false,
      reason: "WALLET_MASTER_KEY must be at least 32 characters",
    });
  });

  it("accepts keys with length >= 32", () => {
    expect(
      validateWalletMasterKeyStrength("12345678901234567890123456789012"),
    ).toEqual({ ok: true });
  });
});

describe("vault / fileVault", () => {
  let dir: string;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("put returns ref and get decrypts plaintext for same agent", async () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-vault-"));
    const vault = createFileVault({
      rootDir: dir,
      masterKey: testMasterKey,
    });
    const secret = Buffer.from([1, 2, 3, 4, 5]);
    const ref = await vault.put("agent-one", secret);
    expect(ref).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    const out = await vault.get("agent-one", ref);
    expect(out.equals(secret)).toBe(true);
  });

  it("cross-agent get does not read another agent blob", async () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-vault-"));
    const vault = createFileVault({
      rootDir: dir,
      masterKey: testMasterKey,
    });
    const ref = await vault.put("agent-a", "only-a");
    await expect(vault.get("agent-b", ref)).rejects.toThrow();
  });

  it("tampered vault file fails decrypt", async () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-vault-"));
    const vault = createFileVault({
      rootDir: dir,
      masterKey: testMasterKey,
    });
    const ref = await vault.put("agent-t", "payload");
    const filePath = join(dir, "agent-t", ref);
    const buf = readFileSync(filePath);
    buf[buf.length - 1] ^= 0x01;
    writeFileSync(filePath, buf);
    await expect(vault.get("agent-t", ref)).rejects.toThrow();
  });

  it("blob replay/swap across refs fails due to AAD binding", async () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-vault-"));
    const vault = createFileVault({
      rootDir: dir,
      masterKey: testMasterKey,
    });
    const refA = await vault.put("agent-replay", "secret-a");
    const refB = await vault.put("agent-replay", "secret-b");
    const pathA = join(dir, "agent-replay", refA);
    const pathB = join(dir, "agent-replay", refB);

    const blobA = readFileSync(pathA);
    const blobB = readFileSync(pathB);
    writeFileSync(pathA, blobB);
    writeFileSync(pathB, blobA);

    await expect(vault.get("agent-replay", refA)).rejects.toThrow();
    await expect(vault.get("agent-replay", refB)).rejects.toThrow();
  });

  it("createFileVault defers missing master key to put/get", async () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-vault-"));
    const vault = createFileVault({ rootDir: dir, masterKey: "" });
    await expect(vault.put("agent-x", "data")).rejects.toThrow(
      /WALLET_MASTER_KEY must be non-empty/,
    );
  });

  it("createFileVault defers weak master key to put/get", async () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-vault-"));
    const vault = createFileVault({ rootDir: dir, masterKey: "short-key" });
    await expect(vault.put("agent-x", "data")).rejects.toThrow(
      /WALLET_MASTER_KEY must be at least 32 characters/,
    );
  });

  it("rejects invalid path segments for agent and ref", async () => {
    dir = mkdtempSync(join(tmpdir(), "agent-wallet-vault-"));
    const vault = createFileVault({
      rootDir: dir,
      masterKey: testMasterKey,
    });

    await expect(vault.put("../agent", "x")).rejects.toThrow(/invalid agentId/);
    await expect(vault.get("agent-ok", "../ref")).rejects.toThrow(/invalid ref/);
    await expect(vault.get("bad/agent", "ref-ok")).rejects.toThrow(
      /invalid agentId/,
    );
  });

  it.skipIf(process.platform === "win32")(
    "writes restrictive permissions on directories and files",
    async () => {
      dir = mkdtempSync(join(tmpdir(), "agent-wallet-vault-"));
      const vault = createFileVault({
        rootDir: dir,
        masterKey: testMasterKey,
      });

      const ref = await vault.put("perm-agent", "perm-secret");
      const agentDirMode = statSync(join(dir, "perm-agent")).mode & 0o777;
      const blobMode = statSync(join(dir, "perm-agent", ref)).mode & 0o777;

      expect(agentDirMode).toBe(0o700);
      expect(blobMode).toBe(0o600);
    },
  );
});
