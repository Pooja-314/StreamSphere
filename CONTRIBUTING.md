# Contributing & Git workflow

## Repository layout
```
apps/api            Express API (TypeScript) — prisma/, src/{http,modules,integrations,jobs}, tests/, openapi.yaml
apps/web            Next.js frontend — src/{app,components,lib}, tests/ (RTL), e2e/ (Playwright)
services/media      FastAPI media & recommendation service — app/, tests/, scripts/benchmark.py
docs/               screenshots, test report, submission documents (Markdown + PDF)
postman/            generated Postman collection and environments
scripts/            backup/restore, poster generator
.github/            CI, deploy, Dependabot, PR template
```

## Branching
- `main` is always deployable and protected.
- Short-lived branches: `feat/<topic>`, `fix/<topic>`, `chore/<topic>`, `docs/<topic>`.
- Open a PR using the template. CI must pass. Squash-merge with a Conventional Commit title.

## Commit convention
[Conventional Commits](https://www.conventionalcommits.org/): `feat(api): …`, `fix(web): …`, `test: …`, `docs: …`, `chore(ci): …`. Each commit should build and pass tests on its own.

## Recommended branch protection for `main`
- Require a pull request with at least one approval. Dismiss stale approvals on new commits.
- Require status checks: `Frontend — lint, typecheck, unit tests, build`, `Backend — typecheck, migrations, tests`, `Python media service — pytest`, `Security — secrets, dependencies, static analysis`, `Docker images build` (and `End-to-end` once stable).
- Require branches to be up to date. Require conversation resolution. Block force pushes and deletions.
- Restrict who can push. Require signed commits if your organisation supports it.
- Use GitHub **Environments** (`production`, `staging`) with required reviewers for the Deploy workflow. Keep deploy-hook URLs as environment secrets.

## Database migration versioning
1. Edit `apps/api/prisma/schema.prisma`.
2. Create a migration against a dev PostgreSQL: `cd apps/api && npx prisma migrate dev --name <change>`.
3. Regenerate clients and the SQLite bootstrap: `npm run db:generate && node scripts/gen-sql.mjs` (the generator only rewrites the `init` migration; new migrations come from Prisma).
4. Commit the schema, the migration folder and `prisma/sqlite/init.sql` together. Never edit an applied migration.
5. CI verifies there is no drift (`prisma migrate diff --exit-code`).

## API changes
Update `apps/api/scripts/gen_openapi.py`, then run `python3 apps/api/scripts/gen_openapi.py` to regenerate `openapi.yaml` and the Postman collection. `tests/openapi.test.ts` fails if a documented route does not exist.

## Release process
1. Update `CHANGELOG.md` (Keep a Changelog format) and bump versions.
2. Tag `vX.Y.Z` on `main` and create a GitHub Release with the changelog section.
3. The Deploy workflow runs after green CI on `main`.

## Definition of done
Tests for success, invalid input, authorization and failure paths · docs and OpenAPI updated · security checklist in `SECURITY.md` reviewed · no secrets or real personal data.
