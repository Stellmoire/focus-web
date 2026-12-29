# Issue #35 — durable synchronization receipts
2026-12-29; baseline 01fff91482de391c7dd06281a32f2c7ec4ad6127.
Source-only receipt journal bound to one local ledger UUID and one explicitly selected relay epoch. IndexedDB exact compare-and-swap and exclusive Web Lock across tabs; no tokens, password or ciphertext stored. Reserve intent before PUT, preserve on failure, recover after reload by authenticated readback. No reset, public PWA integration or live endpoint.
