# ProcuraX production readiness report (first pass, 28 December 2026)

**Verdict: not yet production-ready.** The worst data-integrity and access bugs found are fixed and covered by tests against a real MongoDB 8 replica set. Security and operations items below are still open.

## Fixed

| # | Severity | Problem and impact | Files | Fix | Evidence (tests/integration) |
|---|---|---|---|---|---|
| 1 | Critical | Issuing a purchase order always failed with a 500 (Mongoose 9 rejects pipeline updates without `updatePipeline`), blocking receipts and invoices | poService | Pass the option | `integrity` goods receipts; `workflows` |
| 2 | Critical | The "one live PO per RFQ" index never built (`$ne` is not allowed in partial indexes), so duplicate orders were possible | PurchaseOrder model | `$in` list of live statuses | index build test; 4 concurrent requests give 1 order |
| 3 | High | Concurrent reservations could reserve the same stock repeatedly | planningService | Transaction with a per-material lock document | 8 requests give 1 reservation |
| 4 | High | Submit, cancel, approve, cancel RFQ and award could be left half done; RFQ creation could revert the requisition after the RFQ existed | requisition, approval, rfq, comparison services | One transaction each, audit entry included | injected-failure tests |
| 5 | High | Department managers could read other departments' orders, receipts, files and delayed-delivery report | scope, po, receipt, document, report services | Server-side department restriction | `isolation` |
| 6 | Medium | Supplier, material, warehouse, BOM, plan, reservation, product, settings and quotation-withdrawal changes left no audit entry | routes, services | Added (bank details redacted) | `workflows` checks redaction |
| 7 | Medium | Malformed JSON and duplicate keys returned 500; parallel first sign-ins failed | errorHandler, authService | 400 / 409; reread the profile | `integrity` |
| 8 | Medium | Vulnerable transitive dependencies | lock files | `npm audit fix` | frontend audit: 0 |
| 9 | Low | Lint error; typecheck failed on a clean checkout | DepartmentsPanel, package.json | Fixed | lint has 0 errors |

## Test results
- Backend unit: 610 passed. Some mocks were updated for the new transactional calls; the old "revert to Approved" test now checks that nothing is reverted by hand (rollback is tested on the real database).
- Backend integration: 141 passed (real database; only Firebase token verification is faked).
- Frontend: 142 passed, build succeeded, 4 lint warnings remain. ML: 18 passed (ML code unchanged).
- All 115 routes: anonymous, pending, suspended and under-permitted callers are refused ([matrix](api-matrix.md)), and each route answered at least one successful request.
- **Not covered:** every invalid input, duplicate and state transition per endpoint; per-endpoint review of response shapes, sorting and pagination.

## Before you deploy
1. Back up the database.
2. In `backend/`, run `npm run db:indexes`. It only reads, and lists RFQs with duplicate orders. Cancel the extras, then run `npm run db:indexes -- --apply`.
3. Look for requisitions stuck in `Submitted` with no approval request (possible under the old code).
4. Tell department managers they now see only their own department. One with no department sees no orders.
5. An audit write failure now rolls back the five workflow steps in fix 4.

Rollback: redeploy the previous code; no records are migrated and the new index can stay.

## Still open
**High**
- MongoDB has no authentication in `docker-compose.prod.yml` (private network only). Enabling it on an existing volume needs a planned user-creation step; use an account that can only insert and find on `auditlogs`.
- No idempotency keys: a repeated stock adjustment, issue or transfer is applied twice.
- Backups and restore, Docker builds and the CI workflow have never been run. No Docker was available here.
- No monitoring, alerting or central logs; `/health` is the only check.

**Medium**
- No malware scanning, quarantine or S3 adapter for documents.
- Audit entries outside fix 4 are written after the change and can be lost. Notifications have no retry or outbox.
- Rate limits are per process, with none specific to AI, forecasting, exports or uploads.
- `npm audit` still reports the `exceljs` dependency chain (`unzipper` high, `uuid` moderate). The forced "fix" downgrades exceljs to 1.7. Python dependencies were not audited.
- Unverified email addresses can be activated by an administrator; token revocation is not checked (suspension is enforced from the database).
- Issuing a draft PO does not re-check that the supplier is still active.
- No browser end-to-end tests, load tests or query-plan review. Stock overview, risk scan and reports load large sets into memory.
- No scheduled jobs (overdue orders, low stock, risk scans).

**Low**
- Dashboard still shows procurement KPIs as unavailable.
- Some pickers load only the first 100 records.
- Reports group dates in UTC, not Bangladesh time (UTC+6).
- Supplier history sums quantities as floating point.
- Report filter options list all suppliers to any report user; any active user can list departments.
- Three `.whl` files are committed in `backend/` and appear unused.
- Backend has no ESLint configuration. OpenAPI does not describe per-endpoint response data.

## Architecture
Routes, services, domain rules, Mongoose models; Next.js front end; optional Python forecaster with a built-in fallback. It is sound and was kept. Single company; no tenant model was added.

## Roadmap for additional features
| Feature | Business decision needed first |
|---|---|
| PO acknowledgement and amendments | Who can amend, and does it need re-approval? |
| Returns and rejections | Replacement, credit note or both? |
| Payment tracking | Partial payments, source of truth, finance integration |
| Configurable approvals | Levels, thresholds, delegation |
| Reminders and notification preferences | Schedule and escalation rules |
| Bulk import | Matching and overwrite rules |
| Advanced analytics, multi-language | Which measures and languages |

## Deployment checklist
- [ ] Backup taken and restore practised
- [ ] `npm run db:indexes -- --apply` succeeded
- [ ] CI green on GitHub
- [ ] MongoDB authentication enabled
- [ ] Demo accounts removed and `NEXT_PUBLIC_SHOW_DEMO_LOGINS=false`
- [ ] HTTPS origin in `FRONTEND_URL`; secrets stored outside the repository
- [ ] Uploads volume backed up
- [ ] Manual browser walk-through of the purchase flow with a real Firebase project
