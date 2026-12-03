import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
// Privilege regression test for internal SECURITY DEFINER helpers, in an isolated, network-less
// Postgres 17 container. Applies the revoke migration twice (idempotency) between a synthetic
// fixture and the assertions.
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
const name = `streakbooks-security-grants-${process.pid}`;
const dockerArgs = (args) => ["--host=unix:///var/run/docker.sock", ...args];
const docker = (args, input) =>
  execFileSync("docker", dockerArgs(args), { env, input, encoding: "utf8" });
const psqlArgs = [
  "exec",
  "-i",
  name,
  "psql",
  "-X",
  "-q",
  "-U",
  "postgres",
  "-v",
  "ON_ERROR_STOP=1",
];
const psql = (input) => docker(psqlArgs, input);
const read = (...parts) => readFileSync(path.join(root, ...parts), "utf8");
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
    "--memory",
    "512m",
    "-e",
    "POSTGRES_HOST_AUTH_METHOD=trust",
    "postgres:17",
  ]);
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    try {
      docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]);
      psql("SELECT 1");
      ready = true;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (!ready) throw new Error("Isolated Postgres did not start");
  psql(read("tests/fixtures/security-grants/baseline.sql"));
  const migration = read("supabase/migrations/20261130120000_revoke_internal_definer_execute.sql");
  psql(migration);
  psql(migration);
  const hygieneMigration = read(
    "supabase/migrations/20261203130000_security_definer_execute_hardening.sql",
  );
  psql(hygieneMigration);
  psql(hygieneMigration);
  const run = spawnSync("docker", dockerArgs(psqlArgs), {
    env,
    input: `${read("tests/integration/security-internal-definer-grants.sql")}\n${read("tests/integration/security-definer-hygiene.sql")}`,
    encoding: "utf8",
  });
  const passes = (run.stderr.match(/NOTICE:\s+PASS /g) ?? []).length;
  if (run.status !== 0) {
    failed = true;
    console.error(`security-internal-definer-grants.sql: FAILED after ${passes} passing checks`);
    console.error(run.stderr);
  } else {
    console.log(`security grant suites: ${passes} checks passed (migrations applied twice)`);
    psql(read("tests/fixtures/security-grants/rollback-security-definer-hygiene.sql"));
    psql(hygieneMigration);
    const replay = spawnSync("docker", dockerArgs(psqlArgs), {
      env,
      input: read("tests/integration/security-definer-hygiene.sql"),
      encoding: "utf8",
    });
    const replayPasses = (replay.stderr.match(/NOTICE:\s+PASS /g) ?? []).length;
    if (replay.status !== 0)
      throw new Error(
        `security hygiene reapply failed after ${replayPasses} checks: ${replay.stderr}`,
      );
    console.log(`security hygiene rollback/reapply passed (${replayPasses} checks)`);
  }
} catch (error) {
  failed = true;
  console.error(error?.stderr?.toString?.() || error);
} finally {
  try {
    docker(["rm", "--force", name]);
  } catch {
    /* container already gone */
  }
}
process.exit(failed ? 1 : 0);
