# Phase 5 Architecture — Ecosystem Expansion

## Scope Implemented
- **Opportunity Hub (`/opportunities/{opportunityId}` — Spec §8.1):** Administrators create, verify, publish, and archive scholarships, internships, research, fellowships, competitions, and FIRST CLASS opportunities. Every listing records `source`, `verificationDate`, `eligibilitySummary`, safe `http(s)` `applicationUrl`, and optional `matchingRationale`. Students only view `published` opportunities with an explicit disclosure that listings never imply guaranteed eligibility.
- **Notifications & Preferences (`/notifications/{notificationId}`, `/users/{userId}/notificationPreferences/default` — Spec §8.3):** Actionable, deduplicated (`buildNotificationDedupKey`) in-app alerts with deep-link targets (`learning`, `live_pod`, `intelligence`, `ecosystem`), read/unread toggles, and user-managed quiet hours, timezone, and muted categories. Delivery status is honestly recorded as `in_app_delivered` until external email/SMS/WhatsApp providers are approved.
- **Configurable Billing & Entitlement Shells (`/subscriptionPlans/{planId}`, `/subscriptions/{subscriptionId}` — Spec §8.4):** No plan names, prices, entitlements, or payment providers are hardcoded. Plans carry `providerStatus: 'pending_product_owner_confirmation'` and blank prices render `"Price not yet configured"`. Administrators can record institutional grants or pending entitlements without exposing fake checkout flows or payment credentials.
- **Criteria-Based Graduation & Alumni (`/graduationCriteria/{criteriaId}`, `/graduationRecords/{recordId}` — Spec §8.2):** Programmes configure minimum counts across content completion, submitted assignments, assessor-verified mastery, and live attendance. `evaluateGraduationReadiness()` computes exact gaps and caps automated output at `'eligible_for_review'` — graduation and alumni access require authorized human review.
- **Role-Scoped Staff Workspace (`/src/components/staff/StaffWorkspace.tsx` — Spec §7.3 & §9):** Non-admin staff roles (`academic_coach`, `academic_facilitator`, `tutor`, `assessor`, `content_editor`, `study_pod_leader`) receive a scoped workspace displaying their permitted responsibilities, enforced privacy boundaries, and assigned cohorts/pods without leaking unassigned students or global admin data.
- **Grounded Cohort & Study Pod Analytics:** Admin analytics strictly display real persisted operational counts (`memberCount`, `studentCount`, `releasedWeeksCount`, `liveSessionsCount`, `studyPodsCount`, `submissionsCount`, `openInterventionsCount`, `graduatedCount`), leaving unapproved composite scores and *First Class Probability* honestly labelled `"Not yet available"`.

## Product-Owner Decisions Remaining (Spec §15)
- Commercial plan names, pricing, refund/renewal policies, and payment provider choice.
- External notification channel providers (email, SMS, WhatsApp) and consent workflow.
- Institutional grading scales/CGPA inputs and validated formulas for composite scores and projections.
- Opportunity sourcing ownership and periodic re-verification cadence.
- Programme-specific graduation rules, certificate templates, and alumni access duration.
- Data retention, deletion, and jurisdictional privacy policies.

## Review Note
- Please review `firestore.rules` thoroughly before broad institutional deployment.
