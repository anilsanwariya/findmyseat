import { describe, expect, it } from "vitest";
import { PAGE_SIZE, fetchAllRows, inChunks } from "./fetch-all";

describe("fetchAllRows", () => {
  it("keeps reading pages past the API's row cap", async () => {
    const all = Array.from({ length: PAGE_SIZE * 2 + 5 }, (_, i) => i);
    const ranges: [number, number][] = [];
    const rows = await fetchAllRows<number>(async (from, to) => {
      ranges.push([from, to]);
      return { data: all.slice(from, to + 1), error: null };
    });
    expect(rows).toHaveLength(all.length);
    expect(ranges).toEqual([
      [0, PAGE_SIZE - 1],
      [PAGE_SIZE, PAGE_SIZE * 2 - 1],
      [PAGE_SIZE * 2, PAGE_SIZE * 3 - 1],
    ]);
  });
  it("stops after one short page", async () => {
    let calls = 0;
    await fetchAllRows<number>(async () => {
      calls += 1;
      return { data: [1, 2, 3], error: null };
    });
    expect(calls).toBe(1);
  });
  it("throws instead of returning a partial list", async () => {
    await expect(
      fetchAllRows<number>(async (from) =>
        from === 0
          ? { data: Array(PAGE_SIZE).fill(1), error: null }
          : { data: null, error: { message: "timeout" } },
      ),
    ).rejects.toThrow("timeout");
  });
});

describe("inChunks", () => {
  it("covers every item once, in order", async () => {
    const items = Array.from({ length: 450 }, (_, i) => i);
    const out = await inChunks(items, 200, 2, async (chunk) => chunk.map((n) => n * 2));
    expect(out).toEqual(items.map((n) => n * 2));
  });
});
