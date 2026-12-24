# Test Plan

## Automated (run on every pull request)
```
npm run lint        # ESLint (errors fail CI)
npm run typecheck   # TypeScript
npm test            # Vitest unit tests (src/**/*.test.ts)
npm run build       # production build
```
Unit tests cover the money and shift rules: `dashboard-metrics.test.ts`, `payment-details.test.ts`,
`payment-page-meta.test.ts`, `shift-selection.test.ts`,
`student-login-guard.test.ts`. Add a test next to any rule you change in `src/lib`.

## End-to-end (Playwright, `e2e/`)
```
npm run test:e2e
```
- `public.spec.ts` (every pull request, read-only): homepage, login pages, logged-out redirects,
  404, manifest and Android asset links, on desktop and phone sizes.
- `owner-flow.spec.ts` (started by hand, test owner account only): add student → allot seat →
  log first payment → due date checks. See `e2e/README.md` for setup and safety rules.

## Manual checks before publishing
Use a **test library**, not a real one.

### Owner
- [ ] Sign up with email OTP, create a branch, set Morning/Evening/Night timings.
- [ ] Build a floor plan; undo/redo; a seat with a student on it can't be deleted silently.
- [ ] Add a student; they appear under **Awaiting first payment** with the joining date.
- [ ] Allot Morning on a seat, then Evening to another student on the same seat → allowed. Allot Full day on top → blocked.
- [ ] Change seat (floor-plan Move / profile Change seat): only the map shows, no fee; fee and due date unchanged after the move. Moving to a hall with a different fee shows a note.
- [ ] Edit plan: change shift to one that clashes on their seat → "Pick another seat" appears; switching to Unreserved asks before freeing the seat.
- [ ] New allocation for a student who already has a seat → shows Change seat / Edit plan instead of the form.
- [ ] Log a full payment with due date X → profile, dashboard and floor plan show due date X.
- [ ] Log a part payment → due date doesn't move; student shows as part-paid.
- [ ] Back-date a payment → due date still follows the payment entered last.
- [ ] Open Log payment for the same student on two phones; save on one, then the other → the second is refused ("due date changed") and nothing is saved twice.
- [ ] Staff with "Collect payments" but not "Manage allocations" logs a full payment → due date moves.
- [ ] Edit the latest full payment and switch on "Mark as partial" → due date goes back to the previous full payment (or the joining date).
- [ ] Log ₹1,500 on a ₹1,000 fee → a note says ₹500 isn't carried to next month.
- [ ] A student 3 months overdue shows the same amount on the dashboard, the profile banner and the WhatsApp reminder.
- [ ] WhatsApp reminder opens with the right amount and branch payment link.
- [ ] Payments "Last 30d" and Expenses "All months": totals match an export of the same filters; long lists show "Show N more".
- [ ] Tap "Post all due" twice quickly → each recurring expense is posted once.
- [ ] Turn on airplane mode and open Students, Allocations, Tickets → "Couldn't load… Try again", not "No students".
- [ ] Search students for `a,b` or `(` → no error; results filter normally.
- [ ] Staff with access to branch A only can't see branch B.
- [ ] Deactivate a staff member → they can no longer open students, payments or settings; reactivate → access returns.
- [ ] Reset PIN for a student only your library uses → works. For a student another library added first and still has active → refused with "ask the student to use Forgot PIN".
- [ ] Add an existing student (other library) with a wrong DOB five times → the sixth try is refused until tomorrow.
- [ ] After migration 0013: staff assigned to Branch A open a Branch A student's profile → photo and ID card show; a Branch B student's documents show "Not available".
- [ ] Staff without "Manage students" can view their branch's photos but can't upload one; staff with it can add a student with a photo.
- [ ] After running proposed 10: an older student who never set a PIN can't sign in with their date of birth; Students shows "No PIN yet"; Reset PIN → they sign in with the starting PIN and choose their own.

### Student
- [ ] Delete account (test student) → login gone; the library still sees their payments under "Deleted student".
- [ ] Owner adds a student → a starting PIN is shown with Copy / Send on WhatsApp.
- [ ] Student logs in with mobile + starting PIN, is forced to set a PIN (weak ones refused), then logs in with the new PIN.
- [ ] Owner "Reset PIN" shows a new starting PIN; the old PIN stops working.
- [ ] Sees own seat, shift, dues and payments; can't see other students.
- [ ] Forgot PIN via email OTP works.

### Visitor / marketplace
- [ ] Search by city/zone/exam; branch page loads; seat request reaches the owner's Leads.
- [ ] Payment page `/pay/<branchId>` shows UPI/QR without any student data.

### Subscription
- [ ] Trial banner shows days left; expired → 3-day grace → read-only + delisted.
- [ ] In the Android app, plan purchase buttons are hidden.

### Devices
- [ ] Phone 375px, tablet 768px, desktop 1440px — no sideways scroll.
- [ ] Android app opens full-screen (no address bar) and shows the offline page without internet.
