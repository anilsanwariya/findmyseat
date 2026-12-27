# Decisions

Permanent decisions. Don't reverse one without the owner's agreement; add a new entry instead.

## ADR-001 — Lovable + GitHub, changes through pull requests
**Decision:** Lovable edits `main` directly; Claude Code works on a branch and opens a pull request that the owner merges.
**Reason:** Lovable is the main editor and publisher. PRs keep each change reviewable and reversible.
**Rule:** Never force-push or rewrite pushed history (it breaks Lovable's history).

## ADR-002 — Database changes as reviewed SQL
**Decision:** Schema/data changes from Claude Code go in `drizzle/migrations/NNNN_*.sql` and are applied by the owner in Lovable.
**Reason:** There is one live database with real students and payments; nothing should change it without review.

## ADR-003 — Due date follows the latest full payment
**Decision:** The due date is the "covers until" date of the most recently *entered* full payment (`logged_at`), not the latest payment date and not "start date + months". Part payments never move it.
**Reason:** Owners set the due date deliberately when logging a payment (e.g. Naresh's case, Sept 2026).
**Code:** `src/lib/payments.ts`.

## ADR-004 — First fee due on the joining date
**Decision:** A new allocation with no payments is due on its start date. Never-paid students show as "Awaiting first payment".
**Code:** `effectiveDue()` in `src/lib/dashboard-metrics.ts`, `allocationStanding()` in `src/lib/student-profile.ts`.

## ADR-005 — Shift hours per branch; seats sold per shift
**Decision:** Each branch sets Morning/Evening/Night hours. Availability is decided by time overlap, so one seat can hold different students in non-overlapping shifts. "Full day" = Morning + Evening; "24 Hrs" = whole day.
**Code:** `branch-timings.ts`, `seat-status.ts`, `dashboard-metrics.ts`; enforced in the database by `shift_ranges_for` / `shift_minutes` and the allocation overlap trigger (`drizzle/migrations/0008`, `0010`).

## ADR-006 — Uniform seats
**Decision:** No corner/premium seats. The flag is deprecated (`drizzle/migrations/0002`).

## ADR-007 — Branch payment details separate from the marketplace listing
**Decision:** UPI/QR/bank details live in `library_payment_settings`, readable publicly only through a narrow RPC for the payment page; editing them never triggers listing re-approval.

## ADR-008 — Students log in with mobile + PIN
**Decision:** Students get a Supabase login with a synthetic email `<mobile>@students.librarybandhu.local`.
When an owner adds a student (or resets their PIN) the server creates a random 6-digit **starting PIN**,
shown to the owner once with a "Send on WhatsApp" button. The student signs in with it and must
choose their own PIN (`requires_pin_change`). Weak PINs (DOB, 000000, 123456, …) are refused
(`src/lib/pin-rules.ts`). Date-of-birth sign-in for students added before November 2026 is switched off (ADR-015).
**Reason:** Many students have no email; a date of birth is too easy for others to know (changed 2026-11-05).

## ADR-009 — Owner subscriptions are one-time Razorpay payments
**Decision:** Monthly/annual plans are bought as one-time payments with a 3-day grace period, then the workspace becomes read-only and the branch is delisted.

## ADR-010 — Android app is a Trusted Web Activity
**Decision:** The Play Store app (`com.librarybandhu.app`) wraps the live site. Start URL `/?source=android-app`. Signing fingerprints live in `src/lib/android-app.ts` and are served at `/.well-known/assetlinks.json`.
**Rule:** Owner plan purchases are hidden inside the app to comply with Google Play billing policy. The upload keystore is kept by the owner, not in the repo.

## ADR-011 — Internal notes live outside the student's record
**Decision:** Owner/staff notes about a student are stored in `student_notes` (owner and staff
with "Manage students" only), not in `students.notes`. A trigger moves anything written to
`students.notes` into `student_notes`. Students can't update their own `students` row; PIN and
email changes go through server functions.
**Reason:** Students can read their own `students` row, so notes stored there reached them.
**SQL:** `supabase/proposed/08_private_student_notes.sql`.

## ADR-012 — Returning students start a new stay
**Decision:** A student given a seat when they have no active booking starts a new stay from a chosen joining date (start date). Only payments from the current stay count for the due date and "has paid": those logged against the stay's bookings (or an earlier seat with the same joining date) or entered on/after the joining date. Seat changes update the existing booking in one write, so they keep the stay and can't leave a student unseated.
**Reason:** Owner decision (Nov 2026): returning students are treated as new; payment history is kept only for reference.
**Code:** `currentStay()` / `inCurrentStay()` in `src/lib/payments.ts`; used by the allocation form, student profile and dashboard.

## ADR-013 — Shared student logins are changed only by their first library
**Decision:** Only server code may link a `students` row to a login. An owner or staff member
can reset the PIN, change the login mobile or set the "Forgot PIN" email only when the login is
a student-only account that their organisation added first, or that no other organisation has
active; otherwise the student uses Forgot PIN. Wrong dates of birth when linking an existing
student are limited. Deleting an account anonymises the student rows (name "Deleted student",
no contact details, documents or login) so libraries keep their payment records.
**Reason:** Security review (Dec 2026): any owner could point a student row at another account,
including a super admin, and reset its password; any library that knew a mobile and DOB could
take over a shared student login; deleting an account cascaded to every payment.
**SQL:** `drizzle/migrations/0011_lock_student_logins_and_staff_scope.sql`.
**Code:** `src/lib/student-login-guard.ts`; used in `src/lib/students.functions.ts`.

## ADR-014 — Payments are logged in one database step
**Decision:** Log payment calls the database function `log_payment`, which locks the booking,
refuses if its due date changed since the form was opened, then saves the payment and moves the
due date together. The app picks the payment id, so a retry after a lost connection can't log it
twice. It checks the "Collect payments" permission itself, so staff with that permission can log
payments without "Manage allocations". Until the function is applied the app falls back to two
steps, with the due-date update conditional on the due date the form saw.
Editing the latest full payment into a part payment moves the due date back to the latest
remaining full payment of the current stay, or the joining date (`dueFromPayments`).
**Reason:** Review (Dec 2026): two people logging at once could collect two fees and credit one
month; a dropped connection could leave a payment without its due date; staff without "Manage
allocations" had their due-date update silently refused.
**SQL:** `drizzle/migrations/0012_atomic_log_payment.sql`.
**Code:** `src/lib/log-payment.ts`, `src/lib/payment-cycle.ts`, `dueFromPayments` in `src/lib/payments.ts`.

## ADR-015 — Date-of-birth sign-in switched off
**Decision:** Logins whose password is still the student's date of birth (students added before
5 November 2026 who never set a PIN) get a random password, are signed out and are marked
`requires_pin_change`. The library sends a starting PIN with Reset PIN; the Students page marks
these students "No PIN yet". The script checks the stored bcrypt hash in the database, so no
sign-in is attempted, and skips owner, staff and super-admin logins.
**Reason:** A date of birth is widely known and has only about 9,000 likely values, and whoever
signs in first chooses the PIN and locks the student out. Only 74 logins (23 active students)
were affected in Dec 2026, so switching off at once was simpler than a deadline.
**SQL:** `supabase/proposed/10_retire_dob_passwords.sql` (run once by the owner).

## ADR-016 — Student photos and ID cards follow branch and permission rules
**Decision:** Files stay at `<org_id>/<kind>-<uuid>.<ext>` in `student-documents`. Owners keep
full access. Staff can open a file only if it is the photo or ID card of a student whose branch,
or an active booking's branch, they may work in, or if they uploaded it. Uploading, replacing and
deleting need "Manage students"; replace and delete also need the student in their branches.
Files no student links to (old replaced photos) are owner-only. The policy looks the file up on
`students.photo_url`/`id_card_url`, so no files move.
**Reason:** Before this, any active staff member could list, open, replace or delete every
branch's ID cards whatever their branches or permissions.
**SQL:** `drizzle/migrations/0013_student_documents_by_branch.sql`.
