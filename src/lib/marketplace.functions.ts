import { selectableShifts, shiftKey, SHIFT_OPTIONS } from "@/lib/shift-selection";
import { shiftsOverlap, withBranchTimings } from "@/lib/dashboard-metrics";
import { parseBranchTimings } from "@/lib/branch-timings";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { searchTerm } from "@/lib/search-term";
import { fetchAllRows, inChunks } from "@/lib/fetch-all";

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Public marketplace: uses supabaseAdmin to aggregate safe, pre-filtered data.
export const marketplaceSearch = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        query: z.string().trim().max(120).optional().nullable(),
        zone: z.string().trim().max(120).optional().nullable(),
        shift: z.string().optional().nullable(),
        exam_id: z.string().uuid().optional().nullable(),
        near_lat: z.number().gte(-90).lte(90).optional().nullable(),
        near_lng: z.number().gte(-180).lte(180).optional().nullable(),
        radius_km: z.number().gt(0).lte(200).optional().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let q = supabaseAdmin
      .from("libraries")
      // Added our new columns to the select query
      .select(
        "id, org_id, name, zone_area, city, address, google_maps_url, opening_hours, shifts, shift_schedule_configured, closed_on, amenities, cover_photo_url, description, show_public_availability, targeted_exam_ids, is_active, latitude, longitude",
      )
      .eq("is_active", true)
      .eq("approval_status", "approved");

    const zone = searchTerm(data.zone);
    const query = searchTerm(data.query);
    if (zone) q = q.ilike("zone_area", `%${zone}%`);
    if (query) q = q.or(`name.ilike.%${query}%,city.ilike.%${query}%,zone_area.ilike.%${query}%`);
    if (data.exam_id) q = q.contains("targeted_exam_ids", [data.exam_id]);
    const { data: libs } = await q.order("name");

    // Only include libraries whose owner org is active/trial/grace (not suspended, not
    // delisted). Checked only for the orgs that own a matching library.
    const candidateOrgIds = Array.from(new Set((libs ?? []).map((l) => l.org_id)));
    const { data: orgs } = candidateOrgIds.length
      ? await supabaseAdmin
          .from("organizations")
          .select("id, subscription_status")
          .in("id", candidateOrgIds)
      : { data: [] };
    const orgIds = (orgs ?? [])
      .filter((o: any) => o.subscription_status !== "suspended")
      .map((o: any) => o.id as string);
    const states = await Promise.all(
      orgIds.map(async (id: string) => ({
        id,
        state: (await supabaseAdmin.rpc("org_subscription_state", { _org_id: id })).data as string,
      })),
    );
    const activeOrgIds = new Set(
      states.filter((s) => s.state !== "expired_delisted").map((s) => s.id),
    );
    const libraries = (libs ?? []).filter((l: any) => activeOrgIds.has(l.org_id));
    if (!libraries.length) return { libraries: [] as any[] };

    const libIds = libraries.map((l: any) => l.id);
    // Seats, bookings and ratings are read a page at a time: across all listed
    // libraries they pass the API's 1000-row cap, which made availability wrong.
    const [seatsRes, allocsRes, examsRes, photosRes, ratingsRes, shiftsRes, sectionsRes] =
      await Promise.all([
        fetchAllRows((from, to) =>
          supabaseAdmin
            .from("seats")
            .select("id, library_id, section_id")
            .in("library_id", libIds)
            .eq("is_active", true)
            .order("id", { ascending: true })
            .range(from, to),
        ).then((data) => ({ data })),
        fetchAllRows((from, to) =>
          supabaseAdmin
            .from("allocations")
            .select("library_id, seat_id, student_id, shift_id")
            .eq("is_active", true)
            .in("library_id", libIds)
            .order("id", { ascending: true })
            .range(from, to),
        ).then((data) => ({ data })),
        supabaseAdmin.from("master_exams").select("id, name"),
        supabaseAdmin
          .from("library_photos")
          .select("library_id, image_url, display_order")
          .in("library_id", libIds)
          .order("display_order", { ascending: true }),
        fetchAllRows((from, to) =>
          supabaseAdmin
            .from("library_ratings")
            .select("library_id, overall_rating")
            .in("library_id", libIds)
            .order("id", { ascending: true })
            .range(from, to),
        ).then((data) => ({ data })),
        supabaseAdmin
          .from("shifts")
          .select("id, name, library_id, section_id, start_time, end_time")
          .in("library_id", libIds),
        supabaseAdmin.from("sections").select("*").in("library_id", libIds),
      ]);

    const seats = seatsRes.data ?? [];
    const allocs = allocsRes.data ?? [];
    const examMap = new Map((examsRes.data ?? []).map((e: any) => [e.id, e.name]));
    const photos = photosRes.data ?? [];
    const firstPhotoByLib = new Map<string, string>();
    for (const p of photos) {
      if (!firstPhotoByLib.has(p.library_id)) firstPhotoByLib.set(p.library_id, p.image_url);
    }

    const studentIds = Array.from(new Set(allocs.map((a: any) => a.student_id)));
    let studentExam = new Map<string, string | null>();
    if (studentIds.length) {
      // In chunks: thousands of ids don't fit in one request URL.
      const st = await inChunks(studentIds, 200, 4, async (ids) => {
        const { data: rows, error } = await supabaseAdmin
          .from("students")
          .select("id, target_exam_id")
          .in("id", ids);
        if (error) throw new Error(error.message);
        return rows ?? [];
      });
      studentExam = new Map(st.map((s) => [s.id, s.target_exam_id]));
    }

    const ratingsByLib = new Map<string, { sum: number; count: number }>();
    for (const r of ratingsRes.data ?? []) {
      const cur = ratingsByLib.get(r.library_id) ?? { sum: 0, count: 0 };
      cur.sum += Number(r.overall_rating) || 0;
      cur.count += 1;
      ratingsByLib.set(r.library_id, cur);
    }

    const hasNear = typeof data.near_lat === "number" && typeof data.near_lng === "number";
    const nearOrigin = hasNear
      ? { lat: data.near_lat as number, lng: data.near_lng as number }
      : null;
    const radius = data.radius_km ?? null;

    const mapped = libraries.map((l: any) => {
      const libSeats = seats.filter((s: any) => s.library_id === l.id);
      const libAllocs = allocs.filter((a: any) => a.library_id === l.id);
      const total = libSeats.length;
      const occupied = new Set(libAllocs.filter((a: any) => a.seat_id).map((a: any) => a.seat_id))
        .size;
      const branchShifts = withBranchTimings(
        (shiftsRes.data ?? []).filter((s) => s.library_id === l.id),
        () => parseBranchTimings(l.shifts),
      );
      const shiftMap = new Map(branchShifts.map((s) => [s.id, s]));
      const branchSections = (sectionsRes.data ?? []).filter((sec) => sec.library_id === l.id);
      const availableKeys = new Set<string>();
      const targetsBySection = new Map<string, ((typeof branchShifts)[number] | null)[]>();
      for (const section of branchSections) {
        const choices = selectableShifts(
          branchShifts,
          section.id,
          section,
          l.shifts,
          l.shift_schedule_configured,
        );
        const targets = [...(section.allow_full_day ? [null] : []), ...choices];
        targetsBySection.set(section.id, targets);
        for (const target of targets) availableKeys.add(shiftKey(target?.name));
      }
      const vacant = libSeats.filter((seat: any) => {
        const targets = (targetsBySection.get(seat.section_id) ?? []).filter(
          (s) => !data.shift || data.shift === "all" || shiftKey(s?.name) === data.shift,
        );
        const bookings = libAllocs.filter((a: any) => a.seat_id === seat.id);
        return targets.some(
          (target) =>
            !bookings.some((a: any) =>
              shiftsOverlap(a.shift_id ? shiftMap.get(a.shift_id) : null, target),
            ),
        );
      }).length;
      const examCounts = new Map<string, number>();
      for (const a of libAllocs) {
        const ex = studentExam.get(a.student_id);
        if (ex) examCounts.set(ex, (examCounts.get(ex) ?? 0) + 1);
      }
      let socialProof: { exam_name: string; pct: number } | null = null;
      if (occupied >= 5) {
        for (const [ex, count] of examCounts) {
          const pct = (count / occupied) * 100;
          if (pct >= 40) {
            const name = examMap.get(ex);
            if (name) {
              socialProof = { exam_name: name, pct: Math.round(pct) };
              break;
            }
          }
        }
      }
      let distance_km: number | null = null;
      if (nearOrigin && typeof l.latitude === "number" && typeof l.longitude === "number") {
        distance_km = haversineKm(nearOrigin, { lat: l.latitude, lng: l.longitude });
      }
      const ragg = ratingsByLib.get(l.id);
      const avg_rating =
        ragg && ragg.count > 0 ? Math.round((ragg.sum / ragg.count) * 10) / 10 : null;
      const rating_count = ragg?.count ?? 0;

      return {
        id: l.id,
        name: l.name,
        zone_area: l.zone_area,
        city: l.city,
        address: l.address,
        google_maps_url: l.google_maps_url,
        opening_hours: l.opening_hours,
        shifts: l.shifts,
        available_shifts: [...availableKeys],
        closed_on: l.closed_on,
        amenities: l.amenities ?? {},
        cover_photo_url: firstPhotoByLib.get(l.id) ?? l.cover_photo_url,
        description: l.description,
        show_public_availability: l.show_public_availability,
        vacant_count: l.show_public_availability ? vacant : null,
        targeted_exam_names: (l.targeted_exam_ids ?? [])
          .map((id: string) => examMap.get(id))
          .filter(Boolean),
        social_proof: socialProof,
        latitude: l.latitude ?? null,
        longitude: l.longitude ?? null,
        distance_km,
        avg_rating,
        rating_count,
      };
    });

    let final = mapped.filter(
      (l) => !data.shift || data.shift === "all" || l.available_shifts.includes(data.shift),
    );
    if (nearOrigin) {
      if (radius)
        final = final.filter((l) => l.distance_km !== null && (l.distance_km as number) <= radius);
      final = final.slice().sort((a, b) => {
        const da = a.distance_km ?? Number.POSITIVE_INFINITY;
        const db = b.distance_km ?? Number.POSITIVE_INFINITY;
        return da - db;
      });
    }
    return { libraries: final };
  });

