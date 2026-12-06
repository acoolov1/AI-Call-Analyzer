# Types (`@wisecall/types`)

Shared TypeScript descriptions of WiseCall's data, used by the frontend today and by the backend once it's converted to TypeScript.

## What goes here
Only the shape of data the API sends and receives, grouped by area:
`asterisk`, `devices`, `accounts`, `permissions`, `calls`, `system`.

## What doesn't
- Logic, hooks or React components (those stay in the apps)
- Frontend-only UI state or backend-only database row formats
- Anything involving secrets

## Why
Renaming a field here shows a type error in every place that still uses the old name.
