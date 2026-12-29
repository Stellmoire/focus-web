# Issue #21 — encrypted versioned book exchange
2026-12-29. Baseline c82fb4e2ac013d10d8d01d77f8c1eb1639151aad.
Manual opt-in book-only exchange. Authenticated distinct envelope magic, domain validation, causal preview, explicit conflict choices and deletion confirmation, recompute candidate inside revision-fenced transaction. Preserve local UUID; reject unknown future local counters. No server, auto sync, device authentication or other domains.
