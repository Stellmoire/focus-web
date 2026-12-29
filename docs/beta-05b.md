# Issue #29 — durable relay prototype
2026-12-29; baseline 34c15b93ed08482939ab276e5fbe0ddfeaea5118.
Replace reference in-memory state with a shared SQLite adapter (memory or explicit private file). Preserve wire API, atomic authentication/CAS, invitation consumption and revocation across independent connections. Test restart, process death, rollback pin and corrupt storage. No deployment, external bind, live data or production credentials.
