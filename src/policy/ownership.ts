export class ForbiddenError extends Error {
  readonly statusCode = 403;

  constructor(message = "forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

/**
 * Ensures the authenticated agent is allowed to access a wallet row owned by {@link walletAgentId}.
 */
export function assertWalletOwnership(
  authenticatedAgentId: string,
  walletAgentId: string,
): void {
  if (authenticatedAgentId !== walletAgentId) {
    throw new ForbiddenError("wallet ownership mismatch");
  }
}
