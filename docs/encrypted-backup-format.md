# FOCUS encrypted backup v1 (.focusenc)
Binary envelope, no compression. All integer fields unsigned big-endian.
| Offset | Bytes | Value |
|---|---:|---|
| 0 | 8 | ASCII FOCUSENC |
| 8 | 1 | version 1 |
| 9 | 1 | KDF 1 (PBKDF2-HMAC-SHA256) |
| 10 | 1 | cipher 1 (AES-256-GCM) |
| 11 | 1 | reserved 0 |
| 12 | 4 | 600000 iterations |
| 16 | 4 | plaintext UTF-8 byte length, 1..50331648 |
| 20 | 16 | independently random salt |
| 36 | 12 | independently random nonce |
| 48 | length | encrypted compact focus-web-backup v1 JSON |
| 48+length | 16 | GCM authentication tag |

The entire 48-byte header is AAD. Derive a 32-byte key from exact UTF-8 password (no trimming or normalization, valid Unicode, 12+ code points, <=1024 UTF-8 bytes). Generate a fresh salt and nonce for every encryption using cryptographic RNG. Strict fixed parameters avoid attacker-controlled KDF work factors; reject other versions, trailing bytes, oversized and truncated files before derivation. No compression, no password verifier stored separately. Authenticate before decoding or restoring. Web backup component bounds remain 24 MiB library, 24 MiB research, 48 MiB total. Encryption protects the exported file, not live IndexedDB, browser memory, compromised origin/device, weak passwords or data deletion. The format reveals length and version. No recovery without the passphrase; use a long unique randomly generated passphrase. Native Android implementation and cross-device automatic transport are not included. No claim of formal cryptographic audit.

References: https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams and https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html (PBKDF2 work factor guidance; not a certification of this archive).
