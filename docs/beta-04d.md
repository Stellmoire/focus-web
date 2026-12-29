# Issue #23 — reading session exchange
Baseline 96d757c723a06af6cadab28c4ffb7e589a6a60fc, 2026-12-29.
Extend manual encrypted exchange with immutable UUID session history. New distinct v2 envelope, v1 book-only import retained. No inferred deletion, no retroactive ID assignment, fail closed at 500 sessions. Atomic book/history/revision transaction, no other domains, remote transport or Android changes.
