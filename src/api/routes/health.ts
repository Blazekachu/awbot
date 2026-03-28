import type { FastifyInstance, FastifyReply } from "fastify";
import { validateWalletMasterKeyStrength } from "../../config.js";

export type RegisterHealthRoutesOptions = {
  /** Effective vault master secret (same value used by {@link createFileVault}). */
  walletMasterKey: string;
};

export async function registerHealthRoutes(
  app: FastifyInstance,
  options: RegisterHealthRoutesOptions,
): Promise<void> {
  app.get("/v1/health", async () => ({ status: "ok" }));

  app.get("/v1/ready", async (_request, reply: FastifyReply) => {
    const keyCheck = validateWalletMasterKeyStrength(options.walletMasterKey);
    if (!keyCheck.ok) {
      return reply.code(503).send({
        status: "not_ready",
        reason: keyCheck.reason,
      });
    }
    return { status: "ready" };
  });
}
