#!/usr/bin/env node
/**
 * PostgreSQL backup: `npm run db:backup`.
 *
 * Writes a compressed pg_dump (custom format) of DATABASE_URL to
 * backups/aimh-YYYYMMDD-HHMMSS.dump and keeps the newest BACKUP_KEEP files
 * (default 14). Restore with:
 *
 *   pg_restore --no-owner -d "<empty database url>" backups/<file>.dump
 *
 * (Restoring into a new, empty database prints one harmless "schema public
 * already exists" warning.)
 *
 * Needs the PostgreSQL client tools (pg_dump) on PATH. With the Docker setup:
 *   docker compose -f infrastructure/docker-compose.yml exec postgres pg_dump -U postgres -Fc ai_marketing_hub > backup.dump
 *
 * Schedule it with Windows Task Scheduler or cron. The dump contains encrypted
 * Meta tokens and customer data: keep backups private.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnvFile } from "./check-production.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
const fileEnv = fs.existsSync(envFile) ? parseEnvFile(fs.readFileSync(envFile, "utf8")) : {};
const databaseUrl = process.env.DATABASE_URL || fileEnv.DATABASE_URL;
const keep = Math.max(1, Number(process.env.BACKUP_KEEP || fileEnv.BACKUP_KEEP) || 14);
const dir = path.resolve(root, process.env.BACKUP_DIR || fileEnv.BACKUP_DIR || "backups");

if (!databaseUrl) {
  console.error("DATABASE_URL is not set (in .env or the environment).");
  process.exit(1);
}

// pg_dump does not understand Prisma's ?schema= parameter: dump that schema only.
const url = new URL(databaseUrl);
const schema = url.searchParams.get("schema");
url.searchParams.delete("schema");
url.searchParams.delete("pgbouncer");
url.searchParams.delete("connection_limit");

fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
const file = path.join(dir, `aimh-${stamp}.dump`);

const args = ["--format=custom", "--no-owner", "--no-privileges", `--file=${file}`];
if (schema) args.push(`--schema=${schema}`);
// Pass the connection via the environment so the password never shows in process lists.
const { password, username, hostname, port, pathname } = url;
const env = {
  ...process.env,
  PGHOST: hostname,
  PGPORT: port || "5432",
  PGUSER: decodeURIComponent(username),
  PGPASSWORD: decodeURIComponent(password),
  PGDATABASE: decodeURIComponent(pathname.replace(/^\//, "")),
  PGSSLMODE: url.searchParams.get("sslmode") ?? process.env.PGSSLMODE ?? "prefer",
};

const result = spawnSync("pg_dump", args, { env, stdio: ["ignore", "inherit", "inherit"] });
if (result.error) {
  console.error(
    result.error.code === "ENOENT"
      ? "pg_dump was not found. Install the PostgreSQL client tools (on Windows: the PostgreSQL installer, 'Command Line Tools'), or use the Docker command in this script's header."
      : `pg_dump failed to start: ${result.error.message}`,
  );
  process.exit(1);
}
if (result.status !== 0) {
  fs.rmSync(file, { force: true });
  console.error(`pg_dump exited with code ${result.status}.`);
  process.exit(result.status ?? 1);
}

const size = fs.statSync(file).size;
console.log(`Backup written: ${path.relative(root, file)} (${(size / 1024).toFixed(0)} KB${schema ? `, schema ${schema}` : ""})`);

const old = fs
  .readdirSync(dir)
  .filter((f) => /^aimh-\d{8}-\d{6}\.dump$/.test(f))
  .sort()
  .reverse()
  .slice(keep);
for (const f of old) fs.rmSync(path.join(dir, f));
if (old.length) console.log(`Removed ${old.length} old backup(s); keeping the newest ${keep}.`);
