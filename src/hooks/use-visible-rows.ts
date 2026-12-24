import { useEffect, useState } from "react";

/**
 * Show a long list a page at a time. Totals should still be worked out from all
 * rows; this only limits how many are drawn. Goes back to the first page when
 * `resetKey` changes (for example when a filter changes).
 */
export function useVisibleRows<T>(rows: T[], resetKey: string, pageSize = 100) {
  const [limit, setLimit] = useState(pageSize);
  useEffect(() => setLimit(pageSize), [resetKey, pageSize]);
  return {
    visible: rows.length > limit ? rows.slice(0, limit) : rows,
    remaining: Math.max(0, rows.length - limit),
    showMore: () => setLimit((n) => n + pageSize),
  };
}
