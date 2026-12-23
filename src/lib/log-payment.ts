import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { callOptionalRpc } from "@/lib/optional-rpc";
import { bookingAfterPayment } from "@/lib/payment-cycle";

/**
 * Log a payment and move the booking's due date together.
 *
 * Uses the database function `log_payment` (drizzle/migrations/0012), which does
 * both in one transaction and refuses when the due date changed since the form
 * was opened. Until that function is applied it falls back to two calls, with
 * the due-date update made conditional on the due date the form saw.
 */
type Method = Database["public"]["Enums"]["payment_method"];

export interface LogPaymentInput {
  /** Chosen by the caller and kept across retries, so a retry can't log twice. */
  paymentId: string;
  allocationId: string;
  /** The booking's due date when the form was filled in (YYYY-MM-DD or null). */
  expectedDue: string | null;
  amount: number;
  method: Method;
  transactionReference: string | null;
  referenceNote: string | null;
  coversUntil: string;
  isPartial: boolean;
  receiptUrl: string | null;
  paymentDate: string;
  /** The owner's local calendar day. */
  today: string;
  // Only used by the fallback path.
  orgId: string;
  libraryId: string | null;
  studentId: string;
  staffId: string | null;
}

export const STALE_DUE_MESSAGE =
  "This student's due date changed after you opened this form, maybe from another phone. " +
  "Nothing was saved. Close and reopen Log payment to see the latest.";

export class StaleDueDateError extends Error {
  constructor() {
    super(STALE_DUE_MESSAGE);
    this.name = "StaleDueDateError";
  }
}

const day = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : null);

export async function logPayment(
  client: SupabaseClient<Database>,
  input: LogPaymentInput,
): Promise<{ id: string; duplicate: boolean }> {
  const expected = day(input.expectedDue);
  let rpc: Awaited<ReturnType<typeof callOptionalRpc<{ id: string; duplicate: boolean }>>>;
  try {
    rpc = await callOptionalRpc<{ id: string; duplicate: boolean }>(client, "log_payment", {
      p_payment_id: input.paymentId,
      p_allocation_id: input.allocationId,
      p_expected_due: expected,
      p_amount: input.amount,
      p_method: input.method,
      p_transaction_reference: input.transactionReference,
      p_reference_note: input.referenceNote,
      p_covers_until: input.coversUntil,
      p_is_partial: input.isPartial,
      p_receipt_url: input.receiptUrl,
      p_payment_date: input.paymentDate,
      p_today: input.today,
    });
  } catch (err) {
    if (err instanceof Error && err.message === "stale_due_date") throw new StaleDueDateError();
    throw err;
  }
  if (!rpc.missing) return { id: rpc.data.id, duplicate: !!rpc.data.duplicate };
  return logPaymentInTwoSteps(client, input, expected);
}

async function logPaymentInTwoSteps(
  client: SupabaseClient<Database>,
  input: LogPaymentInput,
  expected: string | null,
): Promise<{ id: string; duplicate: boolean }> {
  // Read the booking fresh: the form's copy can be a minute old.
  const { data: fresh, error: readErr } = await client
    .from("allocations")
    .select("next_due_date")
    .eq("id", input.allocationId)
    .single();
  if (readErr) throw new Error(readErr.message);
  if (day(fresh.next_due_date) !== expected) throw new StaleDueDateError();

  const { error: insertErr } = await client.from("payments").insert({
    id: input.paymentId,
    org_id: input.orgId,
    library_id: input.libraryId,
    student_id: input.studentId,
    allocation_id: input.allocationId,
    amount_paid: input.amount,
    method: input.method,
    transaction_reference: input.transactionReference,
    reference_note: input.referenceNote,
    covers_until: input.coversUntil,
    is_partial: input.isPartial,
    collected_by_staff_id: input.staffId,
    receipt_url: input.receiptUrl,
    payment_date: input.paymentDate,
  });
  // Same id already saved: an earlier try got through.
  if (insertErr?.code === "23505") return { id: input.paymentId, duplicate: true };
  if (insertErr) throw new Error(insertErr.message);

  const next = bookingAfterPayment(input.isPartial, input.coversUntil, expected, input.today);
  let update = client.from("allocations").update(next).eq("id", input.allocationId);
  update = expected ? update.eq("next_due_date", expected) : update.is("next_due_date", null);
  const { data: updated, error: updateErr } = await update.select("id");
  if (!updateErr && updated?.length) return { id: input.paymentId, duplicate: false };

  // The due date didn't move: undo the payment so a retry starts clean.
  const { error: undoErr } = await client.from("payments").delete().eq("id", input.paymentId);
  if (undoErr) {
    throw new Error(
      "The payment was saved but the due date couldn't be updated. Check this student's due date before trying again.",
    );
  }
  if (updateErr) throw new Error(updateErr.message);
  throw new Error(
    "Couldn't move the due date: it changed just now, or you don't have permission to change bookings. Nothing was saved.",
  );
}
