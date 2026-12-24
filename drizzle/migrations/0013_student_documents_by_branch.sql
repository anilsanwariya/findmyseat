-- Student photos and ID cards: limit staff to their branches and permissions (ADR-016).
--
-- Files live in the student-documents bucket as `<org_id>/<kind>-<uuid>.<ext>`, with
-- the path saved on students.photo_url / students.id_card_url. Before this, the owner
-- and every active staff member of the organisation could list, open, replace and
-- delete every file, whatever branches and permissions the staff member had.
--
-- After this:
-- - Owners (org admins without a staff profile) keep full access to their folder.
-- - Staff can open a file when it belongs to a student whose branch, or an active
--   booking's branch, they may work in (staff_lib_ok), or when they uploaded it.
-- - Staff need "Manage students" to upload, and to replace or delete a file of a
--   student in their branches.
-- Files don't move and no rows change. Safe to run more than once.

-- The organisation folder of a path, or NULL when it isn't a uuid.
CREATE OR REPLACE FUNCTION public.student_doc_org(_name text)
RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN split_part(_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN split_part(_name, '/', 1)::uuid
  END;
$$;

-- Is this file a photo or ID card of a student the user may work with?
CREATE OR REPLACE FUNCTION public.student_doc_in_my_branches(_uid uuid, _org uuid, _name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.students s
    WHERE s.org_id = _org
      AND (s.photo_url = _name OR s.id_card_url = _name)
      AND (
        public.staff_lib_ok(_uid, s.library_id)
        OR EXISTS (
          SELECT 1 FROM public.allocations a
          WHERE a.student_id = s.id AND a.is_active
            AND public.staff_lib_ok(_uid, a.library_id)
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_read_student_doc(_name text, _owner_id text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  org uuid := public.student_doc_org(_name);
BEGIN
  IF uid IS NULL OR org IS NULL OR NOT public.is_org_admin(uid, org) THEN
    RETURN false;
  END IF;
  IF NOT public.is_staff_user(uid) THEN
    RETURN true;
  END IF;
  RETURN _owner_id = uid::text OR public.student_doc_in_my_branches(uid, org, _name);
END $$;

-- _new: a file being uploaded (not yet saved on a student).
CREATE OR REPLACE FUNCTION public.can_write_student_doc(_name text, _new boolean)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  org uuid := public.student_doc_org(_name);
BEGIN
  IF uid IS NULL OR org IS NULL OR NOT public.is_org_admin(uid, org) THEN
    RETURN false;
  END IF;
  IF NOT public.is_staff_user(uid) THEN
    RETURN true;
  END IF;
  RETURN public.staff_perm_ok(uid, 'manage_students')
    AND (_new OR public.student_doc_in_my_branches(uid, org, _name));
END $$;

REVOKE ALL ON FUNCTION public.student_doc_in_my_branches(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_read_student_doc(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_write_student_doc(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.student_doc_org(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.student_doc_in_my_branches(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_read_student_doc(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_write_student_doc(text, boolean) TO authenticated;

DROP POLICY IF EXISTS student_docs_select ON storage.objects;
DROP POLICY IF EXISTS student_docs_insert ON storage.objects;
DROP POLICY IF EXISTS student_docs_update ON storage.objects;
DROP POLICY IF EXISTS student_docs_delete ON storage.objects;

CREATE POLICY student_docs_select ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'student-documents' AND public.can_read_student_doc(name, owner_id));

CREATE POLICY student_docs_insert ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'student-documents' AND public.can_write_student_doc(name, true));

CREATE POLICY student_docs_update ON storage.objects FOR UPDATE TO authenticated
USING (bucket_id = 'student-documents' AND public.can_write_student_doc(name, false))
WITH CHECK (bucket_id = 'student-documents' AND public.can_write_student_doc(name, false));

CREATE POLICY student_docs_delete ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'student-documents' AND public.can_write_student_doc(name, false));
