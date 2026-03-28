import * as secp from "@noble/secp256k1";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { getAddress, verifyMessage } from "ethers";
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { buildAdapter } from "../src/chains/adapter.js";

describe("chain adapters", () => {
  it.each(["btc", "evm", "solana", "trx"] as const)(
    "creates wallet for %s",
    async (chain) => {
      const adapter = buildAdapter(chain);
      const created = await adapter.createWallet("testnet");
      expect(created.addressDefault).toBeTruthy();
      expect(created.keyMaterial.length).toBeGreaterThan(0);
    },
  );

  it.each(["btc", "evm", "solana", "trx"] as const)(
    "sign returns non-empty signature for %s",
    async (chain) => {
      const adapter = buildAdapter(chain);
      const { keyMaterial } = await adapter.createWallet("testnet");
      const { signature } = await adapter.sign(keyMaterial, {
        kind: "message",
        message: "hello agent-wallet",
      });
      expect(signature.length).toBeGreaterThan(0);
    },
  );

  it("btc rejects unsupported network strings", async () => {
    const adapter = buildAdapter("btc");
    await expect(adapter.createWallet("devnet")).rejects.toThrow(
      /unsupported btc network/i,
    );
    await expect(adapter.createWallet("")).rejects.toThrow(
      /network must be non-empty/i,
    );
  });

  it.each(["btc", "evm", "solana", "trx"] as const)(
    "%s sign rejects malformed payload",
    async (chain) => {
      const adapter = buildAdapter(chain);
      const { keyMaterial } = await adapter.createWallet("testnet");
      await expect(adapter.sign(keyMaterial, null)).rejects.toThrow();
      await expect(
        adapter.sign(keyMaterial, { kind: "not-message", message: "x" }),
      ).rejects.toThrow();
      await expect(adapter.sign(keyMaterial, { kind: "message" })).rejects.toThrow();
    },
  );

  it.each([
    ["btc", Buffer.alloc(31)],
    ["evm", Buffer.alloc(31)],
    ["solana", Buffer.alloc(63)],
    ["trx", Buffer.alloc(31)],
  ] as const)("%s sign rejects malformed key material", async (chain, badKey) => {
    const adapter = buildAdapter(chain);
    await expect(
      adapter.sign(badKey, { kind: "message", message: "invalid key test" }),
    ).rejects.toThrow();
  });

  it.each(["btc", "trx"] as const)(
    "%s sign rejects out-of-range secp256k1 key material",
    async (chain) => {
      const adapter = buildAdapter(chain);
      await expect(
        adapter.sign(Buffer.alloc(32), {
          kind: "message",
          message: "invalid zero key",
        }),
      ).rejects.toThrow(/not a valid secp256k1 secret/i);
    },
  );

  it("btc signature verifies with derived public key", async () => {
    const adapter = buildAdapter("btc");
    const message = "btc correctness";
    const { keyMaterial } = await adapter.createWallet("testnet");
    const { signature } = await adapter.sign(keyMaterial, {
      kind: "message",
      message,
    });
    const digest = sha256(new TextEncoder().encode(message));
    const pub = secp.getPublicKey(new Uint8Array(keyMaterial), true);
    const sig = Buffer.from(signature, "hex");
    const ok = await secp.verifyAsync(sig, digest, pub, { prehash: false });
    expect(ok).toBe(true);
  });

  it("evm signature recovers expected address", async () => {
    const adapter = buildAdapter("evm");
    const message = "evm correctness";
    const { addressDefault, keyMaterial } = await adapter.createWallet("testnet");
    const { signature } = await adapter.sign(keyMaterial, {
      kind: "message",
      message,
    });
    const recovered = verifyMessage(message, signature);
    expect(getAddress(recovered)).toBe(getAddress(addressDefault));
  });

  it("solana signature verifies with keypair public key", async () => {
    const adapter = buildAdapter("solana");
    const message = "sol correctness";
    const { keyMaterial } = await adapter.createWallet("testnet");
    const { signature } = await adapter.sign(keyMaterial, {
      kind: "message",
      message,
    });
    const kp = Keypair.fromSecretKey(new Uint8Array(keyMaterial));
    const ok = ed25519.verify(
      Buffer.from(signature, "base64"),
      new TextEncoder().encode(message),
      kp.publicKey.toBytes(),
    );
    expect(ok).toBe(true);
  });

  it("trx signature verifies against derived secp256k1 pubkey", async () => {
    const adapter = buildAdapter("trx");
    const message = "trx correctness";
    const { keyMaterial } = await adapter.createWallet("testnet");
    const { signature } = await adapter.sign(keyMaterial, {
      kind: "message",
      message,
    });
    const digest = sha256(new TextEncoder().encode(message));
    const pub = secp.getPublicKey(new Uint8Array(keyMaterial), true);
    const compactSig = Buffer.from(signature.slice(0, 128), "hex");
    const ok = await secp.verifyAsync(compactSig, digest, pub, {
      prehash: false,
    });
    expect(ok).toBe(true);
  });
});
