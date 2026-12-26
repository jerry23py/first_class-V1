# FIRST CLASS — Database & Migration Status

## Database Backend
- **Active Database:** Firebase Firestore Enterprise (`projectId: gen-lang-client-0138684628`, `firestoreDatabaseId: ai-studio-575db642-8abe-4fa1-86eb-ca646743f279`).
- **Schema Blueprint:** `firebase-blueprint.json` (kept synchronized with `firestore.rules` and `src/types/domain.ts`, including Phase B academic records, Phase C missions, and Phase D `CertificateRecord` + `PlaybackProgress`).
- **Security Rules:** `firestore.rules` (default-deny, PII isolation, cohort-scoped RBAC via `hasCohortRole`, mastery separation, immutable audit/revision/evaluation/certificate logs, owner-isolated playback progress, unified cohort role `student | facilitator | coach | assessor`). Deployed via `deploy_firebase`.
- **Composite Indexes Reference:** `firestore.indexes.json` (17 composite index definitions covering Phase 1–5 and Phase A–D collections: `deliveredWeeks`, `blocks`, `liveSessions`, `completionRecords`, `submissions`, `worksheetResponses`, `quizAttempts`, `studyPlans`, `interventions`, `weeklyReports`, `aiCoachLogs`, `opportunities`, `notifications`, `graduationRecords`, `certificates`, and `playbackProgress`). Note: `deploy_firebase` deploys `firestore.rules`, not `firestore.indexes.json`; active app queries also avoid unnecessary multi-field ordering conflicts when filtering.

## PostgreSQL / Alembic Status
- **Not Applicable in This Workspace:** No PostgreSQL connection, SQLAlchemy models, Alembic revisions (`6e3c4a8d1f7b`, `b95f4c2d7a10`), or guarded reset scripts exist in this repository.

## Completed Schema & Rules Work (Phases A–D)
- **Phase A:** Unified `'coach'` = Academic Coach (removed `'mentor'`); hardened `isBoundedStringList` in `firestore.rules`.
- **Phase B:** Added owner-isolated `/users/{userId}/academicProfile/current`, append-only `/goalHistory`, `/semesters` (no delete), `/courses` (`verifiedMasteryPct` admin-only), `/courseAssessments` (`self_reported` for students), and `/studySessions` (active-only update).
- **Phase C:** Added `/users/{userId}/missions/{missionId}` and `hasCohortRole(cohortId, allowedRoles)` cohort-scoped RBAC for staff queues.
- **Phase D:** Added immutable `/certificates/{certificateId}` (exact-ID verification lookup for signed-in users, admin-only non-duplicate creation via `!exists(...)`, no email stored) and owner-isolated `/users/{userId}/playbackProgress/{progressId}`. Added cursor-based server-side pagination (`getCountFromServer` + `limit` + `startAfter`).
