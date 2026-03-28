import { z } from "zod";

export const chainSchema = z.enum(["btc", "evm", "solana", "trx"]);

export const createWalletBodySchema = z.object({
  chain: chainSchema,
  network: z.string().min(1, "network must be non-empty"),
});

export const signWalletBodySchema = z.object({
  kind: z.literal("message"),
  message: z.string().max(4096, "message too long"),
});

/** POST /v1/wallets/:walletId/address accepts an empty JSON object. */
export const walletAddressBodySchema = z.object({}).strict();
