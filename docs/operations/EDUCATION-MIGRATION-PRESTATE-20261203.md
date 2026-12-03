# Education migration target pre-state snapshot

Captured: 2026-12-03 06:46:41 UTC  
Target: Supabase project `qugoaaizclvkzesptovm`  
Migration: `20261203120000_education_admissions_foundation`

This read-only, target-specific snapshot covers the existing objects the migration mutates. It inserts Education permission keys into `public.role_permissions` and creates new `education_*` tables and functions. At capture time there were no Education objects, permission rows, or migration-history record. The snapshot records the existing permission table schema, constraints, indexes, grants, RLS, policies and triggers.

The rollback replay assertion is being added to `scripts/test-full-replay-postgres.mjs`; CI must pass it before the hosted migration is applied.

```json
{
  "project_ref": "qugoaaizclvkzesptovm",
  "server_version": "17.12",
  "company_role_enum": [
    "owner",
    "admin",
    "accountant",
    "bookkeeper",
    "staff",
    "read_only"
  ],
  "role_permissions_rls": true,
  "role_permissions_owner": "postgres",
  "role_permissions_grants": [
    {
      "grantee": "anon",
      "privilege": "DELETE"
    },
    {
      "grantee": "anon",
      "privilege": "INSERT"
    },
    {
      "grantee": "anon",
      "privilege": "REFERENCES"
    },
    {
      "grantee": "anon",
      "privilege": "SELECT"
    },
    {
      "grantee": "anon",
      "privilege": "TRIGGER"
    },
    {
      "grantee": "anon",
      "privilege": "TRUNCATE"
    },
    {
      "grantee": "anon",
      "privilege": "UPDATE"
    },
    {
      "grantee": "authenticated",
      "privilege": "DELETE"
    },
    {
      "grantee": "authenticated",
      "privilege": "INSERT"
    },
    {
      "grantee": "authenticated",
      "privilege": "REFERENCES"
    },
    {
      "grantee": "authenticated",
      "privilege": "SELECT"
    },
    {
      "grantee": "authenticated",
      "privilege": "TRIGGER"
    },
    {
      "grantee": "authenticated",
      "privilege": "TRUNCATE"
    },
    {
      "grantee": "authenticated",
      "privilege": "UPDATE"
    },
    {
      "grantee": "postgres",
      "privilege": "DELETE"
    },
    {
      "grantee": "postgres",
      "privilege": "INSERT"
    },
    {
      "grantee": "postgres",
      "privilege": "REFERENCES"
    },
    {
      "grantee": "postgres",
      "privilege": "SELECT"
    },
    {
      "grantee": "postgres",
      "privilege": "TRIGGER"
    },
    {
      "grantee": "postgres",
      "privilege": "TRUNCATE"
    },
    {
      "grantee": "postgres",
      "privilege": "UPDATE"
    },
    {
      "grantee": "service_role",
      "privilege": "DELETE"
    },
    {
      "grantee": "service_role",
      "privilege": "INSERT"
    },
    {
      "grantee": "service_role",
      "privilege": "REFERENCES"
    },
    {
      "grantee": "service_role",
      "privilege": "SELECT"
    },
    {
      "grantee": "service_role",
      "privilege": "TRIGGER"
    },
    {
      "grantee": "service_role",
      "privilege": "TRUNCATE"
    },
    {
      "grantee": "service_role",
      "privilege": "UPDATE"
    }
  ],
  "education_schema_objects": [],
  "role_permissions_columns": [
    {
      "name": "role",
      "type": "company_role",
      "default": null,
      "not_null": true
    },
    {
      "name": "permission",
      "type": "text",
      "default": null,
      "not_null": true
    }
  ],
  "role_permissions_indexes": [
    "CREATE UNIQUE INDEX role_permissions_pkey ON public.role_permissions USING btree (role, permission)"
  ],
  "education_permission_rows": [],
  "role_permissions_policies": [
    {
      "name": "Signed-in users can read the permission catalogue",
      "check": null,
      "roles": [
        "authenticated"
      ],
      "using": "true",
      "command": "SELECT"
    },
    {
      "name": "mfa_aal2_required",
      "check": "( SELECT private.mfa_requirement_met() AS mfa_requirement_met)",
      "roles": [
        "authenticated"
      ],
      "using": "( SELECT private.mfa_requirement_met() AS mfa_requirement_met)",
      "command": "ALL"
    }
  ],
  "role_permissions_triggers": [],
  "role_permissions_constraints": [
    {
      "name": "role_permissions_pkey",
      "type": "p",
      "definition": "PRIMARY KEY (role, permission)"
    }
  ],
  "education_migration_version_present": 0
}
```


