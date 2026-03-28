import { Wallet } from "ethers";
import * as secp from "@noble/secp256k1";
import type { ChainAdapter, CreateWalletResult, SignResult } from "./adapter.js";
import { assertExactKeyMaterialLength, parseMessageSignPayload } from "./adapter.js";

export function createEvmAdapter(): ChainAdapter {
  return {
    chain: "evm",

    async createWallet(_network: string): Promise<CreateWalletResult> {
      const w = Wallet.createRandom();
      return {
        addressDefault: w.address,
        keyMaterial: Buffer.from(w.privateKey.slice(2), "hex"),
      };
    },

    async sign(keyMaterial: Buffer, payload: unknown): Promise<SignResult> {
      const message = parseMessageSignPayload(payload);
      const priv = assertExactKeyMaterialLength("evm", keyMaterial, 32);
      if (!secp.utils.isValidSecretKey(priv)) {
        throw new TypeError("evm keyMaterial is not a valid secp256k1 secret");
      }
      const w = new Wallet(`0x${Buffer.from(priv).toString("hex")}`);
      const signature = await w.signMessage(message);
      return { signature };
    },
  };
}
