import { createBtcAdapter } from "./btc.js";
import { createEvmAdapter } from "./evm.js";
import { createSolanaAdapter } from "./solana.js";
import { createTrxAdapter } from "./trx.js";

export type Chain = "btc" | "evm" | "solana" | "trx";

/** v1: personal message signing for all chains */
export type MessageSignPayload = {
  kind: "message";
  message: string;
};

export interface CreateWalletResult {
  addressDefault: string;
  keyMaterial: Buffer;
}

export interface SignResult {
  signature: string;
}

export interface ChainAdapter {
  chain: Chain;
  createWallet(network: string): Promise<CreateWalletResult>;
  sign(keyMaterial: Buffer, payload: unknown): Promise<SignResult>;
}

export function parseMessageSignPayload(payload: unknown): string {
  if (payload === null || typeof payload !== "object") {
    throw new TypeError("sign payload must be an object");
  }
  const o = payload as Record<string, unknown>;
  if (o.kind !== "message") {
    throw new TypeError("sign payload kind must be 'message'");
  }
  if (typeof o.message !== "string") {
    throw new TypeError("sign payload message must be a string");
  }
  return o.message;
}

export function normalizeNetwork(network: string): string {
  const normalized = network.trim().toLowerCase();
  if (!normalized) {
    throw new TypeError("network must be non-empty");
  }
  return normalized;
}

export function assertSupportedNetwork(
  chain: Chain,
  network: string,
  supported: readonly string[],
): string {
  const normalized = normalizeNetwork(network);
  if (!supported.includes(normalized)) {
    throw new TypeError(
      `unsupported ${chain} network '${network}', expected one of: ${supported.join(
        ", ",
      )}`,
    );
  }
  return normalized;
}

export function assertExactKeyMaterialLength(
  chain: Chain,
  keyMaterial: Buffer,
  expectedLength: number,
): Uint8Array {
  if (keyMaterial.length !== expectedLength) {
    throw new TypeError(
      `${chain} keyMaterial must be exactly ${expectedLength} bytes`,
    );
  }
  return new Uint8Array(keyMaterial);
}

export function buildAdapter(chain: Chain): ChainAdapter {
  switch (chain) {
    case "btc":
      return createBtcAdapter();
    case "evm":
      return createEvmAdapter();
    case "solana":
      return createSolanaAdapter();
    case "trx":
      return createTrxAdapter();
    default: {
      const _exhaustive: never = chain;
      throw new Error(`unsupported chain: ${_exhaustive}`);
    }
  }
}
