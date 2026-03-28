import * as secp from "@noble/secp256k1";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bech32 } from "bech32";
import type { ChainAdapter, CreateWalletResult, SignResult } from "./adapter.js";
import {
  assertExactKeyMaterialLength,
  assertSupportedNetwork,
  parseMessageSignPayload,
} from "./adapter.js";

function hash160(data: Uint8Array): Uint8Array {
  return ripemd160(sha256(data));
}

function p2wpkhAddress(pubkeyCompressed: Uint8Array, network: string): string {
  const program = hash160(pubkeyCompressed);
  const hrp =
    network === "mainnet" || network === "bitcoin" || network === "livenet"
      ? "bc"
      : network === "testnet" || network === "signet"
        ? "tb"
        : "bcrt";
  const words = bech32.toWords(Buffer.from(program));
  return bech32.encode(hrp, [0, ...words]);
}

export function createBtcAdapter(): ChainAdapter {
  return {
    chain: "btc",

    async createWallet(network: string): Promise<CreateWalletResult> {
      const normalizedNetwork = assertSupportedNetwork("btc", network, [
        "mainnet",
        "bitcoin",
        "livenet",
        "testnet",
        "signet",
        "regtest",
      ]);
      const priv = secp.utils.randomSecretKey();
      const pub = secp.getPublicKey(priv, true);
      return {
        addressDefault: p2wpkhAddress(pub, normalizedNetwork),
        keyMaterial: Buffer.from(priv),
      };
    },

    async sign(keyMaterial: Buffer, payload: unknown): Promise<SignResult> {
      const message = parseMessageSignPayload(payload);
      const priv = assertExactKeyMaterialLength("btc", keyMaterial, 32);
      if (!secp.utils.isValidSecretKey(priv)) {
        throw new TypeError("btc keyMaterial is not a valid secp256k1 secret");
      }
      const msgBytes = new TextEncoder().encode(message);
      const digest = sha256(msgBytes);
      const sigBytes = await secp.signAsync(digest, priv, { prehash: false });
      return {
        signature: Buffer.from(sigBytes).toString("hex"),
      };
    },
  };
}
