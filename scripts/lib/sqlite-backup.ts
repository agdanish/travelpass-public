import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

/**
 * Consistent online backup and verified restore for the role stores (coordinator, institution, payer signer; all
 * `node:sqlite`, WAL mode). Backups use `VACUUM INTO`, which reads one transaction-consistent snapshot while writers
 * continue, and produce a standalone database file (no -wal/-shm). A manifest records the SHA-256, size, table list
 * and row counts. Restore verifies the manifest hash and `PRAGMA integrity_check` before an atomic rename, and never
 * overwrites an existing store unless the caller explicitly replaces it (with the service stopped).
 */
export type BackupManifest = {
  v: 1;
  source: string;
  createdAt: string;
  sha256: string;
  bytes: number;
  tables: Record<string, number>;
};

const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const quoteSql = (s: string) => `'${s.replaceAll("'", "''")}'`;

function inspect(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const integrity = (db.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[]).map(
      (r) => r.integrity_check,
    );
    const names = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all() as {
        name: string;
      }[]
    ).map((r) => r.name);
    const tables = Object.fromEntries(
      names.map((n) => [
        n,
        Number((db.prepare(`SELECT COUNT(*) AS c FROM "${n.replaceAll('"', '""')}"`).get() as { c: number }).c),
      ]),
    );
    return { ok: integrity.length === 1 && integrity[0] === "ok", tables };
  } finally {
    db.close();
  }
}

export function backupStore(source: string, out: string): BackupManifest {
  if (!existsSync(source)) throw new Error("store not found");
  if (existsSync(out) || existsSync(`${out}.manifest.json`))
    throw new Error("backup target exists; refusing to overwrite");
  const db = new DatabaseSync(source);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec(`VACUUM INTO ${quoteSql(out)}`);
  } finally {
    db.close();
  }
  chmodSync(out, 0o600);
  const checked = inspect(out);
  if (!checked.ok) {
    rmSync(out, { force: true });
    throw new Error("backup failed integrity check");
  }
  const manifest: BackupManifest = {
    v: 1,
    source,
    createdAt: new Date().toISOString(),
    sha256: sha256(out),
    bytes: statSync(out).size,
    tables: checked.tables,
  };
  writeFileSync(`${out}.manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  return manifest;
}

export function verifyBackup(file: string): BackupManifest {
  const manifest = JSON.parse(readFileSync(`${file}.manifest.json`, "utf8")) as BackupManifest;
  if (manifest.v !== 1 || sha256(file) !== manifest.sha256) throw new Error("backup does not match its manifest");
  const checked = inspect(file);
  if (!checked.ok) throw new Error("backup failed integrity check");
  if (JSON.stringify(checked.tables) !== JSON.stringify(manifest.tables)) throw new Error("backup row counts differ");
  return manifest;
}

/** Restores a verified backup to `target`. With `replace`, the old store and its WAL files are moved aside first. */
export function restoreStore(backup: string, target: string, o: { replace?: boolean } = {}) {
  const manifest = verifyBackup(backup);
  const present = [target, `${target}-wal`, `${target}-shm`].filter((f) => existsSync(f));
  if (present.length && !o.replace) throw new Error("target store exists; stop the service and pass --replace");
  const staging = `${target}.restoring`;
  rmSync(staging, { force: true });
  writeFileSync(staging, readFileSync(backup), { mode: 0o600, flag: "wx" });
  if (sha256(staging) !== manifest.sha256) {
    rmSync(staging, { force: true });
    throw new Error("restore copy does not match the backup");
  }
  const aside = present.length ? `${target}.pre-restore-${Date.now()}` : undefined;
  if (aside) for (const f of present) renameSync(f, f.replace(target, aside));
  renameSync(staging, target);
  return { manifest, movedAside: aside ?? null, tables: inspect(target).tables };
}
