/**
 * What a payment does to the open fee cycle. Pure, so the Log payment form and
 * tests share one rule.
 *
 * - Money already part-paid toward the open cycle counts first.
 * - Each full monthly fee covers one month; less than one fee is a part payment,
 *   which never moves the due date (src/lib/payments.ts).
 * - "Mark cycle as fully paid" (settle) counts a short cycle as paid and waives
 *   the shortfall.
 * - With no monthly fee set, one cycle is covered so the due date still moves.
 */
export interface PaymentPlan {
  monthsCovered: number;
  isPartial: boolean;
  /** Still owed for the open cycle after this payment. */
  shortfall: number;
  /** Settle is on and money is short: the shortfall is waived. */
  waiving: boolean;
  /** Money above whole months. It is recorded but not carried to the next month. */
  extra: number;
}

export function planPayment({
  fee,
  paidBefore,
  amount,
  settle,
}: {
  fee: number;
  paidBefore: number;
  amount: number;
  settle: boolean;
}): PaymentPlan {
  const total = Math.max(0, paidBefore) + Math.max(0, amount);
  if (!(fee > 0))
    return { monthsCovered: 1, isPartial: false, shortfall: 0, waiving: false, extra: 0 };
  const rawMonths = Math.floor(total / fee);
  const shortfall = Math.max(fee - total, 0);
  return {
    monthsCovered: settle ? Math.max(rawMonths, 1) : rawMonths,
    isPartial: !settle && rawMonths < 1,
    shortfall,
    waiving: settle && shortfall > 0,
    extra: rawMonths >= 1 ? total - rawMonths * fee : 0,
  };
}

/**
 * The booking's due date and status after a payment (mirrors the database
 * function log_payment). Dates are YYYY-MM-DD in the owner's local day.
 */
export function bookingAfterPayment(
  isPartial: boolean,
  coversUntil: string,
  currentDue: string | null,
  today: string,
): { next_due_date: string | null; status: "paid" | "pending" | "overdue" } {
  const due = isPartial ? currentDue : coversUntil;
  const status = due && due < today ? "overdue" : isPartial ? "pending" : "paid";
  return { next_due_date: due, status };
}

/**
 * A full payment for less than the monthly fee was discounted, unless it is the
 * balance of a part-paid cycle: part payments store that cycle's end in
 * covers_until, so `paidEarlierInCycle` is the sum of part payments on the same
 * booking with the same covers_until.
 */
export function isDiscountedPayment(
  p: {
    is_partial?: boolean | null;
    method?: string | null;
    amount_paid?: number | string | null;
    allocations?: { monthly_fee?: number | string | null } | null;
  },
  paidEarlierInCycle = 0,
): boolean {
  const fee = Number(p.allocations?.monthly_fee ?? 0);
  if (p.is_partial || p.method === "offline_legacy" || !(fee > 0)) return false;
  return Number(p.amount_paid ?? 0) + paidEarlierInCycle < fee;
}

/** Key for matching a payment to the part payments of its cycle. */
export const cycleKey = (
  allocationId: string | null | undefined,
  coversUntil: string | null | undefined,
) => `${allocationId ?? ""}|${String(coversUntil ?? "").slice(0, 10)}`;
