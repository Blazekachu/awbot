# agent-wallet-bot

HTTP API service for agent-scoped cryptocurrency wallets: create/list wallets, derive addresses, and sign messages. Vault material is encrypted at rest with a server-held master key. **Beta software** — see [Beta notes](#beta-notes).

## Requirements

- Node.js 22+

## Setup

```bash
npm install
cp .env.example .env
```

Edit `.env` and set a strong `WALLET_MASTER_KEY` (see [Environment variables](#environment-variables)). The server will not report ready for load balancers until this policy is satisfied.

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `WALLET_MASTER_KEY` | **Yes** (for production readiness) | Non-empty secret, **at least 32 characters**. Used for Argon2id + AES-256-GCM vault encryption. |
| `PORT` | No | Listen port (default `3000`). |
| `NODE_ENV` | No | `development`, `production`, or `test`. |
| `DATABASE_PATH` | No | SQLite file path (default `./data/agent-wallet.db`). |
| `VAULT_DIRECTORY` | No | Root directory for encrypted vault blobs (default `./data/vault`). |
| `ALLOW_INSECURE_TEST_IDENTITY` | No | Must be `false` in production. When `true` **and** `NODE_ENV=test`, accepts `x-agent-id` as identity (tests only). |
| `TLS_KEY_PATH` | No | TLS server private key PEM path. |
| `TLS_CERT_PATH` | No | TLS server certificate PEM path. |
| `TLS_CA_PATH` | No | CA bundle PEM for client certificate validation. |
| `TLS_REQUIRE_CLIENT_CERT` | No | Default `true` when TLS is enabled. Controls `requestCert` and `rejectUnauthorized`. |

TLS is enabled only when both `TLS_KEY_PATH` and `TLS_CERT_PATH` are set. If either is missing, the service falls back to plain HTTP. TLS client authentication (mTLS) is expected in production: callers are identified by the peer certificate fingerprint when the Node TLS socket is authorized. See [docs/operations.md](docs/operations.md).

## Run

```bash
# development (tsx + watch)
npm run dev

# production-style
npm run build
npm start
```

Ensure `WALLET_MASTER_KEY` is set in the process environment (or `.env` via `dotenv` on startup).

### mTLS startup (production)

```bash
export NODE_ENV=production
export WALLET_MASTER_KEY="$(openssl rand -base64 48)"
export TLS_KEY_PATH=/etc/agent-wallet/tls/server.key
export TLS_CERT_PATH=/etc/agent-wallet/tls/server.crt
export TLS_CA_PATH=/etc/agent-wallet/tls/clients-ca.crt
export TLS_REQUIRE_CLIENT_CERT=true
npm run build && npm start
```

With this config, wallet routes only authorize clients with trusted mTLS certificates. Without TLS key/cert paths, runtime is HTTP and mTLS identity is unavailable (protected routes return `401` unless test-header mode is enabled in `NODE_ENV=test`).

## Test

```bash
npm test
# single file
npm run test -- tests/ready.test.ts
```

## API overview

Base path: `/v1`.

### Public (no mTLS / identity)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/v1/health` | Liveness: process is up (`{ "status": "ok" }`). |
| GET | `/v1/ready` | Readiness: **503** if `WALLET_MASTER_KEY` is missing or fails strength policy; **200** `{ "status": "ready" }` when valid. |

### Protected (trusted identity required)

Identity from mTLS peer cert fingerprint (`fingerprint256`), or in tests only via `x-agent-id` when `ALLOW_INSECURE_TEST_IDENTITY=true` and `NODE_ENV=test`.

| Method | Path | Description |
|--------|------|-------------|
| POST | `/v1/wallets` | Create wallet (`chain`, `network` in body). |
| GET | `/v1/wallets` | List wallets for the caller. |
| GET | `/v1/wallets/:walletId` | Get wallet metadata. |
| POST | `/v1/wallets/:walletId/sign` | Sign payload (body schema validates `kind` and `message`). |
| POST | `/v1/wallets/:walletId/address` | Derive or resolve address for optional parameters. |

Errors commonly use `401` (unauthorized), `403` (forbidden), `404` (not found), `422` (validation). Operations that touch the vault (`POST /v1/wallets`, `POST .../sign`) return **503** with `{ "error": "not_ready", "reason": "..." }` when the master key policy is not satisfied (same checks as `/v1/ready`).

## Operations

See [docs/operations.md](docs/operations.md) for master key handling, certificates, backups, logging, and rotation.

## Beta notes

- **Breaking changes** are possible between releases; pin versions and re-read this README when upgrading.
- **Custody model**: the service holds encrypted keys; compromise of `WALLET_MASTER_KEY` or host storage exposes vault data. Operate with hardened hosts, secrets management, and least-privilege access.
- **mTLS** should gate all protected routes in production; do not rely on `ALLOW_INSECURE_TEST_IDENTITY` outside `NODE_ENV=test`.
- **Readiness** (`/v1/ready`) encodes minimum master-key policy only; it does not verify RPC connectivity to chains or disk quotas.
- **Audit logs** emit wallet lifecycle events in non-test environments; tune log sinks and retention for your compliance needs.
