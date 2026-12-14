---
paths:
  - "**/*.sql"
---
# SQL and migrations

> Extends [common/coding-style.md](../common/coding-style.md) and [common/security.md](../common/security.md). Written for Postgres; check the engine before applying an engine-specific rule.

## Migrations

- A migration that has run on any database but your own is never edited. Add a new one.
- Use the migration tool and naming the project has (Supabase CLI, Prisma, Drizzle, Alembic, dbt). No schema change by hand beside it.
- A migration does one thing, and runs safely on a database that holds data. Add a column as nullable or with a default; backfill in batches; add the constraint last.
- On a large live table: `CREATE INDEX CONCURRENTLY`, outside a transaction; add a foreign key or check as `NOT VALID`, then `VALIDATE CONSTRAINT`. Say so when a statement rewrites or locks a whole table.
- Renaming or dropping a column or table breaks the code that is running. Expand, move readers and writers, then contract, in separate deploys.
- Before writing `DROP`, `TRUNCATE`, or a `DELETE` or `UPDATE` without `WHERE`, tell the person what it destroys and wait for a yes.

## Schema

- Every table has a primary key. A foreign key is declared, and the column that holds it is indexed.
- `timestamptz`, not `timestamp`. `text`, not `varchar(n)`, unless the limit is a business rule. `numeric` for money, never a float.
- Supabase and other exposed schemas: every table has row-level security on, with a policy per operation. A policy calls `(select auth.uid())`, so that it runs once per query. The service-role key never reaches a client.
- A `SECURITY DEFINER` function sets its own `search_path`.

## Queries

- Parameters always. Never text joined into SQL.
- Name the columns: no `SELECT *` in application code. A list has a `LIMIT`; a long one pages by key, not by `OFFSET`.
- No query inside a loop: fetch the related rows in one query or one batch.
- For a new or changed query on a large table, read `EXPLAIN (ANALYZE, BUFFERS)` on realistic data, and add the index it needs.
- Keywords in upper case, names in `snake_case`, one clause per line. A CTE rather than a nested subquery.