export const listPublicExams = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("master_exams")
    .select("id, name, category")
    .eq("is_active", true)
    .order("name");
  return data ?? [];
});

export const listPublicZones = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("libraries")
    .select("zone_area")
    .eq("is_active", true)
    .eq("approval_status", "approved")
    .not("zone_area", "is", null);
  const zones = Array.from(
    new Set((data ?? []).map((r: any) => (r.zone_area ?? "").trim()).filter(Boolean)),
  ).sort();
  return zones as string[];
});

export const listPublicCities = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("libraries")
    .select("city")
    .eq("is_active", true)
    .eq("approval_status", "approved")
    .not("city", "is", null);
  const cities = Array.from(
    new Set((data ?? []).map((r: any) => (r.city ?? "").trim()).filter(Boolean)),
  ).sort();
  return cities as string[];
});

export const submitSeatRequest = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        library_id: z.string().uuid(),
        student_name: z.string().trim().min(2).max(120),
        mobile_number: z.string().regex(/^[0-9]{10}$/),
        target_exam_id: z.string().uuid().optional().nullable(),
        message: z.string().trim().max(1000).optional().nullable(),
        preferred_shift: z
          .enum([
            "full_day",
            "morning",
            "evening",
            "night",
            "morning_night",
            "evening_night",
            "24_hrs",
          ])
          .optional()
          .nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: lib } = await supabaseAdmin
      .from("libraries")
      .select("id, org_id, is_active")
      .eq("id", data.library_id)
      .maybeSingle();
    if (!lib || !lib.is_active) throw new Error("Library not available");

    // Anti-spam: one request per library per day, five per day overall, per mobile.
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: recent } = await supabaseAdmin
      .from("seat_requests")
      .select("library_id")
      .eq("mobile_number", data.mobile_number)
      .gte("created_at", dayAgo);
    if ((recent ?? []).some((r) => r.library_id === lib.id)) {
      throw new Error(
        "You've already sent a request to this library today. They'll contact you soon.",
      );
    }
    if ((recent ?? []).length >= 5) {
      throw new Error("Too many requests from this number today. Please try again tomorrow.");
    }

    const { error } = await supabaseAdmin.from("seat_requests").insert({
      library_id: lib.id,
      org_id: lib.org_id,
      student_name: data.student_name,
      mobile_number: data.mobile_number,
      target_exam_id: data.target_exam_id ?? null,
      message: data.message ?? null,
      preferred_shift: data.preferred_shift ?? null,
      status: "pending",
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Public gallery for an approved, active library (anon has no direct read on library_photos). */
export const listLibraryPhotos = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ library_id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: lib } = await supabaseAdmin
      .from("libraries")
      .select("id")
      .eq("id", data.library_id)
      .eq("is_active", true)
      .eq("approval_status", "approved")
      .maybeSingle();
    if (!lib) return [] as any[];
    const { data: photos } = await supabaseAdmin
      .from("library_photos")
      .select("id, image_url, section_name, display_order")
      .eq("library_id", data.library_id)
      .order("display_order", { ascending: true });
    return photos ?? [];
  });

/** Public rating breakdown for an approved, active library. */
export const getPublicRatingSummary = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ library_id: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: lib } = await supabaseAdmin
      .from("libraries")
      .select("id")
      .eq("id", data.library_id)
      .eq("is_active", true)
      .eq("approval_status", "approved")
      .maybeSingle();
    if (!lib) return null;
    const { data: rows } = await supabaseAdmin.rpc("get_library_rating_summary", {
      _library_id: data.library_id,
    });
    const s = Array.isArray(rows) ? rows[0] : rows;
    return (s ?? null) as any;
  });
