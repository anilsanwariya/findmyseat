import { ShiftFilter } from "@/components/admin/ShiftFilter";
import { matchesShift } from "@/lib/shift-selection";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAllRows } from "@/lib/fetch-all";
import { searchTerm } from "@/lib/search-term";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useVisibleRows } from "@/hooks/use-visible-rows";
import { ListStatus, ShowMoreButton } from "@/components/admin/ListStates";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/lib/auth";
import { useLibraries, useMasterExams } from "@/lib/data";
import { GlassPanel, SectionHeader } from "@/components/glass";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { fmtDate } from "@/lib/format";

import { Plus, Search, Download, X } from "lucide-react";
import { StudentProfileDialog } from "@/components/admin/StudentProfileDialog";
import { StartingPinCard } from "@/components/admin/StartingPinCard";
import { StudentFormDialog } from "@/components/admin/StudentFormDialog";
import { buildStudentExportRows, downloadStudentWorkbook } from "@/lib/export-students";
import { ViewToggle, useDataView } from "@/components/admin/ViewToggle";

export const Route = createFileRoute("/_authenticated/admin/students")({
  head: () => ({
    meta: [
      { title: "Students · LibraryBandhu" },
      {
        name: "description",
        content: "Manage library students and filter their shift allocations.",
      },
      { property: "og:title", content: "Students · LibraryBandhu" },
      {
        property: "og:description",
        content: "Manage library students and filter their shift allocations.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: StudentsPage,
});

function StudentsPage() {
  const { data: session } = useSession();
  const orgId = session?.orgId;
  const { data: libs } = useLibraries();
  const [shiftFilter, setShiftFilter] = useState("all");
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"active" | "inactive">("active");
  const [libraryFilter, setLibraryFilter] = useState<string>("all");
  const [open, setOpen] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const qc = useQueryClient();
  const [exporting, setExporting] = useState(false);
  const [chain, setChain] = useState<{
    id: string;
    name: string;
    mobile: string;
    startingPin: string | null;
  } | null>(null);
  const navigate = useNavigate();
  const [view, setView] = useDataView("admin-students");

  const exportExcel = async () => {
    if (!orgId) return;
    setExporting(true);
    try {
      const rows = await buildStudentExportRows({
        orgId,
        libraryId: libraryFilter === "all" ? null : libraryFilter,
        isActive: tab === "active",
        shiftFilter,
      });
      if (!rows.length) {
        toast.info("No students to export for this filter.");
        return;
      }
      const label =
        libraryFilter === "all"
          ? "all-branches"
          : ((libs ?? []).find((l) => l.id === libraryFilter)?.name ?? "branch");
      downloadStudentWorkbook(rows, `${label.toLowerCase().replace(/\s+/g, "-")}-${tab}`);
      toast.success(`Exported ${rows.length} students`);
    } catch (e: any) {
      toast.error(e?.message ?? "Export failed");
    } finally {
      setExporting(false);
    }
  };

  // Search once typing pauses; commas and brackets would otherwise break the filter.
  const search = searchTerm(useDebouncedValue(q, 300));
  const students = useQuery({
    queryKey: ["students", orgId, tab, search, libraryFilter],
    enabled: !!orgId,
    placeholderData: keepPreviousData,
    // Every matching student, a page at a time (the API stops at 1000 rows).
    queryFn: () =>
      fetchAllRows((from, to) => {
        let query = supabase
          .from("students")
          .select(
            "id, user_id, full_name, mobile_number, dob, requires_pin_change, is_active, created_at, library_id, target_exam_id, address, notes, photo_url, id_card_url, libraries(name), master_exams(name), allocations(is_active, created_at, shifts(name))",
          )
          .eq("org_id", orgId!)
          .eq("is_active", tab === "active");
        if (libraryFilter !== "all") query = query.eq("library_id", libraryFilter);
        if (search) query = query.or(`full_name.ilike.%${search}%,mobile_number.ilike.%${search}%`);
        return query
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to);
      }),
  });

  const visibleStudents = (students.data ?? []).filter((s: any) => {
    const rows = tab === "active" ? s.allocations?.filter((a: any) => a.is_active) : s.allocations;
    return (
      shiftFilter === "all" ||
      (rows ?? []).some((a: any) => matchesShift(a.shifts?.name, shiftFilter))
    );
  });
  const { visible, remaining, showMore } = useVisibleRows(
    visibleStudents,
    [tab, search, libraryFilter, shiftFilter].join("|"),
  );
  const invalidate = () => qc.invalidateQueries({ queryKey: ["students"] });

  return (
    <div className="space-y-6">
      {/* 
        Modified header layout to prevent text squishing on mobile.
        We use a custom flex container instead of relying entirely on SectionHeader's internal flex row,
        allowing the title to take full width on mobile, and pushing the action button below.
      */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div className="flex-1 w-full">
          <SectionHeader
            title="Student Directory"
            hint="Onboard, edit, and manage student profiles."
          />
        </div>
        <div className="w-full sm:w-auto shrink-0 mt-2 sm:mt-0 flex flex-col sm:flex-row gap-2">
          <Button
            variant="outline"
            disabled={exporting}
            onClick={exportExcel}
            className="w-full sm:w-auto bg-panel border-panel-border"
          >
            <Download className="mr-1 size-4" /> {exporting ? "Exporting…" : "Export Excel"}
          </Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button className="w-full sm:w-auto bg-white text-slate-900 hover:bg-white/90">
                <Plus className="mr-1 size-4" /> New student
              </Button>
            </DialogTrigger>
            <StudentFormDialog
              onDone={async () => {
                await invalidate();
                setOpen(false);
              }}
              onCreated={(id, name, login) => setChain({ id, name, ...login })}
            />
          </Dialog>
        </div>
      </div>

      <GlassPanel className="p-4 overflow-hidden flex flex-col min-w-0">
        <div className="mb-4 flex flex-col lg:flex-row gap-4 lg:items-center justify-between">
          <Tabs
            value={tab}
            onValueChange={(v) => setTab(v as any)}
            className="w-full sm:w-auto overflow-x-auto"
          >
            <TabsList className="bg-panel border border-panel-border inline-flex w-full sm:w-auto whitespace-nowrap">
              <TabsTrigger value="active" className="flex-1 sm:flex-none">
                Active
              </TabsTrigger>
              <TabsTrigger value="inactive" className="flex-1 sm:flex-none">
                Inactive
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full lg:w-auto">
            <Select value={libraryFilter} onValueChange={setLibraryFilter}>
              <SelectTrigger className="bg-panel border-panel-border w-full sm:w-48 shrink-0">
                <SelectValue placeholder="All branches" />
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
            <div className="flex items-center gap-2 w-full sm:max-w-xs shrink-0 relative">
              <Search className="size-4 text-muted-foreground absolute left-3" />
              <Input
                placeholder="Search by name or mobile…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="bg-panel border-panel-border pl-9 pr-9 w-full"
              />
              {q && (
                <button
                  type="button"
                  onClick={() => setQ("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
            <ShiftFilter value={shiftFilter} onChange={setShiftFilter} />
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>

        {view === "cards" ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visible.map((s: any) => {
              const hasActiveSeat = s.allocations?.some((a: any) => a.is_active);
              return (
                <div key={s.id} className="rounded-xl border border-panel-border bg-panel p-3">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                    <button
                      type="button"
                      className="min-w-0 text-left text-sm font-medium hover:text-cyan hover:underline"
                      onClick={() => setViewing(s.id)}
                    >
                      <span className="block truncate">
                        {s.full_name}
                        {tab === "active" && <NoPinBadge student={s} />}
                      </span>
                      <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                        {s.mobile_number}
                      </span>
                    </button>
                    {tab === "active" &&
                      (hasActiveSeat ? (
                        <span className="shrink-0 rounded bg-emerald/10 px-2 py-0.5 text-[10px] text-emerald">
                          Assigned
                        </span>
                      ) : (
                        <span className="shrink-0 rounded bg-panel-strong px-2 py-0.5 text-[10px] text-muted-foreground">
                          Unassigned
                        </span>
                      ))}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="text-[9px] uppercase tracking-widest text-muted-foreground">
                        Branch
                      </div>
                      <div className="truncate">{s.libraries?.name ?? "—"}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[9px] uppercase tracking-widest text-muted-foreground">
                        Onboarded
                      </div>
                      <div className="font-mono">{fmtDate(s.created_at)}</div>
                    </div>
                  </div>
                </div>
              );
            })}
            {visibleStudents.length === 0 && students.isSuccess && (
              <p className="col-span-full py-8 text-center text-sm text-muted-foreground">
                {tab === "inactive" ? "No inactive students." : "No students found."}
              </p>
            )}
          </div>
        ) : (
          <div className="w-full overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
            <table className="w-full text-left text-sm min-w-[700px]">
              <thead>
                <tr className="border-b border-panel-border text-[10px] uppercase tracking-widest text-muted-foreground whitespace-nowrap">
                  <th className="py-3 px-2 font-normal">Student</th>
                  <th className="py-3 px-2 font-normal">Mobile</th>
                  <th className="py-3 px-2 font-normal">Branch</th>
                  {tab === "active" && <th className="py-3 px-2 font-normal">Seat Status</th>}
                  <th className="py-3 px-2 font-normal">Onboarded</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((s: any) => {
                  const hasActiveSeat = s.allocations?.some((a: any) => a.is_active);
                  return (
                    <tr
                      key={s.id}
                      className="border-b border-panel-border/50 hover:bg-white/[0.02] transition-colors whitespace-nowrap"
                    >
                      <td className="py-3 px-2 font-medium">
                        <button
                          type="button"
                          className="text-left hover:text-cyan hover:underline"
                          onClick={() => setViewing(s.id)}
                        >
                          {s.full_name}
                        </button>
                        {tab === "active" && <NoPinBadge student={s} />}
                      </td>
                      <td className="py-3 px-2 font-mono">{s.mobile_number}</td>
                      <td className="py-3 px-2 text-muted-foreground">
                        {s.libraries?.name ?? "—"}
                      </td>
                      {tab === "active" && (
                        <td className="py-3 px-2">
                          {hasActiveSeat ? (
                            <span className="rounded bg-emerald/10 px-2 py-0.5 text-[10px] text-emerald">
                              Assigned
                            </span>
                          ) : (
                            <span className="rounded bg-panel px-2 py-0.5 text-[10px] text-muted-foreground">
                              Unassigned
                            </span>
                          )}
                        </td>
                      )}
                      <td className="py-3 px-2 text-muted-foreground">{fmtDate(s.created_at)}</td>
                    </tr>
                  );
                })}
                {visibleStudents.length === 0 && students.isSuccess && (
                  <tr>
                    <td
                      colSpan={tab === "active" ? 5 : 4}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {tab === "inactive" ? "No inactive students." : "No students found."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        <ListStatus
          loading={students.isLoading}
          error={students.isError}
          onRetry={() => students.refetch()}
          what="students"
        />
        <ShowMoreButton remaining={remaining} onClick={showMore} />
      </GlassPanel>

      <Dialog open={!!chain} onOpenChange={(o) => !o && setChain(null)}>
        <DialogContent className="glass-strong border-panel-border w-[95vw] max-w-md p-5">
          <DialogHeader>
            <DialogTitle>Student added</DialogTitle>
          </DialogHeader>
          {chain?.startingPin && (
            <StartingPinCard name={chain.name} mobile={chain.mobile} pin={chain.startingPin} />
          )}
          <p className="text-sm text-muted-foreground">
            {chain?.name} is onboarded. Assign a seat now and log the first payment in one go?
          </p>
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="outline"
              className="bg-panel border-panel-border"
              onClick={() => setChain(null)}
            >
              Not now
            </Button>
            <Button
              className="bg-white text-slate-900 hover:bg-white/90"
              onClick={() => {
                const c = chain!;
                setChain(null);
                navigate({
                  to: "/admin/allocations",
                  search: { newStudentId: c.id, newStudentName: c.name },
                });
              }}
            >
              Assign seat
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {viewing && <StudentProfileDialog studentId={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

/**
 * The student hasn't chosen their own PIN yet: they still need the starting PIN from
 * their library (Reset PIN in their profile sends a new one on WhatsApp).
 */
function NoPinBadge({
  student,
}: {
  student: { user_id: string | null; requires_pin_change: boolean };
}) {
  if (!student.user_id || !student.requires_pin_change) return null;
  return (
    <span
      className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 align-middle text-[10px] font-normal text-amber-300"
      title="Hasn't set their own PIN. Use Reset PIN in their profile to send a starting PIN."
    >
      No PIN yet
    </span>
  );
}
