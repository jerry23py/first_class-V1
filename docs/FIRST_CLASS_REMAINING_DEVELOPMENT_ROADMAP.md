# FIRST CLASS — Remaining Development Roadmap

## Completed Phases
- **Gate 0 — Completed:** Confirmed continuing in this React 19 + Express + Firebase Firestore workspace.
- **Phase A — Completed:** Unified **Academic Coach** role (removed duplicate `'mentor'`), hardened `isBoundedStringList`, cleaned stale copy, added `tests/phaseA.test.ts`.
- **Phase B — Completed:** Student academic profile, single baseline-aware onboarding goal with append-only history, semesters, courses, assessments, timed study sessions, deterministic Part E §§6–14 intelligence engine (`src/domain/academicEngine.ts`), and `tests/phaseB.test.ts`.
- **Phase C — Completed:** Academic Missions (`focus_engine` & custom), `hasCohortRole` cohort-scoped RBAC in `firestore.rules`, unified role-scoped queues in `StaffWorkspace.tsx` (Academic Coach, Assessor, Facilitator), and `tests/phaseC.test.ts`.
- **Phase D — Completed:** Server-side cursor pagination (`paginationService.ts`, `useCursorPagination.ts`, `PaginationControls.tsx`), criteria-gated immutable certificates with PDF export (`pdf-lib`) & exact-ID non-PII verification (`certificateService.ts`), enrolment-scoped video playback-position resume (`playbackService.ts`, `BlockRenderer.tsx`), and `tests/phaseD.test.ts` (52/52 total tests passing).
- **Index & Documentation Sync — Completed:** Updated `LandingAuth.tsx` (with ES-imported hero image, Core Operating Loop, 5 systems, showcases, honest pricing/provider notice, and FAQ), `index.html`, `firestore.indexes.json`, and `docs/index.md`.

## Recommended Verification Before Broad Launch
- Verify `GEMINI_API_KEY` in environment secrets and test a live AI Coach briefing.
- Run a live end-to-end walkthrough using `starpress2001@gmail.com` (Admin) and a test student account covering onboarding, cohort enrollment, week release, assignment grading, staff queues, video resume, and PDF certificate issuance/verification.
- Review and harden `firestore.rules` (and deploy `firestore.indexes.json` in Firebase if you later add multi-field filtered+ordered queries).

## Deferred Pending Explicit Product-Owner Approval
- Video & file upload storage provider migration (currently retains external URLs, YouTube/Vimeo embeds, and direct video links).
- Email provider replacement, SMS, and WhatsApp notification integrations.
- Payment provider integration, pricing, subscriptions, and payment-based feature gating.
