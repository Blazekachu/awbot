# Agent Wallet Bot Design (BTC/EVM/Solana/TRX)

Date: 2026-03-28
Status: Drafted for user review
Runtime: Node.js + TypeScript
Selected architecture: Monolith API + chain adapters

## 1) Goal and Scope

Build a wallet service that lets each agent create and manage its own wallets while enforcing strict isolation: an agent can only access wallets and keys that it owns.

V1 includes:
- Chains: BTC, EVM, Solana, TRX
- Interface: REST API
- Auth: mTLS (agent certificate identity)
- Storage: local encrypted vault for private key material
- Core operations: create wallet, list wallets, get wallet metadata, derive/return addresses, sign payloads (controlled)

Out of scope for V1:
- On-chain transaction broadcasting/simulation orchestration
- Hardware wallet integration
- Multi-party computation or threshold signatures
- Multi-tenant billing and quotas

## 2) Architecture

Single TypeScript service with internal modules and strict interfaces:

- `api`: HTTP controllers, schema validation, status/error mapping
- `auth`: mTLS validation and cert->`agent_id` mapping
- `policy`: authorization checks for ownership and operation scope
- `wallets`: chain-agnostic wallet lifecycle orchestration
- `vault`: encrypted key material persistence and retrieval
- `chains/btc`, `chains/evm`, `chains/solana`, `chains/trx`: chain-specific adapter logic
- `audit`: append-only structured events (no private key leakage)

Request flow:
1. mTLS handshake validates client cert.
2. `auth` extracts stable identity from cert and resolves `agent_id`.
3. `policy` verifies target wallet/key ownership.
4. `wallets` routes to correct chain adapter and vault.
5. API returns only non-sensitive output unless operation explicitly requires signing.

## 3) Data Model

Primary entities:

- `AgentIdentity`
  - `agent_id` (string, stable unique ID)
  - `cert_fingerprint` (string)
  - `status` (`active` | `revoked`)

- `Wallet`
  - `wallet_id` (ULID/UUID)
  - `agent_id` (owner)
  - `chain` (`btc` | `evm` | `solana` | `trx`)
  - `network` (e.g., `mainnet`, `testnet`, chain-specific subnetwork)
  - `vault_key_ref` (reference to encrypted key blob)
  - `address_default` (default receive address)
  - `created_at`, `updated_at`

- `VaultRecord`
  - `vault_key_ref`
  - `ciphertext` (encrypted private key or seed material)
  - `nonce`
  - `kdf_salt`
  - `key_version`
  - `created_at`

- `AuditEvent`
  - `event_id`
  - `agent_id`
  - `wallet_id` (optional)
  - `action`
  - `result`
  - `timestamp`
  - `metadata` (safe fields only)

Storage in V1:
- Metadata in local SQLite file (single source of truth in production and dev).
- Encrypted key blobs in local vault files under controlled directory permissions.

## 4) Key Management and Encryption

Private key handling:
- Key material is generated in-process by chain adapter libraries.
- Raw key bytes exist in memory only for the shortest possible time.
- Raw key bytes are encrypted before persistence.

Encryption approach:
- Master key provided by environment (`WALLET_MASTER_KEY`) and rotated by `key_version`.
- Derive per-record key with Argon2id (`WALLET_MASTER_KEY` + `kdf_salt`) and fixed security parameters.
- Encrypt key material using AES-256-GCM.
- Persist only ciphertext + non-secret params (`nonce`, `kdf_salt`, `key_version`).

Access constraints:
- `vault.get(ref)` requires validated `agent_id` and ownership check from `policy`.
- Key export endpoint is not provided in V1.
- Signing endpoints are allowlisted by operation and chain.

## 5) API Contract (V1)

Base path: `/v1`

- `POST /wallets`
  - body: `{ chain, network }`
  - auth: mTLS required
  - result: `{ wallet_id, chain, network, address_default, created_at }`

- `GET /wallets`
  - returns wallets only for calling `agent_id`

- `GET /wallets/:walletId`
  - ownership enforced

- `POST /wallets/:walletId/address`
  - derive or return next address (adapter-defined behavior)

- `POST /wallets/:walletId/sign`
  - body: chain-specific signing payload
  - returns signature, never private key

- `GET /health` and `GET /ready`
  - process and dependency checks

Error model:
- `401` invalid cert/auth
- `403` cross-agent access attempt
- `404` wallet not found under caller scope
- `422` invalid chain payload
- `500` internal errors with sanitized response

## 6) Chain Adapter Interface

All chain modules implement a shared interface:

- `createWallet(network): { addressDefault, keyMaterial }`
- `deriveAddress(keyMaterial, accountPath?): { address }`
- `sign(keyMaterial, payload): { signature }`
- `validatePayload(payload): Result`

Adapter responsibilities:
- BTC: secp256k1 keypair, network address encoding
- EVM: secp256k1 + checksum address
- Solana: ed25519 keypair and base58 address
- TRX: secp256k1 and TRON address format rules

`wallets` module never contains chain-specific math; it delegates to adapters.

## 7) Security and Isolation Rules

Mandatory controls:
- Every request identity sourced from mTLS cert, not request body.
- `agent_id` is injected into request context and treated as immutable.
- All wallet queries include `WHERE agent_id = caller_agent_id`.
- Cross-agent identifiers in payload are ignored/rejected.
- Audit logs redact sensitive payload fields.
- Rate limits per `agent_id` and per endpoint class.

Operational guardrails:
- Startup fails if master key missing or weak.
- Production mode forbids plaintext/debug key dumps.
- Secure file permissions for local vault directory.

## 8) Testing Strategy

Unit tests:
- Policy ownership checks
- Vault encrypt/decrypt and tamper detection
- Adapter interface behavior per chain
- API request validation and error mapping

Integration tests:
- mTLS auth path
- End-to-end create/list/sign per chain
- Forbidden cross-agent access attempts
- Key rotation backward compatibility

Security tests:
- Fuzz malformed signing payloads
- Validate no secret leakage in logs/errors
- Ensure revoked certificates deny access

## 9) Delivery Plan (Implementation Phases)

Phase 1: Service skeleton
- Project scaffold, config, logger, error model, health endpoints

Phase 2: Auth + policy
- mTLS trust config and cert mapping
- Agent ownership enforcement middleware

Phase 3: Vault + metadata storage
- Encryption primitives and key versioning
- Local storage abstraction (metadata + ciphertext files)

Phase 4: Chain adapters
- BTC, EVM, Solana, TRX adapter implementations
- Unified wallet service integration

Phase 5: API + tests
- Wallet endpoints and signing endpoints
- Integration/security tests and hardening

## 10) Risks and Mitigations

- Risk: Local vault compromise via host access
  - Mitigation: strong at-rest encryption, file permissions, rotate master key, future KMS migration path

- Risk: Inconsistent chain payload validation
  - Mitigation: strict per-adapter schema validation and common API error translation

- Risk: mTLS cert lifecycle complexity
  - Mitigation: clear cert enrollment/revocation process and startup trust validation

## 11) Evolution Path (Post-V1)

- Add KMS/HSM-backed key encryption provider
- Split chain adapters into independent workers when load/risk requires
- Add policy DSL for granular operation controls per agent
- Add transaction build/broadcast orchestration layer

## 12) Acceptance Criteria for V1

- Agent can create wallets for all 4 chains via REST.
- Agent only sees/manages its own wallets.
- Private keys are never returned via API and are encrypted at rest.
- Signing works for supported payloads per chain.
- mTLS-authenticated requests are required for wallet operations.

