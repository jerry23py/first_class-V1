# FIRST CLASS — Architecture Map

## Active Stack (Confirmed at Gate 0)
| Layer | Technology / Location |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS (`src/`) |
| Backend Proxy | Express 4 (`server.ts`, port 3000) |
| Database | Firebase Firestore Enterprise (`ai-studio-575db642-8abe-4fa1-86eb-ca646743f279`) |
| Auth | Firebase Google Sign-In (`email_verified` enforced), JWKS RS256 verification on Express |
| AI | Server-side Gemini Interactions API (`@google/genai`, `gemini-helium`, `store: false`) |
| PDF Export | `pdf-lib` (binary Landscape A4 certificates generated deterministically) |
| Media Boundary | `src/lib/storageAdapter.ts` (external URLs, YouTube/Vimeo embeds, direct HTML5 video detection; upload backend deferred) |

## Dependency Flow
```text
Programme -> ProgrammeVersion -> CurriculumWeek -> ContentBlock (+ immutable Revisions)
ProgrammeVersion -> Cohort -> DeliveredWeek -> DeliveredBlock
Cohort -> CohortMembership (student | facilitator | coach [Academic Coach] | assessor)
Student Academic Profile -> Semesters -> Courses -> Assessments / StudySessions -> AcademicEngine -> Focus -> Missions
Student -> CompletionRecord / PlaybackProgress / WorksheetResponse / QuizAttempt / Submission
Assessor -> RubricEvaluation -> MasteryRecord (strictly separated from content completion & playback)
LiveSession / Attendance / StudyPod / PodCommitment (pod leaders restricted from confidential records)
MetricDefinition -> InterventionRule / InterventionRecord -> WeeklyReport
GraduationCriteria + Human GraduationRecord -> Verified CertificateRecord (immutable) -> PDF Export / Exact-ID Lookup
Client -> POST /api/ai-coach/briefings (Bearer Firebase ID Token) -> Gemini Interactions API -> immutable aiCoachLog
```

## Remaining Operational Notes
1. AI Coach receives client-assembled context counts because Express has no Admin SDK Firestore reader configured (Starter Tier IAM constraint).
2. In-memory per-user rate limiter (`server.ts`, 6/min) resets on restart and is single-instance only.
3. External storage upload backend, email replacement, SMS/WhatsApp notifications, and payments/pricing remain deferred pending product-owner approval.
