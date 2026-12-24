import { ShiftFilter } from "@/components/admin/ShiftFilter";
import { matchesShift } from "@/lib/shift-selection";
import { invalidateBillingCaches } from "@/lib/cache";
import { localISO } from "@/lib/dashboard-metrics";
import { fetchAllRows } from "@/lib/fetch-all";
import { useVisibleRows } from "@/hooks/use-visible-rows";
import { ListStatus, ShowMoreButton } from "@/components/admin/ListStates";
import { cycleKey, isDiscountedPayment } from "@/lib/payment-cycle";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useMemo, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/lib/auth";
import { GlassPanel, SectionHeader } from "@/components/glass";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DateInput } from "@/components/ui/date-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { toast } from "sonner";
import { inr, fmtDate } from "@/lib/format";
import {
  Plus,
  Search,
  Upload,
  FileImage,
  Calendar as CalendarIcon,
  X,
  Pencil,
  ChevronDown,
  SlidersHorizontal,
} from "lucide-react";
import { StudentPaymentHistoryDialog } from "@/components/admin/StudentPaymentHistoryDialog";
import { LogPaymentDialog } from "@/components/admin/LogPaymentDialog";
import { PaymentDetailDialog } from "@/components/admin/PaymentDetailDialog";
import { ViewToggle, useDataView } from "@/components/admin/ViewToggle";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLibraries } from "@/lib/data";

function SummaryChip({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "emerald" | "cyan" | "violet";
}) {
  const toneClass =
    tone === "emerald"
      ? "text-emerald"
      : tone === "cyan"
        ? "text-cyan"
        : tone === "violet"
          ? "text-violet-400"
          : "text-foreground";
  return (
    <div className="rounded-xl border border-panel-border bg-panel px-3 py-2 min-w-0">
      <div className="text-[10px] uppercase tracking-widest text-muted-foreground truncate">
        {label}
      </div>
      <div className={`text-sm font-semibold tabular-nums ${toneClass}`}>{value}</div>
    </div>
  );
}

