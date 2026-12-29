# Issue #41 — quarantine recovery and package hardening
2026-12-29; baseline 2809283a314c8b2e855d4883360c5733bdb46859.
Replace raw restoration with explicit offline recovery into a new private file, invalidating historical credentials and invitations and rotating epoch in one transaction. Retain ciphertext, verify original backup digest and recovered state; do not activate a service. Harden archive parser and exact inventory validation. Synthetic tests only; independent security review and production deployment remain open.
