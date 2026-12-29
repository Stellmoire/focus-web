# Offline rehearsal package — not a production installer

Run on a trusted local Linux filesystem using Python 3 and Node 22.22.1 (experimental node:sqlite). No npm install is required. Build twice from identical source bytes and compare SHA256. Use the independently retained expected SHA256 to verify before extracting to a new directory. The manifest checks each file; a hash is not a signature or publisher authentication. No service is enabled. The packaged relay is the existing ephemeral loopback reference, with optional synthetic UI.

Backup: use backupVault(source, newTarget) from backup.mjs; SQLite Online Backup produces a consistent copy, validated by the existing store, and publishes a new file without overwrite. Retain the returned digest separately in trusted operator storage. Recover only with recoverVault(backup, newTarget, expectedSha256, {confirm:true}); it validates the copy, removes all old credentials and invitations, rotates the vault epoch and issues a new owner credential before publishing. The encrypted snapshot is unchanged; revision is 1 for a nonempty snapshot and 0 otherwise. Retain the returned owner token securely; it is not recoverable from the database. Private owned directories and trusted ancestors/local OS user required. Never overwrite the active DB. A failure can leave an orphan staging directory after process death or a published file after a directory-sync failure; inspect and verify before use.

The new recovery path removes historical grants and invitations from the staged database. It never starts a service or modifies the source backup. Keep the recovered copy quarantined; activation still requires explicit reconciliation of the recovered content with newer local data, fresh enrollment and a reviewed client pin migration. Old browser pins intentionally reject the new epoch; do not clear them to bypass review. Archive passphrase rotation is a separate task, and prior downloaded copies cannot be revoked. Backup does not include browser pins or archive passphrases. It is not complete disaster recovery. Store the database and receipts privately; ciphertext and credential hashes are sensitive.

The commented nginx example is a design sketch, not an accepted configuration. Production needs a fixed private upstream, authenticated HTTPS origin and correct Host policy, restricted service account and filesystem, bounded resources, rate limits, secure initialization/key lifecycle, validated backup/restore and independent review. No production service entrypoint or certificate provisioning is included. Do not configure or enable a unit with this package. The public static PWA remains unchanged.

## RC1: explicit local TLS launch

The candidate now includes deploy/service.mjs. It is an operator-invoked single-vault loopback service, not an installer or public endpoint. Run only in a dedicated trusted private directory on a local filesystem. A new vault is initialized offline with:

    node deploy/service.mjs init /absolute/private/vault.db /absolute/private/owner.json

Both destination files must be new. The receipt contains a bearer secret; keep it private and out of logs, chat, source control, package and ordinary backups. An interrupted or refused initialization can leave an empty receipt or an initialized vault without a usable receipt; inspect locally rather than blindly retrying or recreating a vault. Use the reviewed offline recovery procedure if necessary.

With an explicitly provisioned certificate containing IP SAN 127.0.0.1 and matching private key, both in private owned directories/files:

    node deploy/service.mjs serve /absolute/private/vault.db /absolute/private/server.key /absolute/private/server.pem 8443

The service opens an existing database only and binds 127.0.0.1 on the supplied unprivileged port. The client must independently trust the certificate chain and verify hostname; never disable TLS verification. The local synthetic test uses a newly generated certificate and a separately scoped client CA setting. No global trust-store change. The UI is still labeled TEST and requires manual review. The previous commented Nginx design is not needed for this rehearsal and cannot be enabled as-is. SIGTERM/SIGINT stop the process; no unit is installed.

## Release gate

- PASS (local): deterministic package, verified unpack, SQLite online backup and quarantined recovery, authenticated HTTPS API, trust rejection, concurrency, stale review and receipt recovery.
- Pending: approved hosting/origin and actual certificate lifecycle, production service identity and isolation, independent security audit, real-device/browser TLS trust and UX, workload/performance acceptance, migration/re-enrollment plan, real deployment and rollback rehearsal. Public Pages remains offline-oriented.
- No live deployment is authorized by this document. Do not copy test certificates or synthetic credentials into a real environment. The reference has only bounded connection/request limits, not a production internet rate limiter or multitenant service. No unattended automatic sync, durable credential recovery or archive passphrase rotation is implemented.

## Consolidated local acceptance (RC2)

See [docs/rc2.md](../docs/rc2.md) for the measured synthetic TLS workload and exact outstanding acceptance gates. This is a local candidate only. Browser TLS trust, physical devices, independent security review and approved production deployment remain unaccepted; no global trust changes or certificate verification bypass. Browser HTTP integration and separately verified Node TLS are distinct evidence.
