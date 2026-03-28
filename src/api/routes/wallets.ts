import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerHookHandler,
} from "fastify";
import {
  createWalletBodySchema,
  signWalletBodySchema,
  walletAddressBodySchema,
} from "../schemas/wallets.js";
import {
  WalletNotFoundError,
  type WalletService,
} from "../../wallets/service.js";
import { VaultConfigurationError } from "../../vault/fileVault.js";
import type { ZodError } from "zod";
import type {
  AuditLogger,
  WalletAuditEmitInput,
} from "../../audit/logger.js";

export type RegisterWalletRoutesDeps = {
  walletService: WalletService;
  requireTrustedIdentity: preHandlerHookHandler;
  audit: AuditLogger;
  rateLimit?: {
    maxRequestsPerWindow?: number;
    windowMs?: number;
  };
};

function sendValidationError(reply: FastifyReply, error: ZodError) {
  return reply.code(422).send({
    error: "validation_error",
    details: error.flatten(),
  });
}

function sendSanitizedValidationError(reply: FastifyReply) {
  return reply.code(422).send({
    error: "validation_error",
  });
}

function agentId(request: FastifyRequest): string {
  return request.agentContext!.identity.agentId;
}

function emitWalletAudit(
  audit: AuditLogger,
  request: FastifyRequest,
  event: WalletAuditEmitInput,
): void {
  const { identity } = request.agentContext!;
  audit.emit({
    ...event,
    agentId: identity.agentId,
    identitySource: identity.source,
  });
}

function handleWalletRouteError(reply: FastifyReply, error: unknown) {
  if (error instanceof VaultConfigurationError) {
    return reply.code(503).send({
      error: "not_ready",
      reason: error.message,
    });
  }
  if (error instanceof WalletNotFoundError) {
    return reply.code(404).send({ error: "not_found" });
  }
  if (error instanceof TypeError) {
    return sendSanitizedValidationError(reply);
  }
  throw error;
}

function createPerAgentRateLimitHook(options?: {
  maxRequestsPerWindow?: number;
  windowMs?: number;
}): preHandlerHookHandler {
  const maxRequests = options?.maxRequestsPerWindow ?? 1000;
  const windowMs = options?.windowMs ?? 60_000;
  const buckets = new Map<string, { count: number; windowStartedAt: number }>();

  return async (request, reply) => {
    const now = Date.now();
    const caller = request.agentContext?.identity.agentId ?? "unknown";
    const current = buckets.get(caller);

    if (!current || now - current.windowStartedAt >= windowMs) {
      buckets.set(caller, { count: 1, windowStartedAt: now });
      return;
    }

    if (current.count >= maxRequests) {
      return reply.code(429).send({ error: "rate_limited" });
    }

    current.count += 1;
  };
}

