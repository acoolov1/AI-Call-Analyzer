# Config (`@wisecall/config`)

Shared tooling settings for every app and package.

- `tsconfig.base.json` – common TypeScript compiler options. Each project's `tsconfig.json` extends it and adds only what's specific to it (for example Next.js settings in the frontend).

Shared lint and format settings belong here too once they're added.
