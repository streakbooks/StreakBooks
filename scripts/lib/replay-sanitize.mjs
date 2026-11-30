// Rewrites only the statements that need Supabase-hosted extensions, which a vanilla Postgres
// container cannot install. Their schemas are stubbed by tests/fixtures/full-replay/
// supabase-platform.sql, so the rest of each migration runs unchanged.
const PLATFORM_EXTENSIONS = [
  "pg_cron",
  "pg_net",
  "supabase_vault",
  "pgsodium",
  "pg_graphql",
  "pg_stat_statements",
  "pgjwt",
  "wrappers",
  "http",
];

export function sanitizeMigration(sql) {
  let out = sql;
  for (const ext of PLATFORM_EXTENSIONS) {
    const name = `"?${ext}"?`;
    out = out.replace(
      new RegExp(`CREATE\\s+EXTENSION\\s+(IF\\s+NOT\\s+EXISTS\\s+)?${name}[^;]*;`, "gi"),
      `-- [replay] platform extension ${ext} provided by stubs;`,
    );
    out = out.replace(
      new RegExp(`(DROP|ALTER)\\s+EXTENSION\\s+(IF\\s+EXISTS\\s+)?${name}[^;]*;`, "gi"),
      `-- [replay] platform extension ${ext} statement skipped;`,
    );
  }
  return out;
}