export const Route = createFileRoute("/_authenticated/admin/payments")({
  head: () => ({
    meta: [
      { title: "Payments · LibraryBandhu" },
      { name: "description", content: "Review library fee collections by branch, date and shift." },
      { property: "og:title", content: "Payments · LibraryBandhu" },
      {
        property: "og:description",
        content: "Review library fee collections by branch, date and shift.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>) => ({
    newAllocId: typeof search.newAllocId === "string" ? search.newAllocId : undefined,
    shift: typeof search.shift === "string" ? search.shift : undefined,
    method: typeof search.method === "string" ? search.method : undefined,
    branch: typeof search.branch === "string" ? search.branch : undefined,
    type: typeof search.type === "string" ? search.type : undefined,
    from: typeof search.from === "string" ? search.from : undefined,
    to: typeof search.to === "string" ? search.to : undefined,
  }),
  component: PaymentsPage,
});

// The owner's local calendar day (UTC is a day behind before 5:30 am IST).
const todayISO = () => localISO(new Date());
const addDaysISO = (base: string, days: number) => {
  const d = new Date(`${base}T00:00:00`);
  d.setDate(d.getDate() + days);
  return localISO(d);
};
const monthRange = (offset: number) => {
  const n = new Date();
  const start = new Date(n.getFullYear(), n.getMonth() + offset, 1);
  const end = new Date(n.getFullYear(), n.getMonth() + offset + 1, 0);
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { from: iso(start), to: iso(end) };
};

const METHODS = ["cash", "upi", "card", "bank_transfer", "offline_legacy"] as const;
const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  upi: "UPI",
  card: "Card",
  bank_transfer: "Bank transfer",
  offline_legacy: "Legacy",
};

const RANGE_PRESETS: { key: string; label: string; range: () => { from: string; to: string } }[] = [
  { key: "today", label: "Today", range: () => ({ from: todayISO(), to: todayISO() }) },
  {
    key: "30d",
    label: "Last 30d",
    range: () => ({ from: addDaysISO(todayISO(), -30), to: todayISO() }),
  },
  { key: "month", label: "This month", range: () => monthRange(0) },
  { key: "prevMonth", label: "Last month", range: () => monthRange(-1) },
];

function PaymentsPage() {
  const { data: session } = useSession();
  const orgId = session?.orgId;
  const staffLibs = session?.staffLibraryIds;
  const search = Route.useSearch();
  const { newAllocId } = search;
  const navigate = useNavigate();
  const { data: libs } = useLibraries();

  const setSearch = (patch: Record<string, string | undefined>) =>
    navigate({
      to: "/admin/payments",
      search: (prev: any) => ({ ...prev, ...patch }),
      replace: true,
    });

  const fromDate = search.from ?? addDaysISO(todayISO(), -30);
  const toDate = search.to ?? todayISO();
  const methodFilter = METHODS.includes(search.method as any) ? search.method! : "all";
  const branchFilter = search.branch ?? "all";
  const shiftFilter = search.shift ?? "all";
  const typeFilter = ["full", "partial", "discounted"].includes(search.type ?? "")
    ? search.type!
    : "all";
  const filtersActive =
    shiftFilter !== "all" ||
    methodFilter !== "all" ||
    branchFilter !== "all" ||
    typeFilter !== "all" ||
    !!search.from ||
    !!search.to;
  const activeFilterCount = [methodFilter, branchFilter, typeFilter, shiftFilter].filter(
    (v) => v !== "all",
  ).length;
  const activeRange =
    RANGE_PRESETS.find((r) => {
      const { from, to } = r.range();
      return from === fromDate && to === toDate;
    })?.key ?? "custom";

  const isMobile = useIsMobile();
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [filterSheet, setFilterSheet] = useState(false);
  const [open, setOpen] = useState(!!newAllocId);
  const [searchQuery, setSearchQuery] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [view, setView] = useDataView("admin-payments");
  const [historyStudent, setHistoryStudent] = useState<{
    id: string;
    library_id: string | null;
    name: string;
  } | null>(null);
  const qc = useQueryClient();

  const filterFields = (
    <>
      <div className="space-y-1 w-full sm:w-44">
        <Label className="text-[10px] uppercase text-muted-foreground">Shift</Label>
        <ShiftFilter
          value={shiftFilter}
          onChange={(v) => setSearch({ shift: v === "all" ? undefined : v })}
          unspecified
        />
      </div>
      <div className="space-y-1 w-full sm:w-36">
        <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">
          Method
        </Label>
        <Select
          value={methodFilter}
          onValueChange={(v) => setSearch({ method: v === "all" ? undefined : v })}
        >
          <SelectTrigger className="bg-panel border-panel-border text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All methods</SelectItem>
            {METHODS.map((m) => (
              <SelectItem key={m} value={m}>
                {METHOD_LABEL[m]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1 w-full sm:w-40">
        <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">
          Branch
        </Label>
        <Select
          value={branchFilter}
          onValueChange={(v) => setSearch({ branch: v === "all" ? undefined : v })}
        >
          <SelectTrigger className="bg-panel border-panel-border text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All branches</SelectItem>
            {(libs ?? []).map((l) => (
              <SelectItem key={l.id} value={l.id}>
                {l.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1 w-full sm:w-36">
        <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">Type</Label>
        <Select
          value={typeFilter}
          onValueChange={(v) => setSearch({ type: v === "all" ? undefined : v })}
        >
          <SelectTrigger className="bg-panel border-panel-border text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="full">Full</SelectItem>
            <SelectItem value="partial">Partial</SelectItem>
            <SelectItem value="discounted">Discounted</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </>
  );

  const payments = useQuery({
    queryKey: ["payments-list", orgId, fromDate, toDate, staffLibs, branchFilter],
    enabled: !!orgId,
    queryFn: async () => {
      if (session?.isStaff && !staffLibs?.length) return [];
      // Every payment in the range, a page at a time, so the totals are complete
      // (the API returns at most 1000 rows per request; src/lib/fetch-all.ts).
      return fetchAllRows<any>((from, to) => {
        const sb: any = supabase;
        let q = sb
          .from("payments")
          .select(
            "id, amount_paid, payment_date, method, reference_note, transaction_reference, receipt_url, covers_until, is_partial, student_id, library_id, collected_by_staff_id, students(full_name, mobile_number), libraries(name), allocation_id, allocations(monthly_fee, shifts(name)), collector:staff_profiles!payments_collected_by_staff_id_fkey(full_name, employee_id)",
          )
          .eq("org_id", orgId!)
          .gte("payment_date", fromDate)
          .lte("payment_date", toDate);
        if (session?.isStaff) q = q.in("library_id", staffLibs);
        if (branchFilter !== "all") q = q.eq("library_id", branchFilter);
        return q
          .order("payment_date", { ascending: false })
          .order("logged_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to);
      });
    },
  });

  // Part payments of the cycles that "short" full payments close, so a balance
  // payment isn't shown as discounted. Only those bookings are looked up.
  const shortAllocIds = useMemo(
    () =>
      Array.from(
        new Set(
          ((payments.data ?? []) as any[])
            .filter((p) => p.allocation_id && isDiscountedPayment(p))
            .map((p) => p.allocation_id as string),
        ),
      ).sort(),
    [payments.data],
  );
  const cyclePartials = useQuery({
    queryKey: ["payments-list", "cycle-partials", shortAllocIds],
    enabled: shortAllocIds.length > 0,
    queryFn: async () => {
      const sums = new Map<string, number>();
      for (let i = 0; i < shortAllocIds.length; i += 100) {
        const { data, error } = await supabase
          .from("payments")
          .select("allocation_id, covers_until, amount_paid")
          .in("allocation_id", shortAllocIds.slice(i, i + 100))
          .eq("is_partial", true);
        if (error) throw error;
        for (const r of data ?? []) {
          const k = cycleKey(r.allocation_id, r.covers_until);
          sums.set(k, (sums.get(k) ?? 0) + Number(r.amount_paid ?? 0));
        }
      }
      return sums;
    },
  });
  const isDiscounted = useCallback(
    (p: any) =>
      isDiscountedPayment(p, cyclePartials.data?.get(cycleKey(p.allocation_id, p.covers_until))),
    [cyclePartials.data],
  );

  useEffect(() => {
    if (newAllocId) setOpen(true);
  }, [newAllocId]);

  const clearChain = () => {
    if (newAllocId) setSearch({ newAllocId: undefined });
  };

  const filteredPayments = useMemo(() => {
    if (!payments.data) return [];
    const q = searchQuery.toLowerCase();
    return payments.data.filter((p: any) => {
      if (q) {
        const hit =
          p.students?.full_name?.toLowerCase().includes(q) ||
          p.students?.mobile_number?.includes(q) ||
          p.transaction_reference?.toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (
        shiftFilter === "unspecified"
          ? !!p.allocation_id
          : shiftFilter !== "all" &&
            (!p.allocations || !matchesShift(p.allocations.shifts?.name, shiftFilter))
      )
        return false;
      if (methodFilter !== "all" && p.method !== methodFilter) return false;
      if (typeFilter === "partial" && !p.is_partial) return false;
      if (typeFilter === "discounted" && !isDiscounted(p)) return false;
      if (typeFilter === "full" && (p.is_partial || isDiscounted(p))) return false;
      return true;
    });
  }, [payments.data, searchQuery, methodFilter, typeFilter, shiftFilter, isDiscounted]);

  const summary = useMemo(() => {
    const byMethod: Record<string, { amount: number; count: number }> = {};
    let total = 0;
    let partial = 0;
    let discounted = 0;
    for (const p of filteredPayments as any[]) {
      const amt = Number(p.amount_paid ?? 0);
      total += amt;
      const m = String(p.method ?? "other");
      byMethod[m] = byMethod[m] ?? { amount: 0, count: 0 };
      byMethod[m].amount += amt;
      byMethod[m].count += 1;
      if (p.is_partial) partial += 1;
      if (isDiscounted(p)) discounted += 1;
    }
    return { total, count: filteredPayments.length, byMethod, partial, discounted };
  }, [filteredPayments, isDiscounted]);
  // Never show ₹0 while loading or after a failed load.
  const totalText = payments.isSuccess ? inr(summary.total) : payments.isError ? "—" : "…";
  const { visible, remaining, showMore } = useVisibleRows(
    filteredPayments,
    [fromDate, toDate, branchFilter, searchQuery, methodFilter, typeFilter, shiftFilter].join("|"),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="flex-1 w-full">
          <SectionHeader
            title="Payments"
            hint="Log payments with proof, and drill into full history."
          />
        </div>
        <div className="w-full sm:w-auto shrink-0 mt-2 sm:mt-0">
          <Dialog
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (!o) clearChain();
            }}
          >
            <DialogTrigger asChild>
              <Button className="w-full sm:w-auto bg-white text-slate-900 hover:bg-white/90">
                <Plus className="mr-1 size-4" /> Log payment
              </Button>
            </DialogTrigger>
            <LogPaymentDialog
              initialAllocId={newAllocId}
              onDone={() => {
                invalidateBillingCaches(qc);
                setOpen(false);
                clearChain();
              }}
            />
          </Dialog>
        </div>
      </div>

      <GlassPanel className="p-4 overflow-hidden flex flex-col min-w-0">
        {/* Summary — compact single line on mobile, full chip row on desktop */}
        {isMobile ? (
          <Collapsible open={summaryOpen} onOpenChange={setSummaryOpen} className="mb-3">
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-panel-border bg-panel px-3 py-2 text-left"
              >
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-widest text-muted-foreground">
                    Collected · {summary.count}
                  </div>
                  <div className="text-base font-semibold tabular-nums text-emerald">
                    {totalText}
                  </div>
                </div>
                <span className="flex shrink-0 items-center gap-1 text-[10px] uppercase tracking-widest text-muted-foreground">
                  Details
                  <ChevronDown
                    className={`size-3.5 transition-transform ${summaryOpen ? "rotate-180" : ""}`}
                  />
                </span>
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {METHODS.filter((m) => summary.byMethod[m]).map((m) => (
                  <SummaryChip
                    key={m}
                    label={`${METHOD_LABEL[m]} · ${summary.byMethod[m].count}`}
                    value={inr(summary.byMethod[m].amount)}
                  />
                ))}
                {summary.partial > 0 && (
                  <SummaryChip label="Partial" value={String(summary.partial)} tone="cyan" />
                )}
                {summary.discounted > 0 && (
                  <SummaryChip
                    label="Discounted"
                    value={String(summary.discounted)}
                    tone="violet"
                  />
                )}
              </div>
            </CollapsibleContent>
          </Collapsible>
        ) : (
          <div className="mb-4 flex flex-wrap items-stretch gap-2">
            <SummaryChip label={`Collected · ${summary.count}`} value={totalText} tone="emerald" />
            {METHODS.filter((m) => summary.byMethod[m]).map((m) => (
              <SummaryChip
                key={m}
                label={`${METHOD_LABEL[m]} · ${summary.byMethod[m].count}`}
                value={inr(summary.byMethod[m].amount)}
              />
            ))}
            {summary.partial > 0 && (
              <SummaryChip label="Partial" value={String(summary.partial)} tone="cyan" />
            )}
            {summary.discounted > 0 && (
              <SummaryChip label="Discounted" value={String(summary.discounted)} tone="violet" />
            )}
          </div>
        )}

        {isMobile ? (
          <>
            {/* Range chips */}
            <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1">
              {RANGE_PRESETS.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => setSearch(r.range())}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-xs transition-colors ${
                    activeRange === r.key
                      ? "border-transparent bg-panel-strong text-foreground"
                      : "border-panel-border text-muted-foreground"
                  }`}
                >
                  {r.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setCustomOpen((v) => !v)}
                className={`shrink-0 rounded-full border px-3 py-1.5 text-xs transition-colors ${
                  activeRange === "custom" || customOpen
                    ? "border-transparent bg-panel-strong text-foreground"
                    : "border-panel-border text-muted-foreground"
                }`}
              >
                <CalendarIcon className="mr-1 inline size-3" /> Custom
              </button>
            </div>

            {(customOpen || activeRange === "custom") && (
              <div className="mb-3 grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">
                    From
                  </Label>
                  <DateInput
                    value={fromDate}
                    onChange={(e) => setSearch({ from: e.target.value || undefined })}
                    className="w-full bg-panel border-panel-border font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">
                    To
                  </Label>
                  <DateInput
                    value={toDate}
                    onChange={(e) => setSearch({ to: e.target.value || undefined })}
                    className="w-full bg-panel border-panel-border font-mono text-xs"
                  />
                </div>
              </div>
            )}

            {/* Search + filters + view on one row */}
            <div className="mb-4 flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  placeholder="Name, mobile, txn…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-panel border-panel-border pl-9 pr-9"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
              <Sheet open={filterSheet} onOpenChange={setFilterSheet}>
                <SheetTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="relative shrink-0 border-panel-border bg-panel"
                  >
                    <SlidersHorizontal className="size-4" />
                    {activeFilterCount > 0 && (
                      <span className="absolute -right-1 -top-1 grid size-4 place-items-center rounded-full bg-violet text-[9px] font-bold text-white">
                        {activeFilterCount}
                      </span>
                    )}
                  </Button>
                </SheetTrigger>
                <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto">
                  <SheetHeader>
                    <SheetTitle>Filters</SheetTitle>
                  </SheetHeader>
                  <div className="mt-4 grid gap-4 pb-4">
                    {filterFields}
                    <div className="flex gap-2">
                      <Button
                        variant="ghost"
                        className="flex-1 text-muted-foreground"
                        onClick={() =>
                          setSearch({
                            shift: undefined,
                            method: undefined,
                            branch: undefined,
                            type: undefined,
                            from: undefined,
                            to: undefined,
                          })
                        }
                      >
                        <X className="mr-1 size-3" /> Clear
                      </Button>
                      <Button className="flex-1" onClick={() => setFilterSheet(false)}>
                        Apply
                      </Button>
                    </div>
                  </div>
                </SheetContent>
              </Sheet>
              <div className="shrink-0">
                <ViewToggle value={view} onChange={setView} />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="mb-4 flex flex-col xl:flex-row xl:items-end justify-between gap-4">
              <div className="relative w-full xl:max-w-sm shrink-0">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                <Input
                  placeholder="Name, mobile, or txn ref…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9 pr-9 bg-panel border-panel-border w-full"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-end justify-start sm:justify-end gap-3 w-full xl:w-auto">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3 w-full sm:w-auto">
                  <div className="space-y-1 w-full sm:w-36 shrink-0">
                    <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">
                      From
                    </Label>
                    <DateInput
                      value={fromDate}
                      onChange={(e) => setSearch({ from: e.target.value || undefined })}
                      className="bg-panel border-panel-border font-mono text-xs w-full"
                    />
                  </div>
                  <div className="space-y-1 w-full sm:w-36 shrink-0">
                    <Label className="text-[10px] uppercase tracking-widest text-muted-foreground">
                      To
                    </Label>
                    <DateInput
                      value={toDate}
                      onChange={(e) => setSearch({ to: e.target.value || undefined })}
                      className="bg-panel border-panel-border font-mono text-xs w-full"
                    />
                  </div>
                </div>
                <div className="sm:self-end">
                  <ViewToggle value={view} onChange={setView} />
                </div>
              </div>
            </div>

            {/* Filters row */}
            <div className="mb-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-end gap-3">
              <div className="flex flex-wrap gap-2">
                {RANGE_PRESETS.map((r) => (
                  <Button
                    key={r.key}
                    variant="ghost"
                    size="sm"
                    className={
                      activeRange === r.key
                        ? "bg-panel-strong text-foreground"
                        : "text-muted-foreground"
                    }
                    onClick={() => setSearch(r.range())}
                  >
                    {r.key === "today" && <CalendarIcon className="size-3 mr-1" />}
                    {r.label}
                  </Button>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row gap-3 sm:ml-auto w-full sm:w-auto">
                {filterFields}
                {filtersActive && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground self-end"
                    onClick={() =>
                      setSearch({
                        shift: undefined,
                        method: undefined,
                        branch: undefined,
                        type: undefined,
                        from: undefined,
                        to: undefined,
                      })
                    }
                  >
                    <X className="size-3 mr-1" /> Clear filters
                  </Button>
                )}
              </div>
            </div>
          </>
        )}

        {view === "cards" ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visible.map((p: any) => (
              <div key={p.id} className="rounded-xl border border-panel-border bg-panel p-3">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                  <button
                    type="button"
                    className="min-w-0 text-left text-sm font-medium hover:text-cyan hover:underline"
                    onClick={() =>
                      setHistoryStudent({
                        id: p.student_id,
                        library_id: p.library_id,
                        name: p.students?.full_name ?? "Student",
                      })
                    }
                  >
                    <span className="block truncate">{p.students?.full_name}</span>
                    <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                      {p.students?.mobile_number}
                    </span>
                  </button>
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-sm">{inr(p.amount_paid)}</div>
                    {p.is_partial && (
                      <span className="mt-1 inline-block rounded bg-amber-400/10 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-amber-300">
                        Partial
                      </span>
                    )}
                    {isDiscounted(p) && (
                      <span className="mt-1 inline-block rounded bg-violet-400/10 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-violet-300">
                        Discounted
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="text-[9px] uppercase tracking-widest text-muted-foreground">
                      Date
                    </div>
                    <div className="font-mono">{fmtDate(p.payment_date)}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[9px] uppercase tracking-widest text-muted-foreground">
                      Covers until
                    </div>
                    <div className="font-mono text-emerald">{fmtDate(p.covers_until)}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[9px] uppercase tracking-widest text-muted-foreground">
                      Branch
                    </div>
                    <div className="truncate text-muted-foreground">{p.libraries?.name ?? "—"}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[9px] uppercase tracking-widest text-muted-foreground">
                      Method
                    </div>
                    <div className="uppercase">{p.method}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[9px] uppercase tracking-widest text-muted-foreground">
                      Txn ref
                    </div>
                    <div className="truncate font-mono text-muted-foreground">
                      {p.transaction_reference ?? "—"}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[9px] uppercase tracking-widest text-muted-foreground">
                      Collected by
                    </div>
                    <div className="truncate">
                      {p.collected_by_staff_id ? (p.collector?.full_name ?? "Staff") : "Owner"}
                    </div>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-panel-border pt-2">
                  {p.receipt_url ? (
                    <span className="inline-flex items-center gap-1 text-[10px] text-emerald">
                      <FileImage className="size-3.5" /> Proof
                    </span>
                  ) : (
                    <span className="text-[10px] text-muted-foreground">No proof</span>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 px-3 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => setDetailId(p.id)}
                  >
                    View
                  </Button>
                </div>
              </div>
            ))}
            {filteredPayments.length === 0 && payments.isSuccess && (
              <p className="col-span-full py-8 text-center text-sm text-muted-foreground">
                No payments in this date range.
              </p>
            )}
          </div>
        ) : (
          <div className="w-full overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0 pb-4 custom-scrollbar">
            <table className="w-full text-left text-sm min-w-[800px]">
              <thead>
                <tr className="border-b border-panel-border text-[10px] uppercase tracking-widest text-muted-foreground whitespace-nowrap">
                  <th className="py-3 px-2 font-normal">Date</th>
                  <th className="py-3 px-2 font-normal">Student</th>
                  <th className="py-3 px-2 font-normal">Branch</th>
                  <th className="py-3 px-2 font-normal">Amount</th>
                  <th className="py-3 px-2 font-normal">Method</th>
                  <th className="py-3 px-2 font-normal">Txn Ref</th>
                  <th className="py-3 px-2 font-normal">Collected by</th>
                  <th className="py-3 px-2 font-normal">Proof</th>
                  <th className="py-3 px-2 font-normal">Covers until</th>
                  <th className="py-3 px-2 font-normal text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((p: any) => (
                  <tr
                    key={p.id}
                    className="border-b border-panel-border/50 hover:bg-white/[0.02] transition-colors whitespace-nowrap cursor-pointer"
                    onClick={() => setDetailId(p.id)}
                  >
                    <td className="py-3 px-2 font-mono">{fmtDate(p.payment_date)}</td>
                    <td className="py-3 px-2 font-medium">
                      <button
                        className="hover:text-cyan underline-offset-2 hover:underline"
                        onClick={(e) => {
                          e.stopPropagation();
                          setHistoryStudent({
                            id: p.student_id,
                            library_id: p.library_id,
                            name: p.students?.full_name ?? "Student",
                          });
                        }}
                      >
                        {p.students?.full_name}
                      </button>
                      <span className="text-muted-foreground text-xs font-mono ml-2">
                        ({p.students?.mobile_number})
                      </span>
                    </td>
                    <td className="py-3 px-2 text-muted-foreground">{p.libraries?.name ?? "—"}</td>
                    <td className="py-3 px-2 font-mono">
                      {inr(p.amount_paid)}
                      {p.is_partial && (
                        <span className="ml-2 rounded bg-amber-400/10 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-amber-300 font-sans">
                          Partial
                        </span>
                      )}
                      {isDiscounted(p) && (
                        <span className="ml-2 rounded bg-violet-400/10 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-violet-300 font-sans">
                          Discounted
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-2">
                      <span className="rounded bg-panel px-2 py-1 text-[10px] uppercase tracking-wider">
                        {p.method}
                      </span>
                    </td>

                    <td className="py-3 px-2 font-mono text-xs text-muted-foreground">
                      {p.transaction_reference ?? (p.method === "cash" ? "—" : "—")}
                    </td>
                    <td className="py-3 px-2">
                      {p.collected_by_staff_id ? (
                        <span className="rounded bg-cyan/10 px-2 py-0.5 text-[10px] text-cyan">
                          {p.collector?.full_name ?? "Staff"}
                          {p.collector?.employee_id ? ` · ${p.collector.employee_id}` : ""}
                        </span>
                      ) : (
                        <span className="rounded bg-amber/10 px-2 py-0.5 text-[10px] text-amber">
                          Owner
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-2">
                      {p.receipt_url ? (
                        <FileImage className="size-4 text-emerald" />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-3 px-2 font-mono text-emerald">{fmtDate(p.covers_until)}</td>
                    <td className="py-3 px-2 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDetailId(p.id);
                        }}
                      >
                        View
                      </Button>
                    </td>
                  </tr>
                ))}
                {filteredPayments.length === 0 && payments.isSuccess && (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-sm text-muted-foreground">
                      No payments in this date range.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        <ListStatus
          loading={payments.isLoading}
          error={payments.isError}
          onRetry={() => payments.refetch()}
          what="payments"
        />
        <ShowMoreButton remaining={remaining} onClick={showMore} />
      </GlassPanel>

      {detailId && <PaymentDetailDialog paymentId={detailId} onClose={() => setDetailId(null)} />}
      {historyStudent && (
        <StudentPaymentHistoryDialog
          student={historyStudent}
          onClose={() => setHistoryStudent(null)}
        />
      )}
    </div>
  );
}
