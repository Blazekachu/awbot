import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import argon2 from "argon2";

const FORMAT_VERSION = 1;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;

/** Argon2id parameters fixed for the on-disk format (must stay stable for decrypt). */
const ARGON2_OPTS = {
  type: argon2.argon2id,
  timeCost: 3,
  memoryCost: 65536,
  parallelism: 4,
  hashLength: KEY_LENGTH,
} as const;

function toBuffer(
  keyMaterial: Buffer | Uint8Array | string,
): Buffer {
  if (typeof keyMaterial === "string") {
    return Buffer.from(keyMaterial, "utf8");
  }
  return Buffer.from(keyMaterial);
}

function toMasterBuffer(masterKey: Buffer | string): Buffer {
  return typeof masterKey === "string"
    ? Buffer.from(masterKey, "utf8")
    : masterKey;
}

function toAadBuffer(aad?: Buffer | Uint8Array | string): Buffer | undefined {
  if (aad === undefined) return undefined;
  if (typeof aad === "string") return Buffer.from(aad, "utf8");
  return Buffer.from(aad);
}

async function deriveAesKey(
  masterKey: Buffer,
  salt: Buffer,
): Promise<Buffer> {
  return argon2.hash(masterKey, {
    ...ARGON2_OPTS,
    salt,
    raw: true,
  });
}

/**
 * Encrypts plaintext with AES-256-GCM after deriving a key via Argon2id from `masterKey` and a random salt.
 * Blob layout: version (1) | salt (16) | iv (12) | ciphertext | tag (16).
 */
export async function encryptAesGcm(
  plaintext: Buffer | Uint8Array | string,
  masterKey: Buffer | string,
  aad?: Buffer | Uint8Array | string,
): Promise<Buffer> {
  const mk = toMasterBuffer(masterKey);
  const salt = randomBytes(SALT_LENGTH);
  const key = await deriveAesKey(mk, salt);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const aadBuffer = toAadBuffer(aad);
  if (aadBuffer) {
    cipher.setAAD(aadBuffer);
  }
  const pt = toBuffer(plaintext);
  const ciphertext = Buffer.concat([cipher.update(pt), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([
    Buffer.from([FORMAT_VERSION]),
    salt,
    iv,
    ciphertext,
    tag,
  ]);
}

/**
 * Decrypts a blob produced by `encryptAesGcm`. Tampering or wrong key yields an error from GCM.
 */
export async function decryptAesGcm(
  blob: Buffer,
  masterKey: Buffer | string,
  aad?: Buffer | Uint8Array | string,
): Promise<Buffer> {
  if (blob.length < 1 + SALT_LENGTH + IV_LENGTH + TAG_LENGTH) {
    throw new Error("vault: ciphertext too short");
  }
  if (blob[0] !== FORMAT_VERSION) {
    throw new Error("vault: unsupported format version");
  }
  let offset = 1;
  const salt = blob.subarray(offset, offset + SALT_LENGTH);
  offset += SALT_LENGTH;
  const iv = blob.subarray(offset, offset + IV_LENGTH);
  offset += IV_LENGTH;
  const tag = blob.subarray(blob.length - TAG_LENGTH);
  const enc = blob.subarray(offset, blob.length - TAG_LENGTH);
  const mk = toMasterBuffer(masterKey);
  const key = await deriveAesKey(mk, salt);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  const aadBuffer = toAadBuffer(aad);
  if (aadBuffer) {
    decipher.setAAD(aadBuffer);
  }
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]);
}
