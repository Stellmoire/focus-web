# FOCUS relay reference HTTP API (Beta 05a, source only)

A single in-memory vault, started **only** by test code with a randomly assigned IPv4 loopback port. No persistent database, production entrypoint, browser CORS, TLS listener, external bind, live deployment, third-party account or network configuration. All tests use synthetic data. Do not expose this reference to a network.

## Authentication and lifecycle

The test factory returns a random owner credential and device ID in memory. All routes require Authorization: Bearer <64 lowercase hex characters>; for enrollment the bearer is the one-use invitation instead. Credentials are generated from 32 random bytes; only SHA-256 token hashes are retained in the relay's maps. All devices access the same vault. Invitations expire after five minutes, are consumed once, and are limited to 16 outstanding; at most 32 active devices including owner. An owner may revoke a non-owner; revocation is rechecked after upload before commit. No token, invitation, plaintext, password or ciphertext content is written to logs or files by the relay. The owner token is not recoverable via HTTP. Tests use an injected clock solely for expiry verification.

| Method and route | Authority | Success |
|---|---|---|
| POST /v1/invites | Owner | 201 JSON {invitation, expiresAt} (epoch ms) |
| POST /v1/enroll | Invitation | 201 JSON {deviceId, token} |
| GET /v1/devices | Owner | 200 JSON {devices:[{id,role}]} |
| DELETE /v1/devices/{id} | Owner | 204; non-owner target only |
| GET /v1/snapshot | Active device | 204 empty or 200 octet-stream |
| PUT /v1/snapshot | Active device | 204 commit receipt |

No request body on any route except PUT. Exact route matching, no query strings, no cross-origin requests or redirects. The reference checks the loopback Host header. Errors return JSON {error:code}; the client treats any unexpected HTTP status as an error. Relevant statuses: 400 invalid envelope/device/body; 401 missing, invalid, expired or revoked credential; 403 wrong role or origin; 404 unknown route/device; 411 missing binary length; 412 stale/mismatched epoch or ETag; 413 over limit; 415 wrong content type/transfer framing; 428 missing If-Match; 429 resource limit; 500 unexpected error.

## Ciphertext and conditional write

The only accepted binary payload is a structurally valid FOCUSSY3 envelope (49 MiB plaintext cap + 64 bytes framing; AES-GCM authentication is checked by the client when decrypting, not by the relay). The relay cannot verify plaintext schemas or know whether a device's content is up to date. GET and successful PUT return X-Focus-Epoch (random UUIDv4 per relay instance), ETag (quoted decimal revision, hyphen, 64 hex digest), and X-Focus-SHA256. Empty state has revision 0 and zero digest; each successful write increments revision by 1. GET returns exact stored bytes. PUT requires application/octet-stream, explicit Content-Length, If-Match equal to the last reviewed ETag and X-Focus-Epoch equal to the reviewed epoch. The server rechecks credential and CAS after reading the bounded body, then updates bytes and revision synchronously; concurrent writers on one revision cannot both succeed. No blind retries; on a 412 fetch again, decrypt, reconcile and review the new candidate. If the response is lost, the outcome is uncertain; read before attempting another write.

The reference client verifies response length, framing, SHA-256 and receipt; a previous pin detects a different epoch, a lower revision, or changed digest at the same revision. It never follows redirects and only accepts explicit loopback endpoints. Pins are passed by the caller, not persisted in this slice. A higher revision with older ciphertext cannot be detected by the digest/pin alone; the eventual adapter must bind the remote manifest to reviewed local state, causal clocks and trusted history. The reference neither authenticates the cryptographic sender nor protects against malicious enrolled devices; bearer access is distinct from archive encryption. Revocation does not erase already downloaded copies or rotate the archive passphrase.

## Production gates (not implemented)

Choose an authorized hosting/storage boundary; authenticated TLS, durable atomic CAS including epoch/manifest and encrypted blob, tenant isolation, quotas/rate limits, credential lifecycle and secure storage, enrollment/revocation UX and key rotation, disaster recovery and trusted rollback detection, bounded cross-origin policy, audit without content/secrets, independent review, real-device tests, exact preview/commit integration, conflict recovery and explicit opt-in. No unattended publication until these gates pass. Other mutable domains still use explicit choices, not causal deletion clocks. The public PWA does not import these relay modules or make any new network requests.
