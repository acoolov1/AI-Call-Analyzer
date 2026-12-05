# Post-migration cleanup — DO AFTER TESTING

Status: **PENDING** — do NOT run these until wisecall has been fully tested and
confirmed stable (plan on a few days of real-world use first).

Context: we migrated off Supabase to a single local Postgres DB `wisecall`
(schemas `core` / `ai` / `freepbx` / `asterisk`). During the migration we left
the old datastores and dependencies in place as hot-standby rollback. Once we
trust the new setup, clean these up.

Full before/after map + rollback steps: `/home/deployer/phase_c_backup/PHASE_C_MIGRATION_MAP.md`

---

## 1. Drop the old standalone Asterisk DB + role
Its data is already folded into `wisecall` (schema `asterisk`). This is just the
now-unused original copy.

```
dropdb -h 127.0.0.1 -p 5432 wisecall_asterisk
psql -h 127.0.0.1 -p 5432 -U wisecall -d wisecall -c "DROP ROLE IF EXISTS wisecall_asterisk;"
```
How to recognize what to delete: the old DB is literally named `wisecall_asterisk`
(vs. the live DB `wisecall`), and the old role is `wisecall_asterisk` (the live
role is `wisecall`). `.env` no longer references either — `ASTERISK_DATABASE_URL`
now points at the `wisecall` DB.

## 2. Remove Supabase (core was on Supabase before Phase B)
Only after the local core DB has run long enough to trust.

- Uninstall dep: `npm --prefix backend remove @supabase/supabase-js` (and frontend if present)
- Delete `backend/src/config/supabase-admin.js` (already imported by nothing)
- Remove env vars: `SUPABASE_*` (backend) and `NEXT_PUBLIC_SUPABASE_*` (frontend)
- Remove the commented-out Supabase `DATABASE_URL` rollback line in `backend/.env`

## 3. Retire the rollback backups (optional, last)
- `/home/deployer/phase_c_backup/` dumps — keep until fully confident, then archive/remove.
- The retained PG16 cluster on port 5433 (rollback) — decommission last.

---

### Safe to remove ONLY after confirming (test checklist)
- [ ] Logins work for existing users (migrated bcrypt passwords) + forgot/reset email
- [ ] User/member CRUD + account provisioning + impersonation
- [ ] Dashboard stats, interactions list, recordings, voicemail
- [ ] A fresh FreePBX test call saves AI analysis into `ai.interactions`
- [ ] Asterisk tenant pages (servers / extensions / devices / trunks) load + edits persist
- [ ] No DB errors in `pm2 logs wisecall-backend` over several days of normal use
