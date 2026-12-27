# Roadmap

## Loading and error states (Dec 2026)
- [x] Students, Allocations, Staff, Notices, Tickets, Reviews, Log payment, payment history and the student's payments: loading and failed loads are shown, never "No …".
- [x] Students page: safe, debounced search; every student listed; 100 at a time.
- [x] Allocations list and New allocation student search read every row.
- [ ] Super-admin pages (organisations, subscriptions, approvals) still show "No …" while loading.

## Complete totals (Dec 2026)
- [x] Expenses: spend, income, profit and export use every row; loading/error instead of ₹0; list shows 100 at a time.
- [x] Payments: list and summary use every payment in the range; loading/error instead of "No payments"; 100 at a time.
- [x] Allocations part-paid status and Log payment's student list read every row.
- [x] "Post all due" can't post a recurring expense twice (claims it first; button disabled while posting).
- [x] Homepage: seat and booking counts read every row; search waits for typing to pause and keeps results on screen.
- [ ] Check with a large real library: Expenses "All months" and Payments "Last 30d" totals.
- [ ] Later: move these totals into database sums if libraries grow to tens of thousands of payments.

## Payment correctness (Dec 2026)
- [x] Log payment in one database step (`log_payment`): booking locked, refuses a changed due date, retry-safe payment id, own "Collect payments" check.
- [x] Fallback until applied: fresh due-date read and conditional update; undo the payment if the due date didn't move.
- [x] Editing the latest full payment into a part payment moves the due date back (current stay only).
- [x] Log payment waits for earlier part payments and shows an error with retry instead of assuming ₹0.
- [x] Money above whole months is flagged; payment amounts can't be negative (form and database).
- [x] Local calendar day for "today" and the payment date on Log payment, Edit payment and the Payments page.
- [x] Student profile and its WhatsApp reminder owe every missed month, matching the dashboard.
- [x] Balance payments that complete a part-paid cycle aren't labelled "Discounted".
- [x] `log_payment` checked on local Postgres, including two phones logging at once.
- [x] Apply migration 0012 in Lovable (2026-12-23; function, permissions and amount check confirmed).
- [ ] Log a full and a part payment in a test library.

## Security review (Dec 2026)
- [x] Only the server can link a student row to a login; Reset PIN and login changes refuse owner/staff/super admin accounts.
- [x] Shared student logins: only the first library (or the only active one) can reset the PIN, change the login mobile or set the Forgot PIN email.
- [x] Limit wrong dates of birth when linking an existing student (5 per mobile, 20 per person a day).
- [x] Account deletion anonymises student rows and keeps payments; deleting a login no longer cascades to payments.
- [x] Deactivated staff get no access; staff payment-settings reads stay in their own organisation.
- [x] Students can only open tickets for their own library and can't change status or replies; ratings stay 1–5 and need a booking at that branch.
- [x] Migration checked on a local Postgres with stand-in auth tables.
- [x] Apply migration 0011 in Lovable (2026-12-23; trigger, foreign key, ticket policies and guess table confirmed).
- [ ] Check in a test library: reset a PIN, deactivate a staff member, delete a test student account.
- [x] Legacy DOB sign-in switched off (ADR-015; `supabase/proposed/10_retire_dob_passwords.sql` run on live 2026-12-24, check returned 0).
- [x] Student photos and ID cards limited by branch and permission (ADR-016, migration 0013).
- [ ] Apply migration 0013; still open: apply proposed 08 and 09.

## Seat allocation review (Nov 2026)
- [x] Default New allocation to Full day; never save a blank shift as Full day.
- [x] Move a student's seat with one update so a failed move can't leave them unseated.
- [x] Allow fee edits on bookings whose shift is a duplicate or no longer sold.
- [x] Keep seats open on the floor plan while Full day is still free.
- [x] Returning students start fresh: joining date field, only current-stay payments count (ADR-012).
- [x] "Pick on map" seat picker in New and Edit allocation; checked at 375px with sample data.
- [x] Split Change seat (map only, fee untouched) from Edit plan (shift, type, fee); New allocation is plan first, then seat; checked at 375px with sample data.
- [ ] Verify with real owner data: seat change, returning student, map picker across halls.

