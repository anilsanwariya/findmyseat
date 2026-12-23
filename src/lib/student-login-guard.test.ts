import { describe, expect, it } from "vitest";
import {
  SHARED_LOGIN_MESSAGE,
  anonymizedStudent,
  assertStudentLoginEditable,
  linkAttemptsBlocked,
  sharedLoginBlockReason,
} from "./student-login-guard";

const row = (org_id: string, created_at: string, is_active = true) => ({
  org_id,
  created_at,
  is_active,
});

describe("sharedLoginBlockReason", () => {
  it("allows a login used only by this organisation", () => {
    expect(sharedLoginBlockReason([row("A", "2026-01-01")], "A")).toBeNull();
  });
  it("refuses an organisation with no row for the student", () => {
    expect(sharedLoginBlockReason([row("A", "2026-01-01")], "B")).toMatch(/not in your/);
  });
  it("allows the organisation that added the student first", () => {
    const rows = [row("A", "2026-01-01"), row("B", "2026-06-01")];
    expect(sharedLoginBlockReason(rows, "A")).toBeNull();
  });
  it("refuses a later organisation while the student is active elsewhere", () => {
    const rows = [row("A", "2026-01-01"), row("B", "2026-06-01")];
    expect(sharedLoginBlockReason(rows, "B")).toBe(SHARED_LOGIN_MESSAGE);
  });
  it("allows a later organisation once the student is inactive everywhere else", () => {
    const rows = [row("A", "2026-01-01", false), row("B", "2026-06-01")];
    expect(sharedLoginBlockReason(rows, "B")).toBeNull();
  });
});

describe("linkAttemptsBlocked", () => {
  it("blocks after five wrong dates of birth for one mobile", () => {
    expect(linkAttemptsBlocked(4, 0)).toBe(false);
    expect(linkAttemptsBlocked(5, 0)).toBe(true);
  });
  it("blocks one person after twenty wrong guesses across mobiles", () => {
    expect(linkAttemptsBlocked(0, 19)).toBe(false);
    expect(linkAttemptsBlocked(0, 20)).toBe(true);
  });
});

/** Minimal stand-in for the Supabase query builder: every chain resolves to `result`. */
function fakeAdmin(tables: Record<string, unknown[]>) {
  return {
    from(table: string) {
      const result = { data: tables[table] ?? [], error: null };
      const chain: Record<string, unknown> = {
        then: (resolve: (v: unknown) => unknown) => resolve(result),
      };
      for (const m of ["select", "eq", "in", "limit"]) chain[m] = () => chain;
      return chain;
    },
  };
}

describe("assertStudentLoginEditable", () => {
  it("passes for a student-only login in this organisation", async () => {
    const admin = fakeAdmin({ students: [row("A", "2026-01-01")] });
    await expect(assertStudentLoginEditable(admin, "u1", "A")).resolves.toBeUndefined();
  });
  it("refuses an owner or super admin login", async () => {
    const admin = fakeAdmin({
      user_roles: [{ role: "super_admin" }],
      students: [row("A", "2026-01-01")],
    });
    await expect(assertStudentLoginEditable(admin, "u1", "A")).rejects.toThrow(/owner or staff/);
  });
  it("refuses a staff login", async () => {
    const admin = fakeAdmin({ staff_profiles: [{ id: "s" }], students: [row("A", "2026-01-01")] });
    await expect(assertStudentLoginEditable(admin, "u1", "A")).rejects.toThrow(/owner or staff/);
  });
});

describe("anonymizedStudent", () => {
  it("removes the login and personal details but keeps a unique placeholder mobile", () => {
    const a = anonymizedStudent("abc");
    expect(a.user_id).toBeNull();
    expect(a.full_name).toBe("Deleted student");
    expect(a.mobile_number).toBe("deleted-abc");
    expect(a.mobile_number).not.toMatch(/^[0-9]{10}$/);
    expect([a.email, a.address, a.notes, a.photo_url, a.id_card_url]).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(a.is_active).toBe(false);
  });
});
