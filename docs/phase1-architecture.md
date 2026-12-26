# FIRST CLASS — Phase 1 Architecture Notes

## Scope Implemented
Phase 1 establishes the **Programme & Content Foundation** with server-enforced access control (Firestore Security Rules), configurable data models, cohort isolation, content versioning, and an honest unconfigured Metric Registry.

## Persistence & Auth Architecture
- **Database:** Firebase Firestore Enterprise Edition (`firebase-applet-config.json`, explicit `firestoreDatabaseId`).
- **Authentication:** Firebase Authentication (Google Sign-In popup).
- **Authorization:** Hardened, deny-by-default rules in `firestore.rules` (linted with `@firebase/eslint-plugin-security-rules` and deployed).
  - Bootstrapped Super Administrator: verified Google email configured in `firestore.rules` and `src/types/domain.ts`.
  - Users default strictly to `student`; self-elevation and shadow fields are rejected.
  - PII (`/users/{userId}`) is isolated to owner or verified administrator.
- **Provider Adapters:** `src/lib/storageAdapter.ts` isolates video and document resource URLs behind a swappable adapter until the product owner confirms hosting/storage providers.

## Key Collections
- `/programmes/{programmeId}/versions/{versionId}/weeks/{weekId}/blocks/{blockId}` — Staff/admin curriculum templates (never readable directly by students).
- `.../blocks/{blockId}/revisions/{revisionId}` — Append-only historical snapshots created on block edits (`AT-15`).
- `/cohorts/{cohortId}` — Cohort deliveries bound to a programme version (`AT-01`, `AT-11`).
- `/cohorts/{cohortId}/memberships/{userId}` & `/users/{userId}/enrollments/{cohortId}` — Atomic enrollment records.
- `/cohorts/{cohortId}/deliveredWeeks/{weekId}/blocks/{blockId}` — Cohort-isolated published snapshots readable only by active cohort members when `isReleased == true` and past `releaseAt` (`AT-05`).
- `/completionRecords/{recordId}` — Content completion and reflection records strictly separated from mastery (`AT-06`, `AT-09`).
- `/masteryRecords/{recordId}` — Read-only to students; admin/assessor-controlled.
- `/metricDefinitions/{metricId}` — Candidate metric registry with `status: not_configured` (`AT-13`).
- `/auditLogs/{logId}` — Append-only operational audit trail.

## Verification Commands
- `npm run lint` — TypeScript type check (`tsc --noEmit`).
- `npm run lint:rules` — ESLint security rule check on `firestore.rules`.
- `npm test` — Phase 1 acceptance and security invariant unit tests.
- `npm run build` — Production Vite bundle.

## Intentionally Deferred to Later Phases
- Phase 2: Interactive worksheets, assignments/submissions lifecycle, quizzes, rubrics, feedback, and assessor mastery evaluations.
- Phase 3: FIRST CLASS LIVE sessions, attendance records, Study Pods, commitments, and pod-leader privacy workspace.
- Phase 4: Approved metric formulas, projections, intervention rules, weekly reports, and server-side Gemini AI Coach.
- Phase 5: Opportunity Hub, notifications, billing/subscriptions, unified Academic Coach dashboards, graduation, and alumni.