export async function registerWalletRoutes(
  app: FastifyInstance,
  deps: RegisterWalletRoutesDeps,
): Promise<void> {
  const { walletService, requireTrustedIdentity, audit, rateLimit } = deps;
  const enforcePerAgentRateLimit = createPerAgentRateLimitHook(rateLimit);
  const protectedRoute = {
    preHandler: [requireTrustedIdentity, enforcePerAgentRateLimit],
  };

  app.post(
    "/v1/wallets",
    protectedRoute,
    async (request, reply) => {
      const parsed = createWalletBodySchema.safeParse(request.body);
      if (!parsed.success) {
        emitWalletAudit(audit, request, {
          action: "wallet.create",
          outcome: "failure",
          metadata: { reason: "validation_error" },
        });
        return sendValidationError(reply, parsed.error);
      }
      try {
        emitWalletAudit(audit, request, {
          action: "wallet.create",
          outcome: "attempt",
          metadata: {
            chain: parsed.data.chain,
            network: parsed.data.network,
          },
        });
        const view = await walletService.createWallet({
          agentId: agentId(request),
          chain: parsed.data.chain,
          network: parsed.data.network,
        });
        emitWalletAudit(audit, request, {
          action: "wallet.create",
          outcome: "success",
          metadata: {
            chain: view.chain,
            network: view.network,
            walletId: view.walletId,
          },
        });
        return reply.code(201).send(view);
      } catch (error) {
        emitWalletAudit(audit, request, {
          action: "wallet.create",
          outcome: "failure",
          metadata: {
            chain: parsed.data.chain,
            network: parsed.data.network,
            errorName:
              error instanceof Error ? error.name : "unknown_error",
          },
        });
        return handleWalletRouteError(reply, error);
      }
    },
  );

  app.get(
    "/v1/wallets",
    protectedRoute,
    async (request) => {
      try {
        emitWalletAudit(audit, request, {
          action: "wallet.list",
          outcome: "attempt",
        });
        const wallets = await walletService.listWallets(agentId(request));
        emitWalletAudit(audit, request, {
          action: "wallet.list",
          outcome: "success",
          metadata: { walletCount: wallets.length },
        });
        return { wallets };
      } catch (error) {
        emitWalletAudit(audit, request, {
          action: "wallet.list",
          outcome: "failure",
          metadata: {
            errorName:
              error instanceof Error ? error.name : "unknown_error",
          },
        });
        throw error;
      }
    },
  );

  app.get(
    "/v1/wallets/:walletId",
    protectedRoute,
    async (request, reply) => {
      const { walletId } = request.params as { walletId: string };
      emitWalletAudit(audit, request, {
        action: "wallet.get",
        outcome: "attempt",
        metadata: { walletId },
      });
      try {
        const view = await walletService.getWallet(agentId(request), walletId);
        emitWalletAudit(audit, request, {
          action: "wallet.get",
          outcome: "success",
          metadata: { walletId, chain: view.chain },
        });
        return view;
      } catch (error) {
        if (error instanceof WalletNotFoundError) {
          emitWalletAudit(audit, request, {
            action: "wallet.get",
            outcome: "failure",
            metadata: { walletId, reason: "not_found" },
          });
        } else {
          emitWalletAudit(audit, request, {
            action: "wallet.get",
            outcome: "failure",
            metadata: {
              walletId,
              errorName:
                error instanceof Error ? error.name : "unknown_error",
            },
          });
        }
        return handleWalletRouteError(reply, error);
      }
    },
  );

  app.post(
    "/v1/wallets/:walletId/sign",
    protectedRoute,
    async (request, reply) => {
      const { walletId } = request.params as { walletId: string };
      const parsed = signWalletBodySchema.safeParse(request.body);
      if (!parsed.success) {
        emitWalletAudit(audit, request, {
          action: "wallet.sign",
          outcome: "failure",
          metadata: { walletId, reason: "validation_error" },
        });
        return sendValidationError(reply, parsed.error);
      }
      const messageLength = parsed.data.message.length;
      emitWalletAudit(audit, request, {
        action: "wallet.sign",
        outcome: "attempt",
        metadata: {
          walletId,
          signKind: parsed.data.kind,
          messageLength,
        },
      });
      try {
        const result = await walletService.signWithWallet(
          agentId(request),
          walletId,
          parsed.data,
        );
        emitWalletAudit(audit, request, {
          action: "wallet.sign",
          outcome: "success",
          metadata: {
            walletId,
            signKind: parsed.data.kind,
            messageLength,
            signatureLength: result.signature.length,
          },
        });
        return result;
      } catch (error) {
        if (error instanceof WalletNotFoundError) {
          emitWalletAudit(audit, request, {
            action: "wallet.sign",
            outcome: "failure",
            metadata: {
              walletId,
              signKind: parsed.data.kind,
              messageLength,
              reason: "not_found",
            },
          });
        } else {
          emitWalletAudit(audit, request, {
            action: "wallet.sign",
            outcome: "failure",
            metadata: {
              walletId,
              signKind: parsed.data.kind,
              messageLength,
              errorName:
                error instanceof Error ? error.name : "unknown_error",
            },
          });
        }
        return handleWalletRouteError(reply, error);
      }
    },
  );

  app.post(
    "/v1/wallets/:walletId/address",
    protectedRoute,
    async (request, reply) => {
      const { walletId } = request.params as { walletId: string };
      const parsed = walletAddressBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        emitWalletAudit(audit, request, {
          action: "wallet.address",
          outcome: "failure",
          metadata: { walletId, reason: "validation_error" },
        });
        return sendValidationError(reply, parsed.error);
      }
      emitWalletAudit(audit, request, {
        action: "wallet.address",
        outcome: "attempt",
        metadata: { walletId },
      });
      try {
        const view = await walletService.getWallet(
          agentId(request),
          walletId,
        );
        emitWalletAudit(audit, request, {
          action: "wallet.address",
          outcome: "success",
          metadata: { walletId, chain: view.chain },
        });
        return { address: view.addressDefault };
      } catch (error) {
        if (error instanceof WalletNotFoundError) {
          emitWalletAudit(audit, request, {
            action: "wallet.address",
            outcome: "failure",
            metadata: { walletId, reason: "not_found" },
          });
        } else {
          emitWalletAudit(audit, request, {
            action: "wallet.address",
            outcome: "failure",
            metadata: {
              walletId,
              errorName:
                error instanceof Error ? error.name : "unknown_error",
            },
          });
        }
        return handleWalletRouteError(reply, error);
      }
    },
  );
}
