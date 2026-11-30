# Security Debt

Accepted risks and known debt. Rows are added by the finalizer from US §8 accepted risks.

| ID | Risk | Location | Accepted in | Date |
|----|------|----------|-------------|------|
| SD-001 | Uniqueness of registrations / attendance is only tested against a faked DB. The unique indexes, InnoDB locking and the dedup `DELETE` are not covered by automated tests (checked once by hand on the dev DB). | `backend/src/database/migrations/1796000000000-AddUniqueActivityParticipants.ts` | US-002 D6 (R1) | 2026-11-30 |
| SD-002 | The migration keeps the attendance row *created last* for each duplicate pair. Because `validatedAt` is never updated, that row may not hold the latest present/absent decision. Accepted because no database with real data exists yet. Re-check before running it on real data. | `backend/src/database/migrations/1796000000000-AddUniqueActivityParticipants.ts` | US-002 D4 (R2) | 2026-11-30 |
| SD-003 | Attendance traceability gap: `validatedBy` is never set, and `validatedAt` is the creation date, never updated when the value changes. | `backend/src/activities/entities/attendance-validation.entity.ts`, `backend/src/activities/activities.service.ts` | US-002 §3 (out of scope, separate issue) | 2026-11-30 |
| SD-004 | Bulk-add participants body has no DTO, no size limit and no UUID check. Each id costs 2 sequential DB round-trips, so a user with `ATTENDANCE_VALIDATE` can keep a connection busy (pre-existing). | `backend/src/activities/activities.controller.ts:150-151`, `backend/src/activities/activities.service.ts:274` | US-002 §8 🟢 (separate issue) | 2026-11-30 |
| SD-005 | Registration racing with an unregistration by the same member: the re-read after a duplicate error is empty, so the original error is rethrown (HTTP 500). The window is a few ms. | `backend/src/activities/activities.service.ts` (`register`) | US-002 §5 R3, §8 | 2026-11-30 |
| SD-006 | The migration globs use extglob `!(*.spec)`. If a future tool or TypeORM upgrade stops supporting it, no migration loads and `migration:run` silently reports "No migrations are pending". Check `migration:show` lists every migration. | `backend/src/database/datasource.ts:18`, `backend/src/app.module.ts:26` | US-002 §5 R6 | 2026-11-30 |
| SD-007 | Entity/DB schema drift that predates US-002 (found by `migration:generate`): `activities.createdById` (`varchar(255)` in the entity vs `varchar(36)` + FK in the DB) and `users.active` (default `0` vs `1`). | `backend/src/activities/entities/activity.entity.ts`, `backend/src/users/entities/user.entity.ts` | US-002 §6 (separate issue) | 2026-11-30 |
| SD-008 | Unpublish racing with a registration / attendance write: no lock between the participation COUNT (R10) and the status update, nor between the status check and the INSERT in register / validatePresence / bulkAddParticipants. A registration or attendance row can land on a draft. Window of a few ms; the manager can delete it (D12). | `backend/src/activities/activities.service.ts` (updateStatus, register, validatePresence, bulkAddParticipants) | US-004 D21 (A) | 2026-11-30 |
| SD-009 | A holder of `activity:delete`, or of `attendance:validate`, without `activity:edit` / `activity:publish` can infer that a draft exists from its id: `DELETE /activities/:id` answers 200 instead of 404, and validate / invalidate / bulk-add answer 400 `ACTIVITY_NOT_PUBLISHED` instead of 404. No seed role or account has these permissions alone; a role created later would. | `backend/src/activities/activities.service.ts` (deleteActivity, assertAttendanceValidationAllowed) | US-004 §5 Risks, R8, §8 🟢 | 2026-11-30 |
## History
- 2026-11-23 — onboard
- 2026-11-30 — US-002: SD-001 to SD-007
- 2026-11-30 — US-004: SD-008, SD-009
