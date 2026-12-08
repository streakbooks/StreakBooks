import { execFileSync, spawn, spawnSync } from "node:child_process";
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
  "journal-drafts-security.sql",
  "industries-entitlements.sql",
  "platform-subscription-console.sql",
  "platform-subscription-commerce.sql",
  "platform-product-catalogue.sql",
  "platform-plan-catalogue.sql",
  "platform-addons.sql",
  "platform-promotions.sql",
  "commercial-offers.sql",
  "platform-admin-insights.sql",
  "platform-access-admin.sql",
  "platform-feature-admin-replay-smoke.sql",
  "p0-money-journey.sql",
  "document-ocr-runs.sql",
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
      ? run.stdout.split(/\r?\n/).filter((line) => line.trim() && !line.endsWith("|t"))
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

  // Two real sessions submit the same draft at once: exactly one journal may result.
  {
    const db = "concurrency_drafts";
    psql(`CREATE DATABASE ${db} TEMPLATE replay_template`);
    psql(read("tests/integration/journal-drafts-concurrency-setup.sql"), db);
    const claims = JSON.stringify({
      sub: "c2000000-0000-4000-8000-0000000000a1",
      role: "authenticated",
      aal: "aal1",
    });
    const session = (delayMs) =>
      new Promise((resolve) => {
        setTimeout(() => {
          const child = spawn(
            "docker",
            dockerArgs([
              "exec",
              "-i",
              name,
              "psql",
              "-X",
              "-q",
              "-A",
              "-t",
              "-U",
              "postgres",
              "-d",
              db,
              "-v",
              "ON_ERROR_STOP=1",
            ]),
            { env },
          );
          let out = "";
          let err = "";
          child.stdout.on("data", (d) => (out += d));
          child.stderr.on("data", (d) => (err += d));
          child.on("close", (code) => resolve({ code, out, err }));
          child.stdin.end(
            `SET ROLE authenticated; SELECT set_config('request.jwt.claims', '${claims}', false); BEGIN; ` +
              `SELECT public.post_journal_draft('c2000000-0000-4000-8000-00000000c0a1', 'c2000000-0000-4000-8000-0000000d0001', 1) ->> 'already_posted'; ` +
              `SELECT pg_sleep(1.5); COMMIT;`,
          );
        }, delayMs);
      });
    const results = await Promise.all([session(0), session(300)]);
    const flags = results
      .map((r) =>
        r.out
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l === "true" || l === "false"),
      )
      .flat()
      .sort();
    const journals = psql(
      "SELECT count(*) FROM public.journals WHERE idempotency_key = 'journal-draft:c2000000-0000-4000-8000-0000000d0001'",
      db,
    );
    const ok =
      results.every((r) => r.code === 0) &&
      flags.join(",") === "false,true" &&
      /\b1\b/.test(journals);
    if (ok) {
      console.log(
        "journal-drafts concurrency: two simultaneous posts produced exactly one journal",
      );
    } else {
      failed = true;
      console.error(
        "journal-drafts concurrency: FAILED",
        JSON.stringify({ flags, journals, errors: results.map((r) => r.err) }),
      );
    }
  }

  // Exercise the Education rollback on the fully replayed schema, then reapply it so
  // the test leaves the database at the repository-head schema.
  const scalar = (query) =>
    docker(
      [
        "exec",
        "-i",
        name,
        "psql",
        "-X",
        "-q",
        "-A",
        "-t",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-v",
        "ON_ERROR_STOP=1",
      ],
      query,
    ).trim();
  psql(read("supabase/rollback/20261203120000_education_admissions_foundation.sql"));
  const count = (query) => Number(scalar(query));
  const educationTablesQuery =
    "SELECT count(*) FROM pg_tables " +
    "WHERE schemaname='public' AND left(tablename, 10)='education_'";
  const educationFunctionsQuery =
    "SELECT count(*) FROM pg_proc p " +
    "JOIN pg_namespace n ON n.oid=p.pronamespace " +
    "WHERE n.nspname='public' AND left(p.proname::text, 10)='education_'";
  const educationPermissionsQuery =
    "SELECT count(*) FROM public.role_permissions WHERE left(permission, 10)='education.'";
  const rollbackState = {
    tables: count(educationTablesQuery),
    functions: count(educationFunctionsQuery),
    permissions: count(educationPermissionsQuery),
  };
  if (
    rollbackState.tables !== 0 ||
    rollbackState.functions !== 0 ||
    rollbackState.permissions !== 0
  ) {
    throw new Error(
      "Education rollback left schema or permission state behind: " + JSON.stringify(rollbackState),
    );
  }
  psql(read("supabase/migrations/20261203120000_education_admissions_foundation.sql"));
  const replayState = {
    tables: count(educationTablesQuery),
    functions: count(educationFunctionsQuery),
    permissions: count(educationPermissionsQuery),
  };
  if (replayState.tables !== 8 || replayState.functions !== 10 || replayState.permissions !== 24) {
    throw new Error(
      "Education rollback/replay did not restore expected state: " + JSON.stringify(replayState),
    );
  }
  const securityState = {
    rowLevelSecuredTables: count(
      "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace " +
        "WHERE n.nspname='public' AND c.relkind IN ('r','p') " +
        "AND left(c.relname, 10)='education_' AND c.relrowsecurity",
    ),
    anonymousSettingsSelect: scalar(
      "SELECT has_table_privilege('anon', 'public.education_settings', 'SELECT')::int",
    ),
    anonymousWorkspaceExecute: scalar(
      "SELECT has_function_privilege('anon', 'public.education_workspace(uuid)', 'EXECUTE')::int",
    ),
    authenticatedWorkspaceExecute: scalar(
      "SELECT has_function_privilege('authenticated', 'public.education_workspace(uuid)', 'EXECUTE')::int",
    ),
  };
  if (
    securityState.rowLevelSecuredTables !== 8 ||
    securityState.anonymousSettingsSelect !== "0" ||
    securityState.anonymousWorkspaceExecute !== "0" ||
    securityState.authenticatedWorkspaceExecute !== "1"
  ) {
    throw new Error("Education grants or RLS checks failed: " + JSON.stringify(securityState));
  }
  console.log(
    "education migration rollback/replay: 8 tables, 10 functions, 24 permissions restored",
  );
  console.log(
    "education security: all 8 tables use RLS; anonymous access denied; authenticated RPC allowed",
  );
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
