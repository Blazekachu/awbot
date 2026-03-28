import { ed25519 } from "@noble/curves/ed25519.js";
import { Keypair } from "@solana/web3.js";
import type { ChainAdapter, CreateWalletResult, SignResult } from "./adapter.js";
import { assertExactKeyMaterialLength, parseMessageSignPayload } from "./adapter.js";

export function createSolanaAdapter(): ChainAdapter {
  return {
    chain: "solana",

    async createWallet(_network: string): Promise<CreateWalletResult> {
      const kp = Keypair.generate();
      return {
        addressDefault: kp.publicKey.toBase58(),
        keyMaterial: Buffer.from(kp.secretKey),
      };
    },

    async sign(keyMaterial: Buffer, payload: unknown): Promise<SignResult> {
      const message = parseMessageSignPayload(payload);
      const sk = assertExactKeyMaterialLength("solana", keyMaterial, 64);
      const kp = Keypair.fromSecretKey(sk);
      const msgBytes = new TextEncoder().encode(message);
      const sig = ed25519.sign(msgBytes, kp.secretKey.slice(0, 32));
      return {
        signature: Buffer.from(sig).toString("base64"),
      };
    },
  };
}
