import "./types.js";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { ServerOptions as TlsServerOptions } from "node:https";
import { registerHealthRoutes } from "./api/routes/health.js";
import { registerWalletRoutes } from "./api/routes/wallets.js";
import {
  createAuditLogger,
  createNoopAuditLogger,
  type AuditLogger,
} from "./audit/logger.js";
import { createRequireTrustedIdentityHook } from "./auth/mtls.js";
import { config } from "./config.js";
import { openDatabase, type SqliteDb } from "./storage/sqlite.js";
import { createFileVault } from "./vault/fileVault.js";
import { createWalletService } from "./wallets/service.js";

export type BuildServerOptions = {
  allowInsecureTestIdentity?: boolean;
  nodeEnv?: string;
  /** Override persisted DB path (default: {@link config.databasePath}). */
  databasePath?: string;
  /** Override vault root directory (default: {@link config.vaultDirectory}). */
  vaultDirectory?: string;
  /** Override vault master secret (default: {@link config.walletMasterKey}). */
  walletMasterKey?: string;
  /** Optional audit sink (defaults to console in non-test, no-op in test). */
  auditLogger?: AuditLogger;
  /** Optional TLS server private key (PEM) path override. */
  tlsKeyPath?: string;
  /** Optional TLS server certificate (PEM) path override. */
  tlsCertPath?: string;
  /** Optional TLS CA bundle (PEM) path override for client-cert validation. */
  tlsCaPath?: string;
  /** Require client certs when TLS is enabled (default true). */
  tlsRequireClientCert?: boolean;
  /** Optional per-agent wallet-route rate limit max requests per window. */
  walletRouteRateLimitMaxRequests?: number;
  /** Optional per-agent wallet-route rate-limit window in milliseconds. */
  walletRouteRateLimitWindowMs?: number;
};

type TlsRuntimeConfig = {
  keyPath?: string;
  certPath?: string;
  caPath?: string;
  requireClientCert: boolean;
};

export function buildHttpsOptions(
  tls: TlsRuntimeConfig,
): TlsServerOptions | undefined {
  if (!tls.keyPath || !tls.certPath) {
    return undefined;
  }

  const key = readFileSync(tls.keyPath);
  const cert = readFileSync(tls.certPath);
  const ca = tls.caPath ? readFileSync(tls.caPath) : undefined;

  return {
    key,
    cert,
    ca,
    requestCert: tls.requireClientCert,
    rejectUnauthorized: tls.requireClientCert,
  };
}

export async function buildServer(options?: BuildServerOptions) {
  const nodeEnv = options?.nodeEnv ?? config.nodeEnv;
  const allowInsecureTestIdentity =
    options?.allowInsecureTestIdentity ?? config.allowInsecureTestIdentity;

  const https = buildHttpsOptions({
    keyPath: options?.tlsKeyPath ?? config.tlsKeyPath,
    certPath: options?.tlsCertPath ?? config.tlsCertPath,
    caPath: options?.tlsCaPath ?? config.tlsCaPath,
    requireClientCert:
      options?.tlsRequireClientCert ?? config.tlsRequireClientCert,
  });
  const app = (https
    ? Fastify({ logger: nodeEnv !== "test", https })
    : Fastify({ logger: nodeEnv !== "test" })) as FastifyInstance;

  const walletMasterKey = options?.walletMasterKey ?? config.walletMasterKey;
  await registerHealthRoutes(app, { walletMasterKey });

  const databasePath = options?.databasePath ?? config.databasePath;
  const db: SqliteDb = openDatabase(databasePath);
  app.addHook("onClose", async () => {
    db.close();
  });

  const vault = createFileVault({
    rootDir: options?.vaultDirectory ?? config.vaultDirectory,
    masterKey: walletMasterKey,
  });
  const walletService = createWalletService({ db, vault });

  const audit: AuditLogger =
    options?.auditLogger ??
    (nodeEnv === "test"
      ? createNoopAuditLogger()
      : createAuditLogger());

  const requireTrustedIdentity = createRequireTrustedIdentityHook({
    allowInsecureTestIdentity,
    nodeEnv,
  });

  await registerWalletRoutes(app, {
    walletService,
    requireTrustedIdentity,
    audit,
    rateLimit: {
      maxRequestsPerWindow: options?.walletRouteRateLimitMaxRequests,
      windowMs: options?.walletRouteRateLimitWindowMs,
    },
  });

  return app;
}

async function start() {
  const app = await buildServer();
  await app.listen({ port: config.port, host: "0.0.0.0" });
}

const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (isMain) {
  start().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
