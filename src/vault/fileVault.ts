import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { config, validateWalletMasterKeyStrength } from "../config.js";
import { decryptAesGcm, encryptAesGcm } from "./crypto.js";

export class VaultConfigurationError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "VaultConfigurationError";
  }
}

export type FileVaultOptions = {
  rootDir?: string;
  masterKey?: string;
};

function assertVaultMasterKeyConfigured(masterKey: string): void {
  const validation = validateWalletMasterKeyStrength(masterKey);
  if (!validation.ok) {
    throw new VaultConfigurationError(validation.reason);
  }
}

function assertSafeSegment(id: string, label: string): void {
  if (id === "" || id === "." || id === "..") {
    throw new Error(`vault: invalid ${label}`);
  }
  if (
    id.includes("..") ||
    id.includes("/") ||
    id.includes("\\") ||
    id.includes("\0")
  ) {
    throw new Error(`vault: invalid ${label}`);
  }
}

export type FileVault = {
  put(
    agentId: string,
    keyMaterial: Buffer | Uint8Array | string,
  ): Promise<string>;
  get(agentId: string, ref: string): Promise<Buffer>;
};

function buildVaultAad(agentId: string, ref: string): string {
  return `vault:v1:${agentId}:${ref}`;
}

/**
 * File-backed vault: one encrypted blob per `put`, stored under `rootDir/<agentId>/<ref>`.
 * Cross-agent reads fail because paths are scoped by `agentId`.
 */
export function createFileVault(options?: FileVaultOptions): FileVault {
  const rootDir = options?.rootDir ?? config.vaultDirectory;
  const masterKey = options?.masterKey ?? config.walletMasterKey;

  return {
    async put(agentId, keyMaterial) {
      assertVaultMasterKeyConfigured(masterKey);
      assertSafeSegment(agentId, "agentId");
      const ref = randomUUID();
      const dir = join(rootDir, agentId);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const blob = await encryptAesGcm(
        keyMaterial,
        masterKey,
        buildVaultAad(agentId, ref),
      );
      await writeFile(join(dir, ref), blob, { mode: 0o600 });
      return ref;
    },

    async get(agentId, ref) {
      assertVaultMasterKeyConfigured(masterKey);
      assertSafeSegment(agentId, "agentId");
      assertSafeSegment(ref, "ref");
      const path = join(rootDir, agentId, ref);
      const blob = await readFile(path);
      return decryptAesGcm(blob, masterKey, buildVaultAad(agentId, ref));
    },
  };
}
