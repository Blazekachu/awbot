import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";
import type { AgentIdentity } from "../types.js";

export type ResolveIdentityOptions = {
  allowInsecureTestIdentity: boolean;
  nodeEnv: string;
};

const TEST_AGENT_HEADER = "x-agent-id";

/**
 * Resolves a trusted caller identity from mTLS (production) or, when enabled,
 * the {@link TEST_AGENT_HEADER} header for tests only.
 */
export function resolveTrustedIdentity(
  request: FastifyRequest,
  options: ResolveIdentityOptions,
): AgentIdentity | null {
  const allowTestHeaderIdentity =
    options.nodeEnv === "test" && options.allowInsecureTestIdentity;

  if (allowTestHeaderIdentity) {
    const raw = request.headers[TEST_AGENT_HEADER];
    const headerVal = Array.isArray(raw) ? raw[0] : raw;
    const trimmed = headerVal?.trim();
    if (trimmed) {
      return { agentId: trimmed, source: "test-header" };
    }
  }

  const socket = request.raw.socket;
  // Node sets `authorized` false when the peer chain fails validation (unknown CA,
  // hostname mismatch, revocation via CRL/OCSP when configured, etc.). Never treat
  // a certificate as trusted unless the TLS layer has accepted it.
  if (isTlsSocketLike(socket) && socket.encrypted && socket.authorized) {
    const cert = socket.getPeerCertificate(false);
    if (cert && Object.keys(cert).length > 0) {
      const fingerprint = cert.fingerprint256;
      if (typeof fingerprint === "string" && fingerprint.trim()) {
        return { agentId: fingerprint.trim(), source: "mtls" };
      }
    }
  }

  return null;
}

export function createRequireTrustedIdentityHook(
  options: ResolveIdentityOptions,
): preHandlerHookHandler {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const identity = resolveTrustedIdentity(request, options);
    if (!identity) {
      return reply.code(401).send({ error: "unauthorized" });
    }
    request.agentContext = { identity };
  };
}

type MaybeTlsSocket = {
  encrypted?: boolean;
  authorized?: boolean;
  getPeerCertificate: (detailed?: boolean) => { fingerprint256?: unknown };
};

function isTlsSocketLike(socket: unknown): socket is MaybeTlsSocket {
  return (
    typeof socket === "object" &&
    socket !== null &&
    "getPeerCertificate" in socket &&
    typeof (socket as { getPeerCertificate?: unknown }).getPeerCertificate ===
      "function"
  );
}
