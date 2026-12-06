# DB (`@wisecall/db`)

All SQL migrations for the `wisecall` database.

- `migrations/asterisk/` – the `asterisk` schema. Applied in order by
  `pnpm --filter @wisecall/backend setup-asterisk-db`, which re-runs every file, so each one must be safe to re-run.
- `migrations/core/` – historical changes to the `core` schema. There's no baseline file yet, so a fresh
  install can't create `core` from here.

The runners live in the backend (they use its database connection) and find these files through this package.
