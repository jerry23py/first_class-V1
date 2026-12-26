# Phase 4 Architecture — Academic Intelligence, Interventions, Reports & AI Coach

## Scope Implemented
- **Metric Governance Registry (`AT-13`):** Extended `metricDefinitions` with versioned governance fields (`inputFields`, `dataWindow`, `interpretationBands`, `limitations`, `version`, and explicit status transitions `not_configured | draft_review | approved`). Unapproved metrics always render honest availability labels (`Not yet available`, `Not enough data yet`, `Insufficient information`) with zero fabricated scores.
- **Weekly Study Plans (`AT-09`):** Students manage cohort- and week-scoped tasks in `/studyPlans/{planId}`. `resolveMasteryFromStudyTask()` strictly returns `not_assessed`, keeping self-reported planning separate from assessor-verified mastery.
- **Intervention Rules & Records (`§6.5`):** Admins configure rules in `/interventionRules/{ruleId}` and log interventions in `/interventions/{interventionId}`. `evaluateInterventionSignal()` distinguishes `insufficient_information`, `risk_detected`, and `no_signal`, refusing to infer risk from missing data alone. High-impact signals (`low_mastery`, `academic_decline`, `missed_assignments`) set `requiresHumanReview: true`.
- **Immutable Weekly Progress Reports:** `/weeklyReports/{reportId}` stores point-in-time snapshots computed from persisted evidence counts (`contentCompletedCount`, `assignmentsSubmittedCount`, `quizAttemptsCount`, `masteryDemonstratedCount`, `attendanceRecordedCount`, `studyTasksCompletedCount`, `openInterventionsCount`) plus explicit `unavailableMetrics` and `dataCoverageNote`. Updates and deletes are blocked in `firestore.rules`.
- **Server-Side Gemini AI Academic Coach (`AT-14`):**
  - **Express API (`server.ts`):** `POST /api/ai-coach/briefings` runs on port `3000` with `vite.middlewares` in dev and static `dist/` serving in production.
  - **Auth & Rate Limiting (`server/firebaseTokenVerifier.ts`):** Verifies RS256 Firebase ID tokens against Google's public JWKS (`iss`, `aud`, `exp`, `iat`, `sub`, `email_verified === true`), enforces per-user rate limiting (6 requests/minute), and enforces a `64kb` JSON payload cap.
  - **Gemini Integration (`server/aiCoachService.ts`):** Uses `@google/genai` `ai.interactions.create` (`model: 'gemini-helium'`, `store: false`, `User-Agent: 'aistudio-build'`), server-only `process.env.GEMINI_API_KEY`, strict JSON schema separation of `observations` vs `recommendations`, citation filtering against `citedRecordIds`, explicit `uncertaintyNote`, and `requiresHumanReview` flagging. Never masks missing `GEMINI_API_KEY` or upstream failures with fake briefings.
  - **Immutable Audit Logs:** Every successful briefing is persisted to `/aiCoachLogs/{logId}` (`allow update, delete: if false`) with `model`, `promptVersion`, `citedRecordIds`, and `requiresHumanReview`.

## Collections Added / Extended
- `metricDefinitions/{code}` (extended with governance metadata and `version`)
- `studyPlans/{planId}`
- `interventionRules/{ruleId}`
- `interventions/{interventionId}`
- `weeklyReports/{reportId}` (append-only)
- `aiCoachLogs/{logId}` (append-only)

## Security & Operational Notes
- **Environment variables:** `GEMINI_API_KEY` must be configured in **Settings > Secrets** on the server for live AI Academic Coach briefings. Missing keys return HTTP `503` honestly.
- **Data minimization:** The student's Firebase `uid` is verified on the server and omitted from the Gemini prompt payload. Only bounded summary counts, mastery statuses, `unavailableMetrics`, and `citedRecordIds` are transmitted.
- **Known limitation:** The browser currently gathers the authorized student's summary context from Firestore and submits it to `POST /api/ai-coach/briefings`, where it is strictly schema-validated and citation-filtered. Adding privileged server-side Firestore reads (service account IAM) will allow fully server-assembled context in a future hardening pass.
- **Review required:** Please review `firestore.rules` before broad institutional rollout.

## Next Step
- **Phase 5 (requires approval):** Opportunity Hub, billing/subscriptions, notifications, role-scoped staff dashboards, graduation criteria, and alumni access.
