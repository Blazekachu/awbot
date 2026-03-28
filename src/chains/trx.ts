import { generateAccount, signBytes } from "tronweb/utils";
import * as secp from "@noble/secp256k1";
import type { ChainAdapter, CreateWalletResult, SignResult } from "./adapter.js";
import { assertExactKeyMaterialLength, parseMessageSignPayload } from "./adapter.js";

export function createTrxAdapter(): ChainAdapter {
  return {
    chain: "trx",

    async createWallet(_network: string): Promise<CreateWalletResult> {
      const acc = generateAccount();
      return {
        addressDefault: acc.address.base58,
        keyMaterial: Buffer.from(acc.privateKey, "hex"),
      };
    },

    async sign(keyMaterial: Buffer, payload: unknown): Promise<SignResult> {
      const message = parseMessageSignPayload(payload);
      const priv = assertExactKeyMaterialLength("trx", keyMaterial, 32);
      if (!secp.utils.isValidSecretKey(priv)) {
        throw new TypeError("trx keyMaterial is not a valid secp256k1 secret");
      }
      const privHex = Buffer.from(priv).toString("hex");
      const contents = Array.from(new TextEncoder().encode(message));
      const sig = signBytes(privHex, contents);
      return { signature: sig };
    },
  };
}
