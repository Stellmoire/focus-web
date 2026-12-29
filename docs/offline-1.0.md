# Issue #47 — independent offline release 1.0
Baseline abf9b458bb985eda5f84a70bbfdbc01537ff355b, 2026-12-29.
Reduce allocations in count-only validation without changing token offsets or pacing. Retain all backup/database formats and explicit worker update. Mark offline scope distinctly from local network RC2; no network activation. Compare same TLS synthetic workload and run offline/browser regression.

## Scope and compatibility

Offline 1.0 marker and new service-worker cache namespace, preserving old alpha/beta cleanup and adding release-version cleanup. No change to DB schema, backup formats, reading token semantics or network boundary. Reading uses the existing full scan; count-only validation, add-book and draft bounds share its lexical traversal without allocating the offsets and token arrays. The public application remains local and does not import relay UI. The test mount keeps its distinct TEST label. Independent full security review and physical device acceptance remain open. No claim that network 1.0 has shipped.

First local matched workload (same 4,001,557-byte TLS fixture and WSL/Node 22): before from RC2 encode 2,386 ms, read/decode 691 ms, client peak RSS 277,316 KiB; after 711 ms, 340 ms, 174,224 KiB. These are individual runs, not production benchmarks or guarantees for mobile. Full reader still allocates word tokens when required.

Final validation: 113/113 Node tests PASS; 500 deterministic multilingual cases compared full token objects and counts against exact baseline core.js, all equal. Final matched TLS fixture encode 746 ms, read/decode 400 ms, client peak RSS 185,596 KiB; revision 5 and stored digest verified. Both complete Chromium offline regression and two-profile HTTP integration exited 0; simulated 1.0 to 1.0.1 service worker update preserved local data and foreign cache while deleting seeded Beta 04e and previous release cache. This is not an actual live upgrade or physical-device acceptance. No server, certificate or account changes.
