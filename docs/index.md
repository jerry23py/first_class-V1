# FIRST CLASS — Documentation Index

Master index for the **FIRST CLASS Academic Intelligence Operating System (AIOS)** repository documentation, audit baselines, architecture references, and phase records.

## Current Status Summary
- **Active Stack (Gate 0 Confirmed):** React 19 + TypeScript + Vite + Express 4 (`server.ts`, port `3000`) + Firebase Firestore Enterprise (`ai-studio-575db642-8abe-4fa1-86eb-ca646743f279`) + Google Sign-In & Firebase Email/Password Auth (with verification & password reset) + Server-Side Gemini Interactions API (`gemini-helium`).
- **Completed Phases:** Phases 1–5, Phase A (Unified Academic Coach Role & Hardening), Phase B (Academic Profile, Onboarding Goal & Deterministic Intelligence Engine), Phase C (Missions & Role-Scoped Staff Queues), Phase D (Server-Side Pagination, Verified PDF Certificates & Playback-Position Resume), Handover Gap Closure (Diagnostic Baseline, LIVE Chat/Q&A/Polls, Study Pod Discussions & Calendar `.ics`, Batch Intervention Evaluator, Opportunity Matching, HMAC Tally Webhook, Opt-in Non-PII Alumni Hub, and Platform Ops Telemetry/Backup Export), and **Super Admin Role & Platform Control Centre (Stages 1–3)** (RBAC hierarchy, permission groups, passwordless admin invites, re-authenticated sensitive actions, suspended-account gate, maintenance banner, and permission-filtered `AdminStudio`).
- **Deferred External Providers:** External video/file storage migration, email provider replacement, custom SMS/WhatsApp OTP notifications, payments, and pricing/subscription gating remain intentionally unconfigured pending explicit product-owner approval.
- **Firestore Indexes:** 28 composite indexes defined in `firestore.indexes.json` (deploy separately after creating `firebase.json` targeting database `ai-studio-575db642-8abe-4fa1-86eb-ca646743f279` via `firebase deploy --only firestore:indexes --project gen-lang-client-0138684628`).
- **Optional Server Env:** Set `SUPER_ADMIN_EMAILS` (comma-separated) for additional Super Admins accessing `/api/ops/telemetry` and `/api/super-admin/integration-status` (the bootstrapped Super Admin email is built in).

## Master Audit & Roadmap Documents
1. [Current Implementation Audit](./FIRST_CLASS_CURRENT_IMPLEMENTATION_AUDIT.md) — Verified modules, domain engines, services, UI components, and test status.
2. [Architecture Map](./FIRST_CLASS_ARCHITECTURE_MAP.md) — Active technology stack, dependency flow, data boundaries, and known operational notes.
3. [Database & Migration Status](./FIRST_CLASS_DATABASE_AND_MIGRATION_STATUS.md) — Firestore blueprint, deployed security rules, index configuration (`firestore.indexes.json`), and PostgreSQL/Alembic disposition.
4. [Feature Completion Matrix](./FIRST_CLASS_FEATURE_COMPLETION_MATRIX.md) — Status of all 20 FIRST CLASS modules against the handover specification.
5. [Remaining Development Roadmap](./FIRST_CLASS_REMAINING_DEVELOPMENT_ROADMAP.md) — Completed phases (Gate 0, Phases A–D, Gap Closure) and remaining deferred/launch items.

## Phase Architecture Notes
- [Phase 1 Architecture](./phase1-architecture.md) — Programme & Content Foundation, versioning, cohort delivery, and unconfigured metric registry.
- [Phase 2 Architecture](./phase2-architecture.md) — Activities, interactive worksheets, assignments, quizzes, reusable rubrics, and mastery evaluation.
- [Phase 3 Architecture](./phase3-architecture.md) — FIRST CLASS LIVE sessions, attendance, Study Pods, commitments, and privacy boundaries.
- [Phase 4 Architecture](./phase4-architecture.md) — Academic intelligence foundation, interventions, weekly reports, and server-side AI Coach.
- [Phase 5 Architecture](./phase5-architecture.md) — Opportunity Hub, notifications, unconfigured billing shells, graduation criteria, and alumni records.

## Key Repository Entry Points
- **HTML & Landing Entry:** `index.html`, `src/components/LandingAuth.tsx`, `src/App.tsx`
- **Schema, Rules & Indexes:** `firebase-blueprint.json`, `firestore.rules`, `firestore.indexes.json`
- **Server Entry:** `server.ts`, `server/firebaseTokenVerifier.ts`, `server/aiCoachService.ts`, `server/opsStore.ts`, `server/tallyWebhookService.ts`
- **Phase D Additions:** `src/domain/phaseDEngine.ts`, `src/services/{paginationService,certificateService,playbackService}.ts`, `src/hooks/useCursorPagination.ts`, `src/components/common/PaginationControls.tsx`
- **Gap Closure Additions:** `src/domain/modulesEngine.ts`, `src/services/modulesService.ts`, `src/components/student/{DiagnosticCheckInTab,LiveSessionInteractionDrawer,PodCommunityHub}.tsx`, `src/components/common/AlumniHubView.tsx`, `src/components/admin/AdminOpsPanel.tsx`
- **Super Admin Additions:** `src/domain/superAdminEngine.ts`, `src/services/superAdminService.ts`, `src/components/common/SensitiveActionModal.tsx`, `src/components/superadmin/{SuperAdminConsole,SuperAdminOverviewTab,SuperAdminUsersTab,SuperAdminAdminsTab,SuperAdminOversightTab,SuperAdminSystemTab}.tsx`, `tests/superAdmin.test.ts`
