import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const name = `streakbooks-education-${process.pid}`;
const read = (file) => readFileSync(path.join(root, file), "utf8");
const run = (file, args, input) =>
  execFileSync(file, args, { input, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
const runDetached = (file, args) => execFileSync(file, args, { stdio: "ignore" });
const commandPath = (command) => {
  try {
    return execFileSync(process.platform === "win32" ? "where.exe" : "which", [command], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split(/\r?\n/)[0]
      .trim();
  } catch {
    return null;
  }
};

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Could not reserve a local PostgreSQL port");
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

async function runWithDocker(dockerPath) {
  const docker = (args, input) => run(dockerPath, args, input);
  const psql = [
    "exec",
    "-i",
    name,
    "psql",
    "-h",
    "127.0.0.1",
    "-X",
    "-q",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "postgres",
  ];
  const sql = (input) => docker(psql, input);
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
      "1g",
      "--cpus",
      "2",
      "-e",
      "POSTGRES_HOST_AUTH_METHOD=trust",
      "postgres:17",
    ]);
    let ready = false;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      try {
        docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]);
        ready = true;
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    if (!ready) throw new Error("Isolated Education Docker database did not start");
    runSqlSuite(sql);
  } finally {
    try {
      docker(["rm", "--force", name]);
    } catch {
      /* Only this process-specific disposable container is removed. */
    }
  }
}

async function runWithLocalPostgres(binaries) {
  console.log("Docker unavailable; preparing a loopback-only PostgreSQL fixture.");
  const fixtureRoot = path.join(root, "tmp");
  mkdirSync(fixtureRoot, { recursive: true });
  const dataDirectory = mkdtempSync(path.join(fixtureRoot, "education-pg-"));
  const port = await freePort();
  const logPath = path.join(dataDirectory, "postgres.log");
  let started = false;
  const psql = (input) =>
    run(
      binaries.psql,
      [
        "-h",
        "127.0.0.1",
        "-p",
        String(port),
        "-X",
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
      ],
      input,
    );

  try {
    console.log("Initialising temporary PostgreSQL cluster.");
    run(binaries.initdb, [
      "-D",
      dataDirectory,
      "-U",
      "postgres",
      "--auth-local=trust",
      "--auth-host=trust",
      "--no-instructions",
    ]);
    console.log("Starting temporary PostgreSQL cluster.");
    runDetached(binaries.pg_ctl, [
      "-D",
      dataDirectory,
      "-o",
      `-h 127.0.0.1 -p ${port}`,
      "-l",
      logPath,
      "-w",
      "start",
    ]);
    started = true;
    console.log("Applying Education migration and integration assertions.");
    runSqlSuite(psql);
  } finally {
    if (started) {
      try {
        runDetached(binaries.pg_ctl, ["-D", dataDirectory, "-m", "fast", "-w", "stop"]);
      } catch {
        /* The process is confined to this uniquely-created temporary cluster. */
      }
    }
    const resolvedTemp = path.resolve(fixtureRoot);
    const resolvedData = path.resolve(dataDirectory);
    if (
      path.dirname(resolvedData) !== resolvedTemp ||
      !path.basename(resolvedData).startsWith("education-pg-")
    ) {
      throw new Error(
        `Refusing to remove unexpected PostgreSQL fixture directory: ${resolvedData}`,
      );
    }
    rmSync(resolvedData, { recursive: true, force: true });
  }
}

function runSqlSuite(sql) {
  sql(read("tests/fixtures/nonprofit/baseline.sql"));
  sql(read("tests/fixtures/education/sales-ar-contract.sql"));
  for (const migration of [
    "supabase/migrations/20261128290000_education_admissions_foundation.sql",
    "supabase/migrations/20261128291000_education_academic_terms.sql",
    "supabase/migrations/20261128292000_education_classes_subjects.sql",
  ]) {
    sql(`BEGIN;\n${read(migration)}\nCOMMIT;`);
  }
  sql(read("tests/fixtures/education/payroll-employees.sql"));
  sql(
    `BEGIN;\n${read("supabase/migrations/20261128293000_education_teacher_assignments.sql")}\nCOMMIT;`,
  );
  sql(
    `BEGIN;\n${read("supabase/migrations/20261128294000_education_class_placement.sql")}\nCOMMIT;`,
  );
  sql(`BEGIN;\n${read("supabase/migrations/20261128295000_education_timetable.sql")}\nCOMMIT;`);
  sql(`BEGIN;\n${read("supabase/migrations/20261128296000_education_attendance.sql")}\nCOMMIT;`);
  sql(`BEGIN;\n${read("supabase/migrations/20261128297000_education_fee_billing.sql")}\nCOMMIT;`);
  sql(
    `BEGIN;\n${read("supabase/migrations/20261128298000_education_teacher_substitutions.sql")}\nCOMMIT;`,
  );
  sql(
    `BEGIN;\n${read("supabase/migrations/20261128299000_education_exams_gradebook.sql")}\nCOMMIT;`,
  );
  sql(
    `BEGIN;\n${read("supabase/migrations/20261129000000_education_guardian_management.sql")}\nCOMMIT;`,
  );
  sql(
    `BEGIN;\n${read("supabase/migrations/20261129010000_education_student_lifecycle.sql")}\nCOMMIT;`,
  );
  sql(
    `BEGIN;\n${read("supabase/migrations/20261129020000_education_student_profile.sql")}\nCOMMIT;`,
  );
  sql(`BEGIN;\n${read("supabase/migrations/20261129030000_education_scholarships.sql")}\nCOMMIT;`);
  sql(read("tests/integration/education-admissions.sql"));
  console.log("Education isolated PostgreSQL suite passed.");
}

const dockerPath = commandPath("docker");
if (dockerPath) {
  console.log("Using isolated PostgreSQL Docker fixture.");
  await runWithDocker(dockerPath);
} else {
  const binaries = {
    initdb: commandPath("initdb"),
    pg_ctl: commandPath("pg_ctl"),
    psql: commandPath("psql"),
  };
  if (Object.values(binaries).some((binary) => !binary)) {
    throw new Error(
      "Education PostgreSQL tests require Docker or local initdb, pg_ctl and psql binaries.",
    );
  }
  await runWithLocalPostgres(binaries);
}
