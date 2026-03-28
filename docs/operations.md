# Operations guide

Guidance for running **agent-wallet-bot** in staging and production. This complements [README.md](../README.md).

## Master key handling (`WALLET_MASTER_KEY`)

- **What it protects**: Argon2id-derived keys wrap per-wallet secrets in the vault. Anyone with the master key and vault files can decrypt stored material.
- **Strength**: The server enforces a minimum length (32+ characters after trim). Prefer high-entropy secrets (e.g. `openssl rand -base64 48`), not passwords typed by humans unless they are long and random.
- **Storage**: Keep the key in a secrets manager (AWS Secrets Manager, GCP Secret Manager, HashiCorp Vault, Kubernetes Secret with encryption at rest, etc.). Avoid committing it to git or baking it into images; inject at runtime.
- **Access**: Limit who can read or rotate the key. Use separate keys per environment (dev/staging/prod).
- **Verification**: `GET /v1/ready` returns **503** with `status: "not_ready"` and a `reason` when the key is missing or too short. Use this for load balancer health checks so traffic is not sent to a misconfigured instance. The process still starts so you can fix configuration and recheck readiness without a crash loop; vault-backed wallet operations (`POST /v1/wallets`, `POST .../sign`) return **503** with `{ "error": "not_ready", "reason": "..." }` until the key is valid. Metadata-only calls (e.g. listing wallets) may still succeed without touching the vault.

## Certificate handling (mTLS)

- **Production identity**: Callers are identified by the TLS peer certificate’s SHA-256 fingerprint (`fingerprint256`) after the TLS handshake marks the connection as **authorized** (trusted CA, valid chain, etc.).
- **Runtime enablement**: Server-side TLS is enabled only when both `TLS_KEY_PATH` and `TLS_CERT_PATH` are configured. Set `TLS_CA_PATH` to your client-cert issuer CA chain and keep `TLS_REQUIRE_CLIENT_CERT=true` (default when TLS is enabled).
- **Fallback behavior**: If TLS key/cert paths are not configured, the service starts in HTTP mode. In this mode there is no mTLS identity, so protected wallet routes return `401` unless explicit test-header mode is enabled (`ALLOW_INSECURE_TEST_IDENTITY=true` with `NODE_ENV=test`).
- **Provisioning**: Issue client certificates from your internal CA; distribute private keys only to trusted agents or gateways.
- **Termination**: If TLS terminates at a reverse proxy, ensure the upstream connection still provides a verified client identity (e.g. proxy passes a validated fingerprint header **only** if you fully trust the proxy configuration — default code expects Node’s `socket.authorized` and `getPeerCertificate`).
- **Rotation**: Plan client cert rotation before expiry; overlap validity windows so agents can pick up new certs without downtime.

### Example startup (direct TLS)

```bash
export NODE_ENV=production
export WALLET_MASTER_KEY="$(openssl rand -base64 48)"
export TLS_KEY_PATH=/etc/agent-wallet/tls/server.key
export TLS_CERT_PATH=/etc/agent-wallet/tls/server.crt
export TLS_CA_PATH=/etc/agent-wallet/tls/clients-ca.crt
export TLS_REQUIRE_CLIENT_CERT=true
npm run build && npm start
```

## Backups

- **SQLite (`DATABASE_PATH`)**: Back up the database file with an application-consistent method (stop writes or use SQLite backup API / filesystem snapshots during quiet windows). Restore together with the vault directory.
- **Vault directory (`VAULT_DIRECTORY`)**: Back up encrypted blobs. Without `WALLET_MASTER_KEY`, backups are useless for decryption — protect both key and data backups with separate access controls.
- **Restore testing**: Periodically restore to a non-production environment and verify `GET /v1/ready` and a sample wallet operation with the same key material.

## Logs

- **Fastify**: Structured logging is enabled when `NODE_ENV` is not `test`.
- **Audit**: Wallet actions (create, list, get, sign, address) emit audit events via the audit logger (console in default non-test builds). Route logs and audit streams to centralized logging; restrict read access.
- **Secrets**: Ensure request/response log levels do not capture bodies that could contain sensitive payloads; review PII and key material policies.

## Rotation strategy

1. **Master key**: Rotating `WALLET_MASTER_KEY` without a re-encryption workflow means existing vault blobs cannot be decrypted with the new key. For rotation, plan either: (a) dual-read period with re-encrypt-on-read, or (b) maintenance window: export/recreate wallets, or (c) a documented tool to re-wrap vault entries (not shipped in this repo by default). Until then, treat rotation as **data migration**.
2. **Client certificates**: Rotate before expiry; update trust stores and revoke old certs if compromised.
3. **Database / vault paths**: Changing `DATABASE_PATH` or `VAULT_DIRECTORY` without copying data isolates the service from previous wallets — treat as a new deployment.

## Incident response (short)

- **Key leak**: Rotate mTLS client certs if client keys leaked; if `WALLET_MASTER_KEY` leaked, assume vault confidentiality is broken — rotate key only after a re-encryption or migration plan, and invalidate backups that contained the old key.
- **Not ready**: If `/v1/ready` is 503, check `reason` in the JSON body and fix environment configuration before scaling traffic to the instance.
