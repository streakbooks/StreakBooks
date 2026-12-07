import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import net from "node:net";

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
const name = `streakbooks-purchase-orders-${process.pid}`;
const prefix = ["--host=unix:///var/run/docker.sock"];
const postgresBins = [
  process.env.PG_BIN,
  "C:/Program Files/PostgreSQL/19/bin",
  "C:/Program Files/PostgreSQL/18/bin",
  "C:/Program Files/PostgreSQL/17/bin",
].filter(Boolean);
const localPostgresBin = postgresBins.find((candidate) =>
  ["initdb.exe", "pg_ctl.exe", "psql.exe"].every((executable) =>
    existsSync(path.join(candidate, executable)),
  ),
);
let useDocker = false;
try {
  execFileSync("docker", [...prefix, "info"], { stdio: "ignore" });
  useDocker = true;
} catch {
  useDocker = false;
}
let localClusterDir;
let localPort;
let localPsqlArgs;
const localEnv = { ...process.env };
for (const key of [
  "PGHOST",
  "PGPORT",
  "PGDATABASE",
  "PGUSER",
  "PGPASSWORD",
  "PGSERVICE",
  "PGSERVICEFILE",
])
  delete localEnv[key];
localEnv.PGCONNECT_TIMEOUT = "5";
const docker = (args, input) =>
  execFileSync("docker", [...prefix, ...args], {
    env,
    input,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
const dockerSqlArgs = [
  "exec",
  "-i",
  name,
  "psql",
  "-h",
  "127.0.0.1",
  "-X",
  "-q",
  "-A",
  "-t",
  "-U",
  "postgres",
  "-v",
  "ON_ERROR_STOP=1",
];
const sql = (input) =>
  useDocker
    ? docker(dockerSqlArgs, input)
    : execFileSync(path.join(localPostgresBin, "psql.exe"), localPsqlArgs, {
        env: localEnv,
        input,
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
        timeout: 120_000,
        stdio: ["pipe", "pipe", "pipe"],
      });
function localCommand(executable, args, options = {}) {
  if (!localPostgresBin)
    throw Error("Docker is unavailable and PostgreSQL binaries were not found; set PG_BIN.");
  return execFileSync(path.join(localPostgresBin, executable), args, {
    env: localEnv,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
}
async function reserveLocalPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Could not reserve a PostgreSQL port");
  const port = address.port;
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}
const read = (file) => readFileSync(path.join(root, file), "utf8");
function fn(file, functionName) {
  const source = read(file);
  const start = source.indexOf(`CREATE OR REPLACE FUNCTION ${functionName}(`);
  if (start < 0) throw Error(`Missing ${functionName}`);
  return source.slice(start, source.indexOf("$$;", start) + 3);
}
function migration(suffix) {
  const files = readdirSync(path.join(root, "supabase/migrations")).filter((file) =>
    file.endsWith(suffix),
  );
  const nonempty = files.filter((file) => read(`supabase/migrations/${file}`).trim());
  if (nonempty.length !== 1)
    throw Error(`Expected one nonempty ${suffix} migration, found ${nonempty.length}`);
  console.log(`Applying isolated migration: ${nonempty[0]}`);
  sql(read(`supabase/migrations/${nonempty[0]}`));
}
try {
  if (useDocker) {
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
      "768m",
      "-e",
      "POSTGRES_HOST_AUTH_METHOD=trust",
      "postgres:17",
    ]);
    let ready = false;
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]);
        ready = true;
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    if (!ready) throw Error("Isolated Postgres did not become ready");
  } else {
    if (!localPostgresBin)
      throw Error("Docker is unavailable and PostgreSQL binaries were not found; set PG_BIN.");
    localClusterDir = mkdtempSync(path.join(os.tmpdir(), "streakbooks-purchase-orders-"));
    localPort = await reserveLocalPort();
    console.log(
      `Starting isolated local PostgreSQL ${path.basename(localPostgresBin)} on port ${localPort}`,
    );
    localCommand("initdb.exe", [
      "-D",
      localClusterDir,
      "-U",
      "postgres",
      "--auth-local=trust",
      "--auth-host=trust",
      "--no-locale",
    ]);
    localCommand(
      "pg_ctl.exe",
      [
        "-D",
        localClusterDir,
        "-l",
        path.join(localClusterDir, "postgres.log"),
        "-o",
        `-h 127.0.0.1 -p ${localPort}`,
        "-w",
        "start",
      ],
      { stdio: "ignore", timeout: 60_000 },
    );
    console.log("Isolated local PostgreSQL is ready");
    localPsqlArgs = [
      "-h",
      "127.0.0.1",
      "-p",
      String(localPort),
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-X",
      "-q",
      "-A",
      "-t",
      "-v",
      "ON_ERROR_STOP=1",
    ];
  }
  const readyArgs = ["-h", "127.0.0.1", "-p", String(localPort), "-U", "postgres"];
  // pg_ctl -w already waited for the local server to become ready. Avoid a
  // second TCP readiness loop because restricted Windows sandboxes can bind
  // loopback successfully but deny the probe itself.
  let ready = useDocker || Boolean(localClusterDir);
  for (let attempt = 0; !ready && attempt < 120; attempt++) {
    try {
      localCommand("pg_isready.exe", readyArgs);
      ready = true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  if (!ready) throw Error("Isolated Postgres did not become ready");
  sql(read("tests/fixtures/workflows/baseline.sql"));
  sql(read("tests/fixtures/workflows/purchase-orders-baseline.sql"));
  sql(read("tests/fixtures/workflows/organisation-config-baseline.sql"));
  sql(
    fn(
      "supabase/migrations/20261019200000_cross_cutting_settings_fx_demo.sql",
      "public.record_audit_event",
    ),
  );
  sql(
    fn(
      "supabase/migrations/20261024100000_purchases_document_prefixes.sql",
      "public.allocate_document_number",
    ),
  );
  sql(
    fn(
      "supabase/migrations/20261022125237_settings_centre_foundation.sql",
      "public.assert_journal_date_unlocked",
    ),
  );
  // Use the latest committed shared engine and reversal bodies, not replacement stubs.
  sql(
    fn(
      "supabase/migrations/20261107141000_expense_management_petty_cash.sql",
      "public.post_journal",
    ),
  );
  sql(
    fn(
      "supabase/migrations/20261105180000_basic_global_payroll_payments.sql",
      "public.reverse_journal_on",
    ),
  );
  sql(
    fn(
      "supabase/migrations/20261023170000_ledger_write_path_hardening.sql",
      "public.lookup_fx_rate_to_base",
    ),
  );
  migration("_accounting_workflow_depth.sql");
  migration("_po_goods_receipt.sql");
  migration("_po_partial_bill_from_received.sql");
  // Apply enhancements by their real filenames so dependency order matches deployment.
  const enhancements = readdirSync(path.join(root, "supabase/migrations"))
    .filter(
      (file) =>
        /_po_(lifecycle_controls|billing_integrity|requisitions)\.sql$/.test(file) &&
        read(`supabase/migrations/${file}`).trim(),
    )
    .sort();
  if (enhancements.length !== 3) throw Error("Expected all three PO enhancement migrations");
  for (const file of enhancements) {
    console.log(`Applying isolated migration: ${file}`);
    sql(read(`supabase/migrations/${file}`));
  }
  migration("_purchase_rfq_tenders.sql");
  migration("_purchase_agreements.sql");
  migration("_purchase_order_returns.sql");
  migration("_procurement_profiles_and_requisition_policy.sql");
  migration("_procurement_four_way_matching.sql");
  migration("_remove_duplicate_purchase_bill_index.sql");
  sql(
    "SELECT public.po_test_assert(to_regclass('public.purchase_bills_company_status_idx') IS NOT NULL AND to_regclass('public.purchase_bills_company_status_due_idx') IS NULL, 'duplicate purchase bill index is removed and the canonical index is retained');",
  );
  sql(
    "INSERT INTO public.organisation_config(company_id,category,document) VALUES ('10000000-0000-4000-8000-000000000001','purchases','{\"requisitions_enabled\":true}'::jsonb);",
  );
  console.log(sql(read("tests/integration/purchase-orders.sql")).trim());
  console.log(sql(read("tests/integration/purchase-orders-billing.sql")).trim());
  console.log(sql(read("tests/integration/purchase-orders-journal-security.sql")).trim());
  console.log(sql(read("tests/integration/purchase-orders-foreign-currency.sql")).trim());
  console.log(sql(read("tests/integration/purchase-orders-requisitions.sql")).trim());
  // Concurrency scenarios are deliberately separate transactions and connections.
  const scenarios = [
    "purchase-orders-race",
    "purchase-orders-convert-race",
    "purchase-orders-requisition-race",
    "purchase-orders-authorise-race",
    "purchase-orders-void-race",
  ];
  for (const scenario of scenarios) {
    const raceSource = read(`tests/integration/${scenario}.sql`);
    const race = () =>
      useDocker
        ? promisify(execFile)("docker", [...prefix, ...dockerSqlArgs, "-c", raceSource], {
            env,
            maxBuffer: 1024 * 1024,
          })
        : promisify(execFile)(
            path.join(localPostgresBin, "psql.exe"),
            [...localPsqlArgs, "-c", raceSource],
            {
              env: localEnv,
              maxBuffer: 1024 * 1024,
            },
          );
    await Promise.all([race(), race(), race()]);
    console.log(sql(read(`tests/integration/${scenario}-check.sql`)).trim());
  }
  console.log(sql(read("tests/integration/purchase-agreements.sql")).trim());
  console.log(sql(read("tests/integration/procurement-controls.sql")).trim());
  console.log(sql(read("tests/integration/procurement-four-way-matching.sql")).trim());
  migration("_supplier_order_confirmations.sql");
  console.log(sql(read("tests/integration/purchase-order-supplier-confirmations.sql")).trim());
  migration("_purchase_order_bill_variance_controls.sql");
  console.log(sql(read("tests/integration/purchase-order-bill-variance.sql")).trim());
  migration("_purchase_receiving_queues.sql");
  console.log(sql(read("tests/integration/purchase-receiving-queues.sql")).trim());
  migration("_purchase_order_second_approval.sql");
  console.log(sql(read("tests/integration/purchase-order-second-approval.sql")).trim());
  sql(read("tests/fixtures/workflows/payment-browse.sql"));
  migration("_supplier_payment_browse.sql");
  sql(read("tests/integration/payment-browse.sql"));
  migration("_supplier_payment_allocation_atomic.sql");
  migration("_supplier_payment_write_boundary.sql");
  sql(read("tests/integration/payment-write-boundary.sql"));
  sql(read("tests/integration/payment-allocation.sql"));
  const confirmationRace = read("tests/integration/purchase-orders-supplier-confirmation-race.sql");
  const runConcurrent = (source) =>
    useDocker
      ? promisify(execFile)("docker", [...prefix, ...dockerSqlArgs, "-c", source], {
          env,
          maxBuffer: 1024 * 1024,
        })
      : promisify(execFile)(
          path.join(localPostgresBin, "psql.exe"),
          [...localPsqlArgs, "-c", source],
          {
            env: localEnv,
            maxBuffer: 1024 * 1024,
          },
        );
  const allocationRace = read("tests/integration/payment-allocation-race.sql");
  await Promise.all(Array.from({ length: 3 }, () => runConcurrent(allocationRace)));
  sql(`SELECT public.po_test_assert((SELECT unallocated_minor=30 FROM public.supplier_payments WHERE reference='old_10%')
    AND (SELECT amount_paid_minor=20 AND status='partly_paid' FROM public.purchase_bills WHERE id='80000000-0000-4000-8000-000000000003')
    AND (SELECT count(*)=2 FROM public.supplier_payment_allocations),'concurrent retries consume one payment balance once');`);
  sql(read("tests/fixtures/workflows/payment-posting.sql"));
  sql(
    fn(
      "supabase/migrations/20261024110200_sales_ar_receipt_credit_rpcs.sql",
      "public.sales_is_deposit_account",
    ),
  );
  for (const helper of ["ops_ap_control_account", "ops_minor_to_base", "ops_fx_account"]) {
    sql(fn("supabase/migrations/20261025300100_ops_money_documents_rpcs.sql", "public." + helper));
  }
  const paymentsFile = "supabase/migrations/20261025300200_ops_purchases_payments_fx.sql";
  sql(fn(paymentsFile, "public.ops_record_supplier_payment"));
  sql(
    "REVOKE ALL ON FUNCTION public.ops_record_supplier_payment(uuid,uuid,jsonb,date,uuid,text) FROM PUBLIC,anon,authenticated",
  );
  sql(fn(paymentsFile, "public.record_supplier_payment"));
  sql(read("tests/integration/payment-posting.sql"));
  sql(read("tests/integration/payment-fx-reconciliation.sql"));
  sql(read("tests/fixtures/workflows/payment-advance.sql"));
  const fxFile = "supabase/migrations/20261025110000_fx_realised_unrealised.sql";
  const fxSource = read(fxFile);
  sql(
    fxSource.slice(
      fxSource.indexOf("CREATE TABLE IF NOT EXISTS public.fx_journal_tags"),
      fxSource.indexOf("CREATE OR REPLACE FUNCTION public.fx_realise_allocation"),
    ),
  );
  for (const name of ["fx_to_base_minor", "ledger_control_account", "ensure_fx_account"])
    sql(fn("supabase/migrations/20261025090000_ac_foundation.sql", "public." + name));
  for (const name of [
    "fx_realise_allocation",
    "fx_reverse_realised",
    "trg_fx_alloc_delete",
    "trg_fx_purchase_alloc_delete",
  ])
    sql(fn(fxFile, "public." + name));
  sql(read("supabase/migrations/20261025310000_fx_inline_guard.sql"));
  sql(
    fxSource.slice(
      fxSource.indexOf("CREATE TRIGGER fx_purchase_payment_update"),
      fxSource.indexOf("FOR EACH ROW EXECUTE FUNCTION public.trg_fx_purchase_alloc_delete();") +
        "FOR EACH ROW EXECUTE FUNCTION public.trg_fx_purchase_alloc_delete();".length,
    ),
  );
  const dates = read(
    "supabase/migrations/20261104081033_cash_source_links_and_report_snapshots.sql",
  );
  sql(
    dates.slice(
      dates.indexOf("CREATE FUNCTION private.date_supplier_cash_allocation"),
      dates.indexOf("COMMENT ON COLUMN public.supplier_payment_allocations"),
    ),
  );
  sql(
    fn(
      "supabase/migrations/20261117205000_supplier_payment_void_date.sql",
      "public.reverse_supplier_payment",
    ),
  );
  migration("_supplier_advance_fx_dates.sql");
  sql(read("tests/integration/payment-advance.sql"));
  sql(fn(paymentsFile,"public.record_supplier_payment_batch"));
  migration("_supplier_payment_release.sql");
  sql(read("tests/integration/payment-release.sql"));
  sql(read("supabase/rollback/20261207153000_supplier_payment_release.sql"));
  sql(read("supabase/rollback/20261207150000_supplier_advance_fx_dates.sql"));
  sql(read("supabase/rollback/20261207084500_supplier_payment_write_boundary.sql"));
  sql(read("supabase/rollback/20261207083000_supplier_payment_allocation_atomic.sql"));
  sql(read("supabase/rollback/20261207082500_supplier_payment_browse.sql"));
  const approvalRace = read("tests/integration/purchase-order-second-approval-race.sql");
  await Promise.all(Array.from({ length: 3 }, () => runConcurrent(approvalRace)));
  sql(`DO $$ DECLARE po uuid:=(SELECT value FROM public.po_test_context WHERE key='dual_race'); BEGIN
    PERFORM public.po_test_assert(EXISTS(SELECT FROM public.purchase_orders WHERE id=po AND version=7 AND approval_state='pending' AND first_reviewer_id='00000000-0000-4000-8000-000000000003' AND approved_by IS NULL),'concurrent retries record exactly one first decision');
    PERFORM public.po_test_assert((SELECT count(*) FROM public.audit_events WHERE entity_id=po AND action='purchase_order.first_review')=2,'one first review audited per submission');
  END $$;`);
  await Promise.all(Array.from({ length: 3 }, () => runConcurrent(confirmationRace)));
  console.log(
    sql(read("tests/integration/purchase-orders-supplier-confirmation-race-check.sql")).trim(),
  );
  console.log(sql(read("tests/integration/purchase-orders-reset.sql")).trim());
  sql(read("supabase/rollback/20261207001500_purchase_order_second_approval.sql"));
  sql(read("supabase/rollback/20261207000500_purchase_receiving_queues.sql"));
  sql(read("supabase/rollback/20261206161044_supplier_order_confirmations.sql"));
  sql(`DO $$ BEGIN
    PERFORM public.po_test_assert(to_regprocedure('public.record_purchase_order_supplier_confirmation(uuid,uuid,uuid,date,text,jsonb)') IS NULL,'supplier confirmation rollback removes public RPC');
    PERFORM public.po_test_assert(to_regprocedure('private.record_purchase_order_supplier_confirmation(uuid,uuid,uuid,date,text,jsonb)') IS NULL,'supplier confirmation rollback removes privileged implementation');
  END $$;`);
  sql(read("supabase/rollback/20261206164419_purchase_order_bill_variance_controls.sql"));
  sql(`DO $$ BEGIN
    PERFORM public.po_test_assert(to_regprocedure('public.update_purchase_order_bill_line_price_atomic(uuid,uuid,uuid,bigint,bigint,timestamptz,text)') IS NULL,'bill price amendment rollback removes public RPC');
    PERFORM public.po_test_assert(to_regclass('public.purchase_bill_variance_exceptions') IS NULL,'variance exception rollback removes its table');
    PERFORM public.po_test_assert(position('Purchase-order bill lines are fixed' in pg_get_functiondef('private.guard_po_bill_line()'::regprocedure))>0,'bill price amendment rollback restores exact source-line guard');
    PERFORM public.po_test_assert(position('Cumulative billed quantities or amounts exceed received order allocation.' in pg_get_functiondef('private.validate_purchase_order_bill(uuid,uuid)'::regprocedure))>0,'bill price amendment rollback restores exact match validator');
  END $$;`);
  sql(read("supabase/rollback/20261205025556_procurement_four_way_matching.sql"));
  sql(`DO $$ DECLARE converter text := pg_get_functiondef('private.convert_purchase_order_atomic(uuid,uuid)'::regprocedure); activity text := pg_get_functiondef('public.get_purchase_order_activity(uuid,uuid)'::regprocedure); BEGIN
    PERFORM public.po_test_assert(NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='purchase_order_lines' AND column_name IN ('quantity_inspected','quantity_accepted')),'four-way rollback removes inspection counters');
    PERFORM public.po_test_assert(position('quantity_received' in converter)>0 AND position('quantity_accepted' in converter)=0,'four-way rollback restores received-quantity billing');
    PERFORM public.po_test_assert(position('purchase_order_receipt_inspections' in activity)=0,'four-way rollback restores activity contract');
  END $$;`);
  console.log(
    `Purchase order integration suite passed: ${sql("SELECT count(*) FROM public.po_test_results;").trim()} SQL assertions, including ${scenarios.length + 3} races of three real concurrent transactions, followed by purchase migration rollback checks. Isolated fixtures only; no live/staging database or external delivery was tested.`,
  );
} catch (error) {
  const output = error?.stderr?.toString() || error?.stdout?.toString();
  if (output) console.error(output);
  throw error;
} finally {
  if (useDocker) {
    try {
      docker(["rm", "--force", name]);
    } catch {
      /* Startup may have failed before a container existed. */
    }
  } else if (localClusterDir) {
    try {
      localCommand("pg_ctl.exe", ["-D", localClusterDir, "-m", "fast", "-w", "stop"], {
        stdio: "ignore",
        timeout: 30_000,
      });
    } catch {
      /* Startup may have failed before the local server became ready. */
    }
    const tempRoot = path.resolve(os.tmpdir());
    const target = path.resolve(localClusterDir);
    const relative = path.relative(tempRoot, target);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw Error(`Refusing to remove unexpected temporary PostgreSQL path: ${target}`);
    }
    rmSync(target, { recursive: true, force: true });
  }
}
