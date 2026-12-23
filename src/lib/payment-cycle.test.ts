import { describe, expect, it } from "vitest";
import { bookingAfterPayment, isDiscountedPayment, planPayment } from "./payment-cycle";

describe("planPayment", () => {
  it("covers one month for exactly one fee", () => {
    expect(planPayment({ fee: 1000, paidBefore: 0, amount: 1000, settle: false })).toEqual({
      monthsCovered: 1,
      isPartial: false,
      shortfall: 0,
      waiving: false,
      extra: 0,
    });
  });
  it("is a part payment below one fee", () => {
    const p = planPayment({ fee: 1000, paidBefore: 0, amount: 600, settle: false });
    expect(p.isPartial).toBe(true);
    expect(p.monthsCovered).toBe(0);
    expect(p.shortfall).toBe(400);
  });
  it("counts earlier part payments toward the cycle", () => {
    const p = planPayment({ fee: 1000, paidBefore: 600, amount: 400, settle: false });
    expect(p.isPartial).toBe(false);
    expect(p.monthsCovered).toBe(1);
  });
  it("reports money above whole months instead of dropping it silently", () => {
    const p = planPayment({ fee: 1000, paidBefore: 0, amount: 1500, settle: false });
    expect(p.monthsCovered).toBe(1);
    expect(p.extra).toBe(500);
    expect(planPayment({ fee: 1000, paidBefore: 0, amount: 3000, settle: false })).toMatchObject({
      monthsCovered: 3,
      extra: 0,
    });
  });
  it("settles a short cycle and waives the rest", () => {
    const p = planPayment({ fee: 1000, paidBefore: 0, amount: 800, settle: true });
    expect(p).toMatchObject({ monthsCovered: 1, isPartial: false, waiving: true, shortfall: 200 });
  });
  it("covers one cycle when no fee is set", () => {
    expect(planPayment({ fee: 0, paidBefore: 0, amount: 0, settle: false })).toMatchObject({
      monthsCovered: 1,
      isPartial: false,
    });
  });
  it("ignores negative amounts", () => {
    expect(planPayment({ fee: 1000, paidBefore: 0, amount: -500, settle: false }).shortfall).toBe(
      1000,
    );
  });
});

describe("bookingAfterPayment", () => {
  it("moves the due date on a full payment", () => {
    expect(bookingAfterPayment(false, "2027-01-01", "2026-12-01", "2026-12-23")).toEqual({
      next_due_date: "2027-01-01",
      status: "paid",
    });
  });
  it("keeps the due date on a part payment", () => {
    expect(bookingAfterPayment(true, "2027-01-01", "2026-12-01", "2026-12-23")).toEqual({
      next_due_date: "2026-12-01",
      status: "overdue",
    });
    expect(bookingAfterPayment(true, "2027-01-01", "2026-12-30", "2026-12-23").status).toBe(
      "pending",
    );
  });
  it("is overdue when a full payment still ends in the past", () => {
    expect(bookingAfterPayment(false, "2026-12-01", null, "2026-12-23").status).toBe("overdue");
  });
});

describe("isDiscountedPayment", () => {
  const pay = (amount: number, extra = {}) => ({
    amount_paid: amount,
    is_partial: false,
    method: "upi",
    allocations: { monthly_fee: 1000 },
    ...extra,
  });
  it("flags a full payment below the fee", () => {
    expect(isDiscountedPayment(pay(800))).toBe(true);
  });
  it("does not flag the balance of a part-paid cycle", () => {
    expect(isDiscountedPayment(pay(400), 600)).toBe(false);
  });
  it("flags a balance that still leaves the cycle short", () => {
    expect(isDiscountedPayment(pay(300), 600)).toBe(true);
  });
  it("never flags part payments or legacy onboarding", () => {
    expect(isDiscountedPayment(pay(400, { is_partial: true }))).toBe(false);
    expect(isDiscountedPayment(pay(0, { method: "offline_legacy" }))).toBe(false);
  });
});
