# Repository Guidelines

## Project Structure

The TypeScript application lives in `cairn-x/`. Under `src/`, `server/` owns the Hono API and SQLite persistence, `scheduler/` dispatches work and manages leases, `worker/` runs tasks in Docker, and `agents/` contains the PI runtime and prompts. Keep protocol types in `contracts/` and cross-layer utilities in `shared/`.

The React workbench lives in `src/web/`, with static assets in `src/web/public/` and `src/server/static/`. Tests are grouped by subsystem in `cairn-x/tests/`, including frontend tests in `tests/web/` relative to `cairn-x/`. See `docs/` for module boundaries and tool contracts.

## Build, Test, and Development

Use Node.js 22.19 or later. Run these commands from `cairn-x/`.

- `npm ci` installs locked dependencies.
- `npm run build:web` builds the workbench into `dist-web/`.
- `npm run dev -- --config dispatch.yaml --import-config` starts Server and Dispatcher with first-run configuration. Omit `--import-config` on later runs. Follow the root README for credentials, the Docker Worker image, and network setup.
- `npm run dev:web` starts the Vite frontend development server.
- `npm test` builds the workbench and runs Vitest.
- `npm run check` runs TypeScript, oxlint, Prettier, dependency checks, Knip, and core regressions. Run it before committing. The repository uses this local gate in place of CI.

## Coding Style

Use strict TypeScript and ES modules. Follow Prettier's tabs, 100-character print width, double quotes, and trailing commas. Use camelCase for functions and variables, PascalCase for types and React components, and kebab-case for backend filenames. Run `npm run format` to apply formatting.

## Testing

Name Vitest tests `*.test.ts`. Add regression coverage for behavior changes, especially leases, cancellation, authentication, and execution protocols. Run focused tests with `npm test -- tests/orchestrator/heartbeat.test.ts`. There is no numeric coverage threshold. Docker E2E tests require `CAIRN_TEST_DOCKER=1`, an isolated `CAIRN_TEST_NETWORK`, and `CAIRN_TEST_CONTROL_HOST`.

## Commits and Pull Requests

Keep commits focused and follow patterns such as `fix(server): cap JSON request bodies` or `docs: clarify local setup`. Explain the problem, resulting behavior, and validation in the PR. Link relevant issues and include screenshots for workbench changes.

## Configuration and Persistence

Start from `.env.example` and `cairn-x/dispatch.example.yaml`. Use distinct web and API credentials. Keep credentials, local config, runtime data, and VPN files out of Git. Update the SQLite schema and its callers together. Use fresh databases for schema changes and avoid migration code.
