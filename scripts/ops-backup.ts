import { arg } from "./lib";
import { backupStore, restoreStore, verifyBackup } from "./lib/sqlite-backup";

/**
 * Role store backup and restore (coordinator, institution and payer-signer SQLite stores):
 *
 *   pnpm ops:backup backup  --db <store.db> --out <backup.db>     # online, consistent (VACUUM INTO) + manifest
 *   pnpm ops:backup verify  --backup <backup.db>                  # hash, integrity_check, row counts
 *   pnpm ops:backup restore --backup <backup.db> --db <store.db> [--replace]   # service stopped first
 *
 * Run as the role's own OS user so the backup inherits that user's ownership; files are created with mode 600.
 * A restored payer-signer store brings back its issuance log and budget; never restore an OLDER signer store over a
 * newer one while payments may have been signed since (the signer's daily budget would under-count). See
 * docs/release/DEPLOYMENT.md.
 */
const mode = process.argv[2];
try {
  let result: unknown;
  if (mode === "backup") {
    const db = arg("db");
    const out = arg("out");
    if (!db || !out) throw new Error("--db and --out required");
    result = backupStore(db, out);
  } else if (mode === "verify") {
    const backup = arg("backup");
    if (!backup) throw new Error("--backup required");
    result = verifyBackup(backup);
  } else if (mode === "restore") {
    const backup = arg("backup");
    const db = arg("db");
    if (!backup || !db) throw new Error("--backup and --db required");
    result = restoreStore(backup, db, { replace: process.argv.includes("--replace") });
  } else throw new Error("usage: ops:backup backup|verify|restore");
  console.log(JSON.stringify({ ok: true, mode, result }));
} catch (error) {
  console.error(JSON.stringify({ ok: false, mode, error: (error as Error).message.split("\n")[0] }));
  process.exitCode = 1;
}
