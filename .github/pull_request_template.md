## What & why

## How it was tested
- [ ] `npm test --workspace apps/api` (SQLite) / with `TEST_DATABASE_URL` (PostgreSQL)
- [ ] `npm test --workspace apps/web` and `npm run lint --workspace apps/web`
- [ ] `pytest` in `services/media`
- [ ] E2E (if UI/workflow changed)

## Checklist
- [ ] Schema change? `prisma/schema.prisma` edited **and** `node scripts/gen-sql.mjs` / new migration committed
- [ ] No secrets, real personal data or production credentials
- [ ] Authorization checked server-side for new endpoints (role + resource ownership)
- [ ] OpenAPI (`apps/api/openapi.yaml`) and Postman collection updated for API changes
- [ ] Sandbox integrations still clearly labelled as such
