# FIRST CLASS — Current Implementation Audit

**Workspace Decision (Gate 0):** Confirmed React 19 + TypeScript + Vite + Express (`server.ts`) + Firebase Firestore + Google Sign-In + Gemini Interactions API (`@google/genai`, `gemini-helium`). The external FastAPI/SQLAlchemy/PostgreSQL/Alembic repository described in the handover PDF is not present in this workspace.

## Implemented Modules & Files
- **Entry & Server:** `index.html`, `vite.config.ts`, `server.ts` (`GET /api/health`, `POST /api/ai-coach/briefings`), `server/firebaseTokenVerifier.ts`, `server/aiCoachService.ts`.
- **Schema, Rules & Indexes:** `firebase-applet-config.json`, `firebase-blueprint.json`, `firestore.rules` (deployed), `firestore.indexes.json` (17 composite index definitions), `security_spec.md`.
- **Domain Engines (Pure TS):**
  - `src/domain/engine.ts` — Programmes, versions, weeks, blocks, publish gate, cohort release visibility, revision snapshots, URL validation.
  - `src/domain/assessmentEngine.ts` — Rubrics, objective quiz scoring, worksheet validation, submission transitions, mastery separation.
  - `src/domain/livePodsEngine.ts` — FIRST CLASS LIVE recording/consent policies, Study Pod privacy boundaries.
  - `src/domain/intelligenceEngine.ts` — Honest metric display gating, intervention signal evaluation (`insufficient_information` vs `risk_detected` vs `no_signal`), weekly report snapshots, AI Coach schemas.
  - `src/domain/ecosystemEngine.ts` — Opportunity Hub validation, notification dedup keys, billing shells, graduation readiness check, role scopes.
  - `src/domain/academicEngine.ts` — Phase B deterministic Part E §§6–14 engine (course scores, ±5pp trends, credit-weighted semester performance, study consistency & streaks, 40/25/20/10/5 readiness, Academic Risk separate from legacy report risk, 60/30/10 Priority, baseline-aware goal progress, 11 transformation dimensions, Today's Academic Focus, and mission schemas).
  - `src/domain/phaseDEngine.ts` — Phase D pagination metadata, certificate eligibility gate, deterministic IDs, non-PII verification projection, binary PDF export (`pdf-lib`), and video playback resume helpers.
- **Services & Hooks:** `src/services/{firestoreService,assessmentService,livePodsService,intelligenceService,ecosystemService,academicService,staffService,paginationService,certificateService,playbackService}.ts`, `src/hooks/useCursorPagination.ts`, `src/lib/{firebase,storageAdapter}.ts`.
- **UI:** `src/components/LandingAuth.tsx` (updated per documentation), `src/components/common/{BlockRenderer,ErrorBoundary,PaginationControls}.tsx`, `src/components/admin/{AdminStudio,AdminAssessmentPanel,AdminLivePodsPanel,AdminIntelligencePanel,AdminEcosystemPanel}.tsx`, `src/components/student/{StudentWorkspace,StudentAcademicPanel,StudentActivitiesPanel,StudentLivePodsPanel,StudentIntelligencePanel,StudentEcosystemPanel}.tsx`, `src/components/staff/StaffWorkspace.tsx`.

## Verification Status
- Unit & static regression tests: `tests/phase1.test.ts` through `tests/phase5.test.ts` + `tests/phaseA.test.ts`–`tests/phaseD.test.ts` (**52/52 passing**).
- Rules linted with `@firebase/eslint-plugin-security-rules` and deployed via `deploy_firebase`.
- TypeScript check (`tsc --noEmit`) and production Vite build pass cleanly.
- Live authenticated multi-user Firestore E2E walkthrough and `GEMINI_API_KEY` secret verification remain recommended before broad launch.
