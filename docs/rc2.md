# Issue #45 — final local acceptance
Baseline a2dcef3db2be61fe701f919f97b1ac0c1cdcd4d1, 2026-12-29.
Complete a bounded HTTPS browser acceptance and workload rehearsal. Test scoped trust without bypass; keep actual user trust stores unchanged. Consolidate offline/public versus local TLS and remaining production gates. No real deployment.

## Acceptance boundary

The original browser reader is already published at https://stellmoire.github.io/focus-web/ (Beta 04e). This branch does not change public app.js, index.html or sw.js. The network stack is a local release candidate, not an externally reachable production service.

| Gate | Evidence / state |
|---|---|
| Offline reader and file imports, Lab, Coach, backup, ATLAS interoperability | Chromium regression and Node tests |
| Browser network integration, two isolated profiles, loss of HTTP receipt and readback | Chromium HTTP scenario |
| Authenticated HTTPS, default trust refusal, scoped synthetic certificate trust, access, concurrent CAS | Separate Node TLS CLI process and client |
| Bounded workload | Four synthetic books (800,000 words), 4,001,557 encrypted bytes, four writes and eight verified reads; reopened SQLite verifies exact last digest |
| Browser trust on HTTPS | NOT ACCEPTED: certutil unavailable; isolated NSS probe succeeded, but instrumented browser launch was blocked by the tool. No certificate bypass, system CA change or claimed browser TLS success. |
| Mobile/physical devices and real Android runtime interoperability | NOT ACCEPTED: desktop emulation and synthetic source-format tests only |
| Independent full security review and approved hosting | NOT ACCEPTED |
| External listener, production deployment, rollback and actual device enrollment | NOT PERFORMED |
| Automatic background sync | NOT IMPLEMENTED; explicitly reviewed manual synchronization only |

### Workload observations

One dedicated WSL/Node 22.22.1 test run, not a production benchmark: initial projection/validation and encryption 2,513 ms; read plus validation/decryption 731 ms; four PUTs upper-middle 122 ms, max 193 ms; eight GETs upper-middle 50 ms, max 214 ms; client peak RSS 267,884 KiB. No server peak RSS, mobile memory, sustained concurrency, maximum snapshot or production SLA evidence. The client allocation is material and warrants device-side performance acceptance. Tests verify correctness without timing thresholds. Re-run via node --test tests/service.test.js. No real library or device credentials.

### Decision

Local manual synchronization is a candidate for operator acceptance; there is no 1.0 network production release. The remaining gates require an actual approved target and a separate independent review. Do not silently relabel the public offline reader as a deployed sync service. No live server, permissions, accounts, global CA trust or other apps changed.

Final combined run: 112/112 Node tests passed; the same bounded workload measured encode 2,386 ms, read/decode 691 ms, PUT upper-middle/max 51/102 ms, GET upper-middle/max 42/70 ms, client peak RSS 277,316 KiB. Revision 5 and exact ciphertext digest verified after reopening the database. Both full Chromium offline regression and two-profile HTTP integration exited 0. No external HTTP requests in those browser scenarios. Public app/index/SW diff empty.