## Full day distinction
- [x] Use Morning + Evening for Full day in shared availability and database booking checks; keep 24 Hrs whole-day.
- [x] Update floor-plan occupancy and verify branch-specific timing boundaries; 27 focused and regression tests pass.
- [ ] Verify an owner booking Full day and Night on the same seat through the UI; no available owner workspace session.

## Shift consistency
- [x] Validate branch schedules and refresh shift availability after edits.
- [x] Enforce seat overlap and shift scope/permissions for new or changed allocations without changing existing bookings.
- [x] Align allocation and floor-plan choices and correct student availability.
- [x] Add consistent shift filters to students, payments, dashboard actions, marketplace and enquiries.
- [x] Test timing boundaries, disabled shifts and combined shifts; nine focused shift tests and fifteen regression tests pass.
- [ ] Verify timing saves and seat bookings with real owner data; requesting-user session provides no owner workspace and dashboard remains on loading placeholders.

## Accumulated overdue fees
- [x] Calculate all overdue calendar-month cycles, credit payments beyond the unsettled due date, and respect settled coverage.
- [x] Use accumulated balances in dashboard totals, branch comparisons and reminders, with overdue-month counts.
- [x] Test calendar boundaries, partial payments, settled/waived coverage and multi-month credits; all 17 tests pass and preview builds cleanly.
- [ ] Verify the dashboard with real owner data; signed-in preview stays on loading placeholders and provides no student balances to check.

## Compact dashboard shifts
- [x] Collapse Students & seats by shift by default, keeping totals visible and the entire header expandable.
- [ ] Verify with real owner dashboard data; blocked because the available requesting-user session has no owner workspace.
- [x] Verify the control independently with sample shift data: collapsed totals, click expansion, keyboard collapse and mobile layout pass without page errors.

## Returning owner access
- [x] Automatically send signed-in owners from the homepage to their dashboard without changing visitor/student discovery.
- [x] Verify signed-out and signed-in non-owner discovery without page errors; seven existing tests pass.
- [ ] Verify owner dashboard redirect with a real owner session; available requesting-user session is Super Admin, not a library owner.

## Homepage owner registration
- [x] Replace the vague Partner label and add a prominent owner-registration banner with owner sign-in.
- [x] Verify desktop/mobile layout without overflow and both registration/sign-in paths without page errors.

- [x] Show active seat allocations with no payment on the dashboard.
- [x] Open student photos and ID cards in an in-page preview.
- [x] Verify both updated screens render without errors; the available test account has no student records for a live click-through.
- [x] Exclude previously paid students after seat reassignment from Awaiting first payment.
- [x] Remove the dashboard allocation row cap so all awaiting-first-payment students can appear.
## Seat removal and fee visibility
- [x] Keep billing active when a physical seat is vacated
- [x] Show active reserved seatless allocations as Unassigned
- [x] Add Unassigned allocation filtering
- [x] Preserve the allocation record when assigning a replacement seat
- [x] Repair legacy vacated records conservatively

## Corner-seat removal
- [x] Remove corner-seat controls and visual distinctions
- [x] Stop reading and writing corner-seat metadata in current app flows
- [x] Verify layout, allocation, and student views after removal

## Owner payment details
- [x] Add branch-specific UPI, payee, payment-link and QR-image settings
- [x] Include branch payment details in dashboard and profile WhatsApp reminders
- [x] Add a shareable student payment page; verified public empty state and reminder/link formatting
- [x] Complete owner save/upload click-through using the approved Dev Library owner session; original settings restored after testing

## Payment-details save restriction
- [x] Correct QR image folder checks for upload, read and delete
- [x] Verify owner text saves, QR upload/replacement/removal, public readback and denied guest/cross-branch-owner writes; staff exclusion retained and inspected in policies (no staff-session test)

## Branch payment-link previews
- [x] Use branch cover photos and names in payment-link previews and on the payment page
- [x] Verify public server-rendered metadata and payment-page rendering; seven tests pass. Actual WhatsApp cache refresh is external and unverified.
- [x] Correct the payment-preview cover source to use the gallery cover; verified live social-image tags, publicly accessible photo, rendered payment-page cover and seven passing tests.
