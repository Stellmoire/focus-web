# Issue #43 — TLS release candidate
Baseline 6ac9f78e95053dc18f84a74d2238847cae4abca6, 2026-12-29.
Explicit operator CLI for private single-vault loopback TLS rehearsal. Separate initialization and serving; no external bind or public deployment. Existing review/receipt and recovery boundaries remain. Test real TLS trust, hostname, access and conditional writes. Static PWA unchanged.
