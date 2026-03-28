import type { AgentIdentitySource } from "../types.js";

export type AuditOutcome = "attempt" | "success" | "failure";

export type WalletAuditAction =
  | "wallet.create"
  | "wallet.list"
  | "wallet.get"
  | "wallet.sign"
  | "wallet.address";

export type AuditEvent = {
  ts: number;
  action: WalletAuditAction;
  outcome: AuditOutcome;
  agentId: string;
  identitySource: AgentIdentitySource;
  metadata?: Record<string, unknown>;
};

const SENSITIVE_KEY_SUBSTRINGS = [
  "private",
  "secret",
  "password",
  "mnemonic",
  "seed",
  "keymaterial",
  "key_material",
  "privkey",
  "xprv",
  "apikey",
  "api_key",
  "token",
  "authorization",
  "bearer",
] as const;

function keyLooksSensitive(key: string): boolean {
  const compact = key.replace(/[\s_-]/g, "").toLowerCase();
  return SENSITIVE_KEY_SUBSTRINGS.some((s) => compact.includes(s));
}

function redactLargeString(value: string): unknown {
  if (value.length <= 128) {
    return value;
  }
  return { redacted: true, length: value.length };
}

function sanitizeValue(value: unknown, keyHint?: string): unknown {
  if (keyHint && keyLooksSensitive(keyHint)) {
    return "[REDACTED]";
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    return { redacted: true, byteLength: value.length };
  }
  if (value instanceof Uint8Array) {
    return { redacted: true, byteLength: value.byteLength };
  }
  if (typeof value === "string") {
    if (keyHint === "message" || keyHint === "payload" || keyHint === "body") {
      return { redacted: true, length: value.length };
    }
    return redactLargeString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item));
  }
  if (typeof value === "object") {
    const nested = sanitizeObject(value as Record<string, unknown>);
    return Object.keys(nested).length > 0 ? nested : undefined;
  }
  return value;
}

function sanitizeObject(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const sanitized = sanitizeValue(value, key);
    if (sanitized !== undefined) {
      out[key] = sanitized;
    }
  }
  return out;
}

/**
 * Produces audit-safe metadata: strips key material, truncates or drops large blobs,
 * and redacts known sensitive field names (including nested keys).
 */
export function sanitizeMetadata(
  input: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!input || Object.keys(input).length === 0) {
    return undefined;
  }
  const out = sanitizeObject(input);
  return Object.keys(out).length > 0 ? out : undefined;
}

export type AuditLogger = {
  emit(event: Omit<AuditEvent, "ts">): void;
};

/** Fields routes supply before the request identity is merged in. */
export type WalletAuditEmitInput = Omit<
  AuditEvent,
  "ts" | "agentId" | "identitySource"
>;

function defaultSink(event: AuditEvent): void {
  // Structured single-line record for log pipelines.
  console.log(JSON.stringify({ type: "audit", ...event }));
}

export function createAuditLogger(options?: {
  sink?: (event: AuditEvent) => void;
}): AuditLogger {
  const sink = options?.sink ?? defaultSink;
  return {
    emit(partial) {
      const event: AuditEvent = {
        ts: Date.now(),
        action: partial.action,
        outcome: partial.outcome,
        agentId: partial.agentId,
        identitySource: partial.identitySource,
        metadata: sanitizeMetadata(partial.metadata),
      };
      sink(event);
    },
  };
}

/** No-op logger for tests that do not care about audit side effects. */
export function createNoopAuditLogger(): AuditLogger {
  return {
    emit() {},
  };
}
