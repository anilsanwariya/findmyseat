import { describe, expect, it } from "vitest";
import { allocationStanding, standingLabel } from "./student-profile";

const alloc = (next_due_date: string | null, extra = {}) => ({
  id: "a1",
  library_id: "l1",
  monthly_fee: 1000,
  next_due_date,
  start_date: "2026-08-05",
  status: "overdue",
  ...extra,
});

describe("allocationStanding", () => {
  it("owes every missed month when overdue, like the dashboard", () => {
    const s = allocationStanding(alloc("2026-09-05"), new Map(), "2026-12-23");
    expect(s.kind).toBe("overdue");
    expect(s.owed).toBe(4000);
    expect(s.months).toBe(4);
    expect(
      standingLabel(
        s,
        (d) => d ?? "",
        (n) => `₹${n}`,
      ),
    ).toMatch(/₹4000 due \(4 months\)/);
  });
  it("takes part payments toward the open cycle off the overdue amount", () => {
    const s = allocationStanding(alloc("2026-11-05"), new Map([["a1", 600]]), "2026-12-23");
    expect(s.owed).toBe(1400);
  });
  it("owes one month when the due date is today or later", () => {
    const s = allocationStanding(
      alloc("2026-12-28", { status: "pending" }),
      new Map(),
      "2026-12-23",
    );
    expect(s.kind).toBe("due_soon");
    expect(s.owed).toBe(1000);
  });
});
