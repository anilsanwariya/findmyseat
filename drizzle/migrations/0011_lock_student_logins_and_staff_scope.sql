-- Security fixes from the December 2026 review. Nothing here deletes or rewrites
-- existing rows: it adds a guard trigger, a small table for rate limiting, changes
-- one foreign key action and replaces a few row-level security policies.

-- 1) Only trusted server code may link a student row to a login.
-- Owners and staff could set students.user_id to any account id (even a super
-- admin's) and then use "Reset PIN" on it. Requests through the API run as the
-- `authenticated` / `anon` roles; server code runs as `service_role` and
-- SECURITY DEFINER functions as their owner, so those are still allowed.
CREATE OR REPLACE FUNCTION public.students_lock_login_link() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' AND NEW.user_id IS NOT NULL THEN
      RAISE EXCEPTION 'A student login can only be linked by the server' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'A student login can only be changed by the server' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.students_lock_login_link() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS students_lock_login_link ON public.students;
CREATE TRIGGER students_lock_login_link BEFORE INSERT OR UPDATE ON public.students
  FOR EACH ROW EXECUTE FUNCTION public.students_lock_login_link();

-- 2) Deleting a login must not delete the student's payment history.
-- students.user_id used ON DELETE CASCADE, which removed the student rows and,
-- through them, their allocations, payments and tickets. Keep the rows instead.
DO $$
DECLARE fk text;
BEGIN
  SELECT c.conname INTO fk
  FROM pg_constraint c
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
  WHERE c.conrelid = 'public.students'::regclass AND c.contype = 'f' AND a.attname = 'user_id'
  LIMIT 1;
  IF fk IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.students DROP CONSTRAINT %I', fk);
  END IF;
  ALTER TABLE public.students ADD CONSTRAINT students_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
END $$;

-- 3) A deactivated staff member is still staff, not the owner.
-- is_staff_user only counted active staff, so a deactivated staff member who
-- still held an org_admin role passed every owner-only policy. staff_lib_ok and
-- staff_perm_ok already require an active profile, so inactive staff now get no
-- access. This matches getOrgAccess in src/lib/org-access.ts.
CREATE OR REPLACE FUNCTION public.is_staff_user(_uid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_profiles WHERE user_id = _uid);
$$;

-- 4) Staff with no branch assignments could read payment settings of every
-- organisation. Keep the staff branch rule inside their own organisation.
DROP POLICY IF EXISTS payment_settings_org_read ON public.library_payment_settings;
CREATE POLICY payment_settings_org_read ON public.library_payment_settings FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.libraries l
    WHERE l.id = library_id
      AND public.is_org_admin(auth.uid(), l.org_id)
      AND (NOT public.is_staff_user(auth.uid()) OR public.staff_lib_ok(auth.uid(), l.id))
  )
  OR public.has_role(auth.uid(), 'super_admin')
);

-- 5) Ratings: scores stay between 1 and 5, and a student may only rate a branch
-- they have had a booking at. NOT VALID leaves any existing rows untouched.
ALTER TABLE public.library_ratings DROP CONSTRAINT IF EXISTS library_ratings_overall_range;
ALTER TABLE public.library_ratings ADD CONSTRAINT library_ratings_overall_range
  CHECK (overall_rating BETWEEN 1 AND 5) NOT VALID;

DROP POLICY IF EXISTS "Students insert own rating" ON public.library_ratings;
CREATE POLICY "Students insert own rating" ON public.library_ratings FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (SELECT 1 FROM public.students s WHERE s.id = student_id AND s.user_id = auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.allocations a JOIN public.students s2 ON s2.id = a.student_id
    WHERE s2.user_id = auth.uid() AND a.library_id = library_ratings.library_id
  )
);
DROP POLICY IF EXISTS "Students update own rating" ON public.library_ratings;
CREATE POLICY "Students update own rating" ON public.library_ratings FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM public.students s WHERE s.id = student_id AND s.user_id = auth.uid()))
WITH CHECK (
  EXISTS (SELECT 1 FROM public.students s WHERE s.id = student_id AND s.user_id = auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.allocations a JOIN public.students s2 ON s2.id = a.student_id
    WHERE s2.user_id = auth.uid() AND a.library_id = library_ratings.library_id
  )
);

-- 6) Tickets: students read their own tickets and open new ones for their own
-- library. They can no longer change the status or write the owner's reply.
DROP POLICY IF EXISTS "tickets_student_all" ON public.tickets;
DROP POLICY IF EXISTS tickets_student_read ON public.tickets;
DROP POLICY IF EXISTS tickets_student_insert ON public.tickets;
CREATE POLICY tickets_student_read ON public.tickets FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.students s WHERE s.id = tickets.student_id AND s.user_id = auth.uid()));
CREATE POLICY tickets_student_insert ON public.tickets FOR INSERT TO authenticated
WITH CHECK (
  status = 'open'
  AND admin_response IS NULL
  AND EXISTS (
    SELECT 1 FROM public.students s
    WHERE s.id = tickets.student_id AND s.user_id = auth.uid() AND s.org_id = tickets.org_id
      AND (
        tickets.library_id IS NULL
        OR EXISTS (SELECT 1 FROM public.libraries l WHERE l.id = tickets.library_id AND l.org_id = s.org_id)
      )
  )
);

-- 7) Wrong date-of-birth attempts when adding a student who is already registered
-- with another library. The server limits guesses using this table; only the
-- service role can read or write it.
CREATE TABLE IF NOT EXISTS public.student_link_failures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mobile_number text NOT NULL,
  actor_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS student_link_failures_mobile_idx
  ON public.student_link_failures (mobile_number, created_at);
CREATE INDEX IF NOT EXISTS student_link_failures_actor_idx
  ON public.student_link_failures (actor_user_id, created_at);
ALTER TABLE public.student_link_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_link_failures FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.student_link_failures TO service_role;
