import "dotenv/config";
import { join } from "node:path";

function parsePort(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return fallback;
  return n;
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") return fallback;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes") {
    return true;
  }
  if (normalized === "false" || normalized === "0" || normalized === "no") {
    return false;
  }
  return fallback;
}

function parseOptionalPath(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

export type WalletMasterKeyValidation =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Minimum wallet master key policy:
 * - non-empty
 * - at least 32 characters
 */
export function validateWalletMasterKeyStrength(
  raw: string | undefined,
): WalletMasterKeyValidation {
  const candidate = raw?.trim() ?? "";
  if (candidate.length === 0) {
    return { ok: false, reason: "WALLET_MASTER_KEY must be non-empty" };
  }
  if (candidate.length < 32) {
    return {
      ok: false,
      reason: "WALLET_MASTER_KEY must be at least 32 characters",
    };
  }
  return { ok: true };
}

export const config = {
  port: parsePort(process.env.PORT, 3000),
  nodeEnv: process.env.NODE_ENV ?? "development",
  databasePath:
    process.env.DATABASE_PATH?.trim() ||
    join(process.cwd(), "data", "agent-wallet.db"),
  /** Master secret for vault encryption (Argon2id + AES-256-GCM). Required for vault put/get. */
  walletMasterKey: process.env.WALLET_MASTER_KEY?.trim() ?? "",
  /** Directory root for encrypted vault blobs (`<vaultDirectory>/<agentId>/<ref>`). */
  vaultDirectory:
    process.env.VAULT_DIRECTORY?.trim() ||
    join(process.cwd(), "data", "vault"),
  /** When true, accepts `x-agent-id` as identity (tests only; never enable in production). */
  allowInsecureTestIdentity:
    process.env.ALLOW_INSECURE_TEST_IDENTITY === "true",
  /**
   * Optional TLS server key PEM path. TLS is enabled when both key and cert paths are set.
   */
  tlsKeyPath: parseOptionalPath(process.env.TLS_KEY_PATH),
  /** Optional TLS server certificate PEM path. */
  tlsCertPath: parseOptionalPath(process.env.TLS_CERT_PATH),
  /** Optional TLS CA bundle path used to validate client certificates. */
  tlsCaPath: parseOptionalPath(process.env.TLS_CA_PATH),
  /**
   * Whether to require mTLS client certificates (`requestCert` + `rejectUnauthorized`).
   * Defaults to true whenever TLS is enabled.
   */
  tlsRequireClientCert: parseBoolean(process.env.TLS_REQUIRE_CLIENT_CERT, true),
} as const;
