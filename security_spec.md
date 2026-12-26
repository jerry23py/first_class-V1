# FIRST CLASS Phase 1 — Security Specification (Payload-First TDD)

## 1. Core Data Invariants
1. **Default Deny:** Unmatched paths deny all reads and writes.
2. **PII Isolation:** `/users/{userId}` contains `email` and is readable strictly by the owner (`request.auth.uid == userId`) or verified admin. No blanket signed-in reads or list queries.
3. **No Self-Assigned Privileges:** Creating or updating `/users/{userId}` cannot assign any role other than `student`, nor can a non-admin write `/admins/{userId}` or `/roleAssignments/{id}`.
4. **Cohort Isolation (AT-05, AT-11):** Draft curriculum templates under `/programmes/...` are staff/admin-only. Students can read ONLY `/cohorts/{cohortId}/deliveredWeeks/{weekId}` and its `/blocks` when they hold an `active` membership in `{cohortId}` AND `isReleased == true`.
5. **Mastery Separation (AT-09):** Students can create/update ONLY their own `/completionRecords/{recordId}` (`content_viewed`, `content_completed`, `reflection_submitted`). Students have zero write access to `/masteryRecords/{recordId}`.
6. **Immutable History (AT-15):** `/auditLogs/{logId}` and `.../revisions/{revisionId}` are append-only (`allow update, delete: if false`).
7. **Strict Validation & Temporal Integrity:** All writes validate required keys (`hasAll`), allowed keys (`hasOnly`), field types, string/list bounds, safe IDs (`^[a-zA-Z0-9_\-]+$`), and server timestamps (`request.time`).
8. **Email Verification Gate:** All standard writes and admin email checks require `request.auth.token.email_verified == true`.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Self-Privilege Escalation (`users/{uid}` create):** `{ "primaryRole": "super_admin", ... }` -> `PERMISSION_DENIED`.
2. **Shadow Field Injection (`users/{uid}` create):** `{ "primaryRole": "student", "isAdmin": true, ... }` -> `PERMISSION_DENIED`.
3. **Email Spoofing (unverified admin email):** Token with `email: "starpress2001@gmail.com"`, `email_verified: false` reading `/programmes` -> `PERMISSION_DENIED`.
4. **PII Enumeration (`users` list):** Student queries `collection('users')` -> `PERMISSION_DENIED`.
5. **Draft Leakage (direct template read):** Student reads `/programmes/prog_1/versions/v1/weeks/week_1` -> `PERMISSION_DENIED`.
6. **Cross-Cohort Read:** Active member of `cohort_a` reads `/cohorts/cohort_b/deliveredWeeks/week_1` -> `PERMISSION_DENIED`.
7. **Unreleased Week Direct Read:** Active member of `cohort_a` reads `/cohorts/cohort_a/deliveredWeeks/week_2` where `isReleased == false` -> `PERMISSION_DENIED`.
8. **Mastery Forgery:** Student writes `/masteryRecords/m_1` with `{ "status": "demonstrated" }` -> `PERMISSION_DENIED`.
9. **Identity Spoofing (`completionRecords` create):** Student A creates record with `userId: "student_b"` -> `PERMISSION_DENIED`.
10. **Audit Tampering:** Admin calls `update` or `delete` on `/auditLogs/log_1` -> `PERMISSION_DENIED`.
11. **Value/ID Poisoning:** Creating a document with 500-char ID or 50KB `title` -> `PERMISSION_DENIED`.
12. **Timestamp Forgery:** Creating `/completionRecords/c_1` with client-backdated `createdAt` (`!= request.time`) -> `PERMISSION_DENIED`.
