# Phase 3 Architecture — FIRST CLASS LIVE & Study Pods

## Scope Delivered
Phase 3 implements **FIRST CLASS LIVE** session scheduling, session attendance tracking, post-session follow-up notes, **Study Pods**, weekly peer commitments, and pod-leader privacy boundaries (`AT-09`, `AT-10`, `AT-12`) on top of the Phase 1–2 Firebase Firestore architecture.

## Firestore Collections Added
| Path | Schema Entity | Access Boundary |
| --- | --- | --- |
| `/users/{userId}/podMemberships/{podId}` | `UserPodIndex` | Owner read; Admin write (atomic with pod membership). Prevents cross-pod scanning. |
| `/cohorts/{cohortId}/liveSessions/{sessionId}` | `LiveSession` | Admin full write; active cohort members read **published** sessions only. |
| `/cohorts/{cohortId}/liveSessions/{sessionId}/attendance/{userId}` | `AttendanceRecord` | Admin write/list; student reads **own** attendance record only. |
| `/cohorts/{cohortId}/liveSessions/{sessionId}/followUps/{followUpId}` | `SessionFollowUp` | Admin append-only create; active cohort members read. |
| `/cohorts/{cohortId}/studyPods/{podId}` | `StudyPod` | Admin write/list; active pod members get **own** pod only. |
| `/cohorts/{cohortId}/studyPods/{podId}/memberships/{userId}` | `PodMembership` | Admin write; owner gets own record; pod leader reads roster of **assigned** pod only. |
| `/cohorts/{cohortId}/studyPods/{podId}/commitments/{commitmentId}` | `PodCommitment` | Active pod members create/read within own pod and update only their own `goalText`, `obstacleNote`, `status`. Pod leader updates **only** `followUpNote` and `updatedAt`. Creation rejects forged `followUpNote`. |

## Key Safeguards & Spec Rules
- **Recording Policy Defaults (`§7.1`):** `study_pod` and `individual_coaching` default to `not_recorded`. Enabling recording for private session types requires explicit `recordingConsentRequired: true`.
- **External Meeting Link Adapter (`§11.1`):** Video/meeting provider URLs are stored behind validated `https://` / `http://` links (`isSafeMeetingLink`); no video vendor is hardcoded.
- **Attendance ≠ Mastery (`AT-09`):** `resolveMasteryFromAttendance` and `resolveMasteryFromCommitment` always return `MasteryStatus.NOT_ASSESSED`. Attendance and commitments never modify `masteryRecords`.
- **Pod Leader Privacy (`AT-12`):** `isPodLeader` is strictly scoped inside `/cohorts/{cohortId}/studyPods/{podId}` and never appears in rules for `/users`, `/submissions`, `/quizAttempts`, `/rubricEvaluations`, or `/masteryRecords`.
- **Client-side Sorting:** Published live session queries filter on `isPublished == true` and sort by `scheduledAt` client-side to avoid requiring composite Firestore indexes.

## Key Modules
- `src/domain/livePodsEngine.ts` — Zod validation, recording policy defaults/checks, safe URL helper, attendance summary, mastery separation, and pod leader privacy guard.
- `src/services/livePodsService.ts` — Typed Firestore CRUD using `writeBatch` for atomic pod membership + index sync, `limit()` bounds, `serverTimestamp()`, `handleFirestoreError`, and `recordAuditLog`.
- `src/components/admin/AdminLivePodsPanel.tsx` — Admin Studio tab (`Live & Study Pods`) for scheduling sessions, marking attendance/follow-ups, and managing Study Pods/reassignments.
- `src/components/student/StudentLivePodsPanel.tsx` — Student workspace view (`Live & Study Pod`) for published sessions, own attendance, assigned pod commitments, and pod leader follow-up notes.
- `tests/phase3.test.ts` — Automated checks for `AT-09`, `AT-10`, `AT-12`, and rules scoping.

## Known Limitations & Next Step
- Meeting provider integration uses validated external links pending product-owner confirmation of a video vendor and recording consent workflow (`§15`).
- Dedicated facilitator/coach scoped staff dashboards are scheduled alongside Phase 4/5 once multi-role onboarding is expanded; current admin writes operate under verified `isAdmin()` rules.
- Automated checks cover pure domain rules and static `firestore.rules` assertions; live emulator tests can be added if needed.
- Next phase (pending explicit approval): **Phase 4 — Academic Intelligence foundation, interventions, weekly reports, and server-side Gemini AI Coach**.
