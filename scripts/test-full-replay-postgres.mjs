import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { sanitizeMigration } from "./lib/replay-sanitize.mjs";
// Full migration replay in an isolated, network-less Postgres 17 container:
// 1. Supabase platform stand-ins (roles, auth, storage, cron/vault stubs).
// 2. Every supabase/migrations/*.sql in version order; only platform-extension statements are
//    rewritten (scripts/lib/replay-sanitize.mjs). Proves the history replays from empty.
// 3. Suites that need a fully migrated schema, each in a fresh clone of the replayed database.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };
for (const key of [
  "DOCKER_HOST",
  "DOCKER_CONTEXT",
  "DOCKER_TLS",
  "DOCKER_TLS_VERIFY",
  "DOCKER_CERT_PATH",
])
  delete env[key];
const name = `streakbooks-full-replay-${process.pid}`;
const dockerArgs = (args) => ["--host=unix:///var/run/docker.sock", ...args];
const docker = (args, input) =>
  execFileSync("docker", dockerArgs(args), {
    env,
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
const psql = (input, db = "postgres") =>
  docker(
    ["exec", "-i", name, "psql", "-X", "-q", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1"],
    input,
  );
const read = (...parts) => readFileSync(path.join(root, ...parts), "utf8");

// Suites that require the complete schema. Add a suite here only after it passes on the replay.
const SUITES = [
  "helper-search-paths.sql",
  "budget-release-readiness.sql",
  "hr-foundation-security.sql",
  "hr-module-security.sql",
  "payroll_payment_idempotency_canonicalization.sql",
  "advisors-foundation-security.sql",
  "action-center-search-security.sql",
  "action-center-cursor-readonly.sql",
  "messaging-cross-tenant-rls-security.sql",
  "messaging-rls-scenarios.sql",
  "coa-accounts-security.sql",
  "industries-entitlements.sql",
  "platform-feature-admin-replay-smoke.sql",
];

// Report-style suites print an is_ready column instead of raising; fail on any row that is not ready.
const READINESS_REPORTS = new Set(["budget-release-readiness.sql"]);

let failed = false;
try {
  docker([
    "run",
    "--detach",
    "--rm",
    "--name",
    name,
    "--network",
    "none",
    "--cpus",
    "2",
    "--memory",
    "1536m",
    "--shm-size",
    "256m",
    "-e",
    "POSTGRES_HOST_AUTH_METHOD=trust",
    "postgres:17",
  ]);
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) {
    try {
      docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]);
      psql("SELECT 1");
      ready = true;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (!ready) throw new Error("Isolated Postgres did not start");

  psql(read("tests/fixtures/full-replay/supabase-platform.sql"));
  const files = readdirSync(path.join(root, "supabase/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const started = Date.now();
  for (const file of files) {
    try {
      psql(sanitizeMigration(read("supabase/migrations", file)));
    } catch (error) {
      const detail = String(error?.stderr ?? error)
        .split("\n")
        .filter((l) => /ERROR|DETAIL|HINT|LINE/.test(l))
        .slice(0, 4)
        .join("\n");
      throw new Error(`Migration replay failed at ${file}\n${detail}`);
    }
  }
  console.log(
    `Full replay: ${files.length} migrations applied from empty in ${Math.round((Date.now() - started) / 1000)}s.`,
  );

  psql("CREATE DATABASE replay_template TEMPLATE postgres");
  for (const [index, suite] of SUITES.entries()) {
    const db = `suite_${index}`;
    psql(`CREATE DATABASE ${db} TEMPLATE replay_template`);
    const run = spawnSync(
      "docker",
      dockerArgs([
        "exec",
        "-i",
        name,
        "psql",
        "-X",
        "-q",
        "-U",
        "postgres",
        "-d",
        db,
        "-v",
        "ON_ERROR_STOP=1",
        ...(READINESS_REPORTS.has(suite) ? ["-A", "-t", "-F", "|"] : []),
      ]),
      { env, input: read("tests/integration", suite), encoding: "utf8" },
    );
    const notReady = READINESS_REPORTS.has(suite)
      ? run.stdout.split("\n").filter((line) => line.trim() && !line.endsWith("|t"))
      : [];
    if (READINESS_REPORTS.has(suite) && !run.stdout.trim()) notReady.push("(no rows reported)");
    if (run.status !== 0 || notReady.length > 0) {
      failed = true;
      console.error(`${suite}: FAILED`);
      console.error(
        [...run.stderr.split("\n").filter((l) => /ERROR|FAIL/.test(l)), ...notReady].join("\n"),
      );
    } else {
      console.log(`${suite}: passed on the fully migrated schema`);
    }
  }
} catch (error) {
  failed = true;
  console.error(error?.message || error);
} finally {
  try {
    docker(["rm", "--force", name]);
  } catch {
    /* container already gone */
  }
}
process.exit(failed ? 1 : 0);
