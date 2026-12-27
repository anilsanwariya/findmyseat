# Project Memory

Current state of the project. Update this at the end of each piece of work.

_Last updated: 2026-12-23_

## Status
- Web app live at librarybandhu.com; owners use it with real students and payments.
- Android app built with Bubblewrap and uploaded to Play Console internal testing. Both signing
  fingerprints (upload key `B1:67:85…`, Play App Signing `82:FB:F0…`) are in `src/lib/android-app.ts`.
- Checks on `main`: 29/29 unit tests pass, 0 TypeScript errors, production build succeeds.
  ESLint: 0 errors; ~510 warnings for `any` types (to tighten gradually). All TypeScript files
  formatted with Prettier on 2026-11-04.

## Recently completed
- Security fixes; owner dashboard; student profile; layout builder safety.
- Per-branch shift timings; seats sold per shift; Full day = Morning + Evening.
- Due date follows latest full payment; first fee due on joining date; never-paid students visible.
- Branch payment details + public payment page; WhatsApp reminders with payment link.
- PWA manifest, offline page, assetlinks; plan purchases hidden in the Android app.
- Seat allocation fixes (Nov 2026): Full day is the default in New allocation; seat changes update the
  booking in one write; older bookings can be edited even if their shift is no longer sold; floor plan
  counts a free Full day; "Pick on map" seat picker in New/Edit allocation (`SeatMapPicker`).
- Seat changes are separate from plans: Change seat (map only, fee untouched), Edit plan (shift, type,
  fee; offers a seat only when needed). New allocation is plan first, then seat.
- Returning students start a new stay with a chosen joining date; only current-stay payments count
  (ADR-012, `inCurrentStay` in `src/lib/payments.ts`).

- Security fixes (Dec 2026, ADR-013): student logins can only be linked by the server and changed
  by their first library; limited DOB guesses; account deletion keeps payment records; deactivated
  staff get no access; tighter ticket, rating and payment-settings rules.

- Payment fixes (Dec 2026, ADR-014): one-step `log_payment` with a stale due-date check and
  retry-safe ids; editing the latest full payment into a part payment moves the due date back;
  the form waits for earlier part payments; amounts above whole months are flagged; payment dates
  use the local day (not UTC); the profile and its WhatsApp reminder show every missed month like
  the dashboard; balance payments are no longer labelled "Discounted".

- Complete totals (Dec 2026): Expenses (spend, income, profit, export), Payments (list and
  summary), Allocations part-paid status, Log payment's student list and the homepage seat counts
  read every row a page at a time (`fetchAllRows`) instead of stopping at 500–1000. Long lists
  draw 100 rows at a time ("Show more"); loading and load errors show as such instead of "no
  payments" or ₹0. "Post all due" claims each recurring expense before posting, so a double tap
  or a second device can't post it twice. Homepage search waits for typing to pause.

- Loading and error states (Dec 2026): Students, Allocations (list and New allocation student
  search), Staff, Notices, Tickets, Reviews, Log payment's student list, both payment-history
  views and the student's own payments show "Loading…" or "Couldn't load… Try again" instead of
  "No …" while loading or after a failed load (`ListStatus` in `src/components/admin/ListStates.tsx`).
  Students page: search waits for typing to pause, is made safe for commas and brackets
  (`searchTerm`), lists every student (no 1000 cap) and shows 100 at a time.

- Date-of-birth sign-in switched off (Dec 2026, ADR-015): `supabase/proposed/10_retire_dob_passwords.sql`
  gives the 74 logins that still opened with a date of birth a random password and signs them
  out; the sign-in page says to ask the library for a PIN; Students shows "No PIN yet".

- Student documents by branch (Dec 2026, ADR-016): migration 0013 limits staff to photos and ID
  cards of students in their branches (home or seated branch) and needs "Manage students" to
  upload, replace or delete; owners unchanged. The profile shows "Not available" when a file
  can't be opened.

## In progress / next
- Apply `drizzle/migrations/0013_student_documents_by_branch.sql` in the SQL editor.
- `supabase/proposed/10_retire_dob_passwords.sql` was run on live on 2026-12-24 (step 3 returned 0):
  no login opens with a date of birth any more. Do not run it again expecting changes.
- Migration `0012_atomic_log_payment.sql` was applied in Lovable on 2026-12-23 (owner confirmed
  all checks true). Still to try in a test library: log a full and a part payment.
- Migration `0011_lock_student_logins_and_staff_scope.sql` was applied in Lovable on 2026-12-23
  (owner confirmed all checks true). Still to try in a test library: reset a PIN, deactivate a
  staff member, delete a test student account.
- Apply `supabase/proposed/09_seat_requests_via_server_only.sql` in Lovable (stops direct
  seat-request inserts that skip the anti-spam limit).
- Apply `supabase/proposed/08_private_student_notes.sql` in Lovable (moves internal notes out of
  the student-readable record; removes student self-update).
- Play Console: store listing, data safety, content rating, app access (demo login), testers.
- Open items in `roadmap.md` that need checking with real owner data.
- Owner-flow E2E test needs a dedicated test owner account + GitHub secrets (`e2e/README.md`).
- Uptime: `/api/public/health` + GitHub uptime check every 15 min (opens an `uptime` issue).
  Owner to add an external monitor and confirm Lovable Cloud backups (`docs/OPERATIONS.md`).
- Planned engineering work: replace `any` types file by file.

## Known issues
- Lovable commits are titled "Changes", so history is hard to read.
- Lovable doesn't run Prettier, so its edits may add formatting warnings; run `npm run format`.

## Where tasks live
`roadmap.md` is the task list (checked = done).
