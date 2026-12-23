import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { StaleDueDateError, logPayment, type LogPaymentInput } from "./log-payment";

const input: LogPaymentInput = {
  paymentId: "p1",
  allocationId: "a1",
  expectedDue: "2026-12-01",
  amount: 1000,
  method: "upi",
  transactionReference: "ref",
  referenceNote: null,
  coversUntil: "2027-01-01",
  isPartial: false,
  receiptUrl: null,
  paymentDate: "2026-12-23",
  today: "2026-12-23",
  orgId: "o1",
  libraryId: "l1",
  studentId: "s1",
  staffId: null,
};

type Result = { data?: unknown; error?: { code?: string; message: string } | null };

/** Records calls; each table returns the next queued result for that table. */
function fakeClient(rpc: Result, tables: Record<string, Result[]> = {}) {
  const calls: { table: string; op: string; args: unknown[] }[] = [];
  const client = {
    rpc: async () => ({ data: rpc.data ?? null, error: rpc.error ?? null }),
    from(table: string) {
      const chain: Record<string, unknown> = {};
      for (const op of ["select", "insert", "update", "delete", "eq", "is", "single"]) {
        chain[op] = (...args: unknown[]) => {
          calls.push({ table, op, args });
          return chain;
        };
      }
      chain.then = (resolve: (v: unknown) => unknown) => {
        const next = tables[table]?.shift() ?? {};
        return resolve({ data: next.data ?? null, error: next.error ?? null });
      };
      return chain;
    },
  };
  return { client: client as unknown as SupabaseClient<Database>, calls };
}

describe("logPayment", () => {
  it("uses the database function when it exists", async () => {
    const { client, calls } = fakeClient({ data: { id: "p1", duplicate: false } });
    await expect(logPayment(client, input)).resolves.toEqual({ id: "p1", duplicate: false });
    expect(calls).toHaveLength(0);
  });

  it("turns a changed due date into a clear error", async () => {
    const { client } = fakeClient({ error: { code: "40001", message: "stale_due_date" } });
    await expect(logPayment(client, input)).rejects.toBeInstanceOf(StaleDueDateError);
  });

  it("falls back to two steps and refuses when the due date already changed", async () => {
    const { client, calls } = fakeClient(
      { error: { code: "PGRST202", message: "missing" } },
      { allocations: [{ data: { next_due_date: "2027-01-01" } }] },
    );
    await expect(logPayment(client, input)).rejects.toBeInstanceOf(StaleDueDateError);
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("falls back and only moves the due date if it is still the one the form saw", async () => {
    const { client, calls } = fakeClient(
      { error: { code: "PGRST202", message: "missing" } },
      {
        allocations: [{ data: { next_due_date: "2026-12-01" } }, { data: [{ id: "a1" }] }],
        payments: [{}],
      },
    );
    await expect(logPayment(client, input)).resolves.toEqual({ id: "p1", duplicate: false });
    const update = calls.find((c) => c.table === "allocations" && c.op === "update");
    expect(update?.args[0]).toEqual({ next_due_date: "2027-01-01", status: "paid" });
    expect(
      calls.some(
        (c) =>
          c.table === "allocations" &&
          c.op === "eq" &&
          c.args[0] === "next_due_date" &&
          c.args[1] === "2026-12-01",
      ),
    ).toBe(true);
  });

  it("undoes the payment when the conditional update changes nothing", async () => {
    const { client, calls } = fakeClient(
      { error: { code: "PGRST202", message: "missing" } },
      {
        allocations: [{ data: { next_due_date: "2026-12-01" } }, { data: [] }],
        payments: [{}, {}],
      },
    );
    await expect(logPayment(client, input)).rejects.toThrow(/Nothing was saved/);
    expect(calls.some((c) => c.table === "payments" && c.op === "delete")).toBe(true);
  });

  it("treats a repeated payment id as already logged", async () => {
    const { client } = fakeClient(
      { error: { code: "PGRST202", message: "missing" } },
      {
        allocations: [{ data: { next_due_date: "2026-12-01" } }],
        payments: [{ error: { code: "23505", message: "duplicate key" } }],
      },
    );
    await expect(logPayment(client, input)).resolves.toEqual({ id: "p1", duplicate: true });
  });
});
