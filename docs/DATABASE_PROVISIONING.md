# Placely — Linux MySQL 8.0 Database Provisioning Guide

## Why a Dedicated Provisioning Script Exists

The historical SQL files in `sql/` were originally authored on Windows MySQL (`lower_case_table_names = 1`) for an already-created `student_placement_management` database:

- `sql/01_create_database.sql` is empty.
- `sql/02_create_tables.sql` creates MixedCase table names (`Students`, `Companies`, `Placement_Drives`, etc.), whereas Migrations `001`–`006` and all Node.js queries reference lowercase table names (`students`, `companies`, `placement_drives`). On Linux MySQL 8.0 (`lower_case_table_names = 0`), running `02_create_tables.sql` followed by `001`–`006` fails with `ER_NO_SUCH_TABLE`.
- `sql/migrations/001`–`006` each begin with `USE student_placement_management;`, which prevents targeting custom staging or managed database names (such as `placely_staging`, `defaultdb`, or `railway`).

Historical files in `sql/` and `sql/migrations/` are preserved untouched for provenance and existing local environments.

---

## Provisioning a Fresh, Empty Staging or Production Database

Use `sql/provision/00_full_schema_linux_mysql8.sql` **only on a brand-new, empty MySQL 8.0 database**.

### 1. Create the Target Database (if not pre-created by your cloud provider)

```sql
CREATE DATABASE placely_staging
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;
```

### 2. Apply the Consolidated Linux-Compatible Baseline Schema

Pass the target database name on the `mysql` command line (zero hardcoded `USE` statements):

```bash
mysql --ssl-mode=VERIFY_CA --ssl-ca=/path/to/ca.pem \
  -h <DB_HOST> -P <DB_PORT> -u <DB_USER> -p <TARGET_DB_NAME> \
  < sql/provision/00_full_schema_linux_mysql8.sql
```

### 3. Verify Provisioned Objects

```sql
SHOW FULL TABLES;
-- Expected: 25 BASE TABLE entries (all lowercase) + 1 VIEW (`student_placement_details`)

SELECT migration_id, migration_name, applied_at
FROM schema_migrations
ORDER BY migration_id;
-- Expected: 6 rows (001 through 006)

SELECT setting_key, setting_value
FROM institution_settings;
-- Expected: public_analytics_min_cohort_size = 5
```

### 4. Bootstrap Initial Reference Data & First Admin Account

1. Seed institutional departments and skills (via Admin UI after bootstrapping Admin, or an approved institutional seed script — never load sample demo student PII into production).
2. Bootstrap the first Admin account from an interactive TTY shell on the host:

```bash
npm run create-admin
```

*(Note: `scripts/create-admin.js` requires an interactive TTY for password masking; do not run it in non-interactive build hooks.)*

---

## Future Migrations (`007+`)

Because `00_full_schema_linux_mysql8.sql` records `001`–`006` in `schema_migrations`, any future migration (`007_*.sql` onward) should:
- Omit hardcoded `USE <db_name>;` statements.
- Use strictly lowercase table names.
- Record its completion in `schema_migrations`.

---

## Backup & Restore Reference

```bash
# Logical backup (consistent InnoDB snapshot)
mysqldump --single-transaction --quick --hex-blob \
  --ssl-mode=VERIFY_CA --ssl-ca=/path/to/ca.pem \
  -h <DB_HOST> -P <DB_PORT> -u <DB_USER> -p <TARGET_DB_NAME> \
  > placely_backup_$(date -u +%Y%m%dT%H%M%SZ).sql

# Restore into an isolated staging database (never overwrite production unverified)
mysql --ssl-mode=VERIFY_CA --ssl-ca=/path/to/ca.pem \
  -h <STAGING_HOST> -P <STAGING_PORT> -u <STAGING_USER> -p <STAGING_DB> \
  < placely_backup_YYYYMMDDTHHMMSSZ.sql
```

Always coordinate database backups with backups of `UPLOADS_DIR` (`resumes/` and `offers/`) so database file metadata stays synchronized with stored PDFs.
