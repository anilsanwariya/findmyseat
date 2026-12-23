/**
 * Rules for when an owner or staff member may change a student's login (PIN,
 * login mobile, or the email used for "Forgot PIN"). One login can be shared by
 * several libraries, because a student who joins a second library is linked to
 * the same account by mobile number and date of birth.
 *
 * Without these rules, any library that knew a student's mobile and date of birth
 * could link them and then reset the PIN of their shared account.
 */

export interface StudentLoginRow {
  org_id: string;
  is_active: boolean | null;
  created_at: string;
}

export const SHARED_LOGIN_MESSAGE =
  "This student also uses another library on LibraryBandhu, so their login can only be " +
  "changed by the library that added them first. Ask the student to use Forgot PIN on " +
  "the student login page.";

/**
 * Why this organisation may not change the student's login, or null if it may.
 * Allowed when this organisation added the student first, or when no other
 * organisation has the student active.
 */
export function sharedLoginBlockReason(rows: StudentLoginRow[], orgId: string): string | null {
  const own = rows.filter((r) => r.org_id === orgId);
  if (own.length === 0) return "Student not in your organization";
  const others = rows.filter((r) => r.org_id !== orgId);
  if (others.length === 0) return null;
  const first = (list: StudentLoginRow[]) =>
    list.reduce((min, r) => (r.created_at < min ? r.created_at : min), list[0].created_at);
  if (first(own) < first(others)) return null;
  if (!others.some((r) => r.is_active)) return null;
  return SHARED_LOGIN_MESSAGE;
}

export const NOT_A_STUDENT_LOGIN_MESSAGE =
  "This login belongs to an owner or staff account, so it can't be changed from here.";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AdminClient = any;

/**
 * Throws unless the auth user is a student-only login (no owner, staff or super
 * admin role) that this organisation may change. Uses the service-role client.
 */
export async function assertStudentLoginEditable(
  admin: AdminClient,
  userId: string,
  orgId: string,
): Promise<void> {
  const [roles, staff, owned, rows] = await Promise.all([
    admin
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .in("role", ["super_admin", "org_admin"])
      .limit(1),
    admin.from("staff_profiles").select("id").eq("user_id", userId).limit(1),
    admin.from("organizations").select("id").eq("owner_user_id", userId).limit(1),
    admin.from("students").select("org_id, is_active, created_at").eq("user_id", userId),
  ]);
  for (const r of [roles, staff, owned, rows]) {
    if (r.error) throw new Error("Couldn't check this student's login. Please try again.");
  }
  if (roles.data?.length || staff.data?.length || owned.data?.length) {
    throw new Error(NOT_A_STUDENT_LOGIN_MESSAGE);
  }
  const reason = sharedLoginBlockReason((rows.data ?? []) as StudentLoginRow[], orgId);
  if (reason) throw new Error(reason);
}

/** Wrong date-of-birth guesses allowed per mobile number, and per person, in a day. */
export const LINK_FAILURES_PER_MOBILE = 5;
export const LINK_FAILURES_PER_ACTOR = 20;
export const LINK_WINDOW_MS = 24 * 60 * 60 * 1000;

export function linkAttemptsBlocked(mobileFailures: number, actorFailures: number): boolean {
  return mobileFailures >= LINK_FAILURES_PER_MOBILE || actorFailures >= LINK_FAILURES_PER_ACTOR;
}

/** True when the error means the table doesn't exist yet (migration not applied). */
export function isMissingTable(error: { code?: string } | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

/**
 * What a student row becomes when the student deletes their account: no name,
 * contact details, documents or login, so it can't be found by mobile number or
 * linked again. The row id stays so the library's payment records still add up.
 */
export function anonymizedStudent(id: string) {
  return {
    user_id: null,
    full_name: "Deleted student",
    mobile_number: `deleted-${id}`,
    dob: "000000",
    email: null,
    address: null,
    notes: null,
    photo_url: null,
    id_card_url: null,
    target_exam_id: null,
    is_active: false,
    requires_pin_change: false,
  };
}
