-- Switch off date-of-birth sign-in (ADR-008, ADR-015).
--
-- Students added before 5 November 2026 got their date of birth (DDMMYY) as their
-- password, with or without the app's PIN suffix. Those who never set their own PIN
-- can still sign in with it. This finds the logins whose stored password still IS the
-- date of birth (checked against the bcrypt hash; no sign-in is attempted) and gives
-- them a random password nobody knows, signs them out, and marks their student rows
-- as "No PIN yet". The library then sends a PIN with Reset PIN.
--
-- Only auth passwords, auth sessions and students.requires_pin_change change. No
-- payments, seats or student details are touched. Owner, staff and super-admin logins
-- are skipped. Safe to run again: a second run finds nothing.
--
-- Run STEP 1 (read-only) first, then STEP 2, then STEP 3.

-- ───────────────────────── STEP 1: preview (read-only) ─────────────────────────
WITH suffix AS (SELECT '_Lx!9aZ*qW2#vP7$Lex26'::text AS s),
candidates AS (
  SELECT DISTINCT st.user_id, st.dob
  FROM public.students st
  WHERE st.user_id IS NOT NULL
    AND st.dob ~ '^[0-9]{6}$'
    AND st.created_at < '2026-11-05'
    AND st.requires_pin_change
),
hashes AS (
  SELECT c.user_id, c.dob,
    CASE WHEN u.encrypted_password ~ '^\$2[by]\$'
         THEN '$2a$' || substr(u.encrypted_password, 5)
         ELSE u.encrypted_password END AS h
  FROM candidates c
  JOIN auth.users u ON u.id = c.user_id
  WHERE u.encrypted_password ~ '^\$2[aby]\$[0-9]{2}\$.{53}$'
),
matched AS (
  SELECT DISTINCT h.user_id
  FROM hashes h, suffix
  WHERE (extensions.crypt(h.dob, h.h) = h.h
         OR extensions.crypt(h.dob || suffix.s, h.h) = h.h)
    AND NOT EXISTS (SELECT 1 FROM public.user_roles r
                    WHERE r.user_id = h.user_id AND r.role IN ('super_admin', 'org_admin'))
    AND NOT EXISTS (SELECT 1 FROM public.staff_profiles sp WHERE sp.user_id = h.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.owner_user_id = h.user_id)
)
SELECT o.company_name AS organisation, l.name AS branch,
       count(*) FILTER (WHERE st.is_active)     AS active_students,
       count(*) FILTER (WHERE NOT st.is_active) AS inactive_students
FROM matched m
JOIN public.students st ON st.user_id = m.user_id
LEFT JOIN public.organizations o ON o.id = st.org_id
LEFT JOIN public.libraries l ON l.id = st.library_id
GROUP BY o.company_name, l.name
ORDER BY o.company_name, l.name;


-- ───────────────────────── STEP 2: switch off ─────────────────────────
BEGIN;

CREATE TEMP TABLE dob_logins ON COMMIT DROP AS
WITH suffix AS (SELECT '_Lx!9aZ*qW2#vP7$Lex26'::text AS s),
candidates AS (
  SELECT DISTINCT st.user_id, st.dob
  FROM public.students st
  WHERE st.user_id IS NOT NULL
    AND st.dob ~ '^[0-9]{6}$'
    AND st.created_at < '2026-11-05'
    AND st.requires_pin_change
),
hashes AS (
  SELECT c.user_id, c.dob,
    CASE WHEN u.encrypted_password ~ '^\$2[by]\$'
         THEN '$2a$' || substr(u.encrypted_password, 5)
         ELSE u.encrypted_password END AS h
  FROM candidates c
  JOIN auth.users u ON u.id = c.user_id
  WHERE u.encrypted_password ~ '^\$2[aby]\$[0-9]{2}\$.{53}$'
)
SELECT DISTINCT h.user_id
FROM hashes h, suffix
WHERE (extensions.crypt(h.dob, h.h) = h.h
       OR extensions.crypt(h.dob || suffix.s, h.h) = h.h)
  AND NOT EXISTS (SELECT 1 FROM public.user_roles r
                  WHERE r.user_id = h.user_id AND r.role IN ('super_admin', 'org_admin'))
  AND NOT EXISTS (SELECT 1 FROM public.staff_profiles sp WHERE sp.user_id = h.user_id)
  AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.owner_user_id = h.user_id);

-- A random password nobody knows (a fresh one per login).
UPDATE auth.users u
SET encrypted_password = extensions.crypt(
      encode(extensions.gen_random_bytes(24), 'hex'), extensions.gen_salt('bf', 10)),
    updated_at = now()
FROM dob_logins d
WHERE u.id = d.user_id;

-- Sign them out everywhere (anyone who got in with the date of birth loses access).
DELETE FROM auth.sessions s USING dob_logins d WHERE s.user_id = d.user_id;

-- Show "No PIN yet" to their library and ask for a new PIN at the next sign-in.
UPDATE public.students st
SET requires_pin_change = true
FROM dob_logins d
WHERE st.user_id = d.user_id AND st.requires_pin_change = false;

SELECT count(*) AS logins_switched_off FROM dob_logins;

COMMIT;


-- ───────────────────────── STEP 3: check (read-only) ─────────────────────────
-- Should return 0 (owner, staff and super-admin logins are not counted, as in step 2).
WITH suffix AS (SELECT '_Lx!9aZ*qW2#vP7$Lex26'::text AS s),
hashes AS (
  SELECT st.dob,
    CASE WHEN u.encrypted_password ~ '^\$2[by]\$'
         THEN '$2a$' || substr(u.encrypted_password, 5)
         ELSE u.encrypted_password END AS h
  FROM public.students st
  JOIN auth.users u ON u.id = st.user_id
  WHERE st.dob ~ '^[0-9]{6}$'
    AND st.created_at < '2026-11-05'
    AND u.encrypted_password ~ '^\$2[aby]\$[0-9]{2}\$.{53}$'
    AND NOT EXISTS (SELECT 1 FROM public.user_roles r
                    WHERE r.user_id = u.id AND r.role IN ('super_admin', 'org_admin'))
    AND NOT EXISTS (SELECT 1 FROM public.staff_profiles sp WHERE sp.user_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.owner_user_id = u.id)
)
SELECT count(*) AS logins_still_opening_with_dob
FROM hashes, suffix
WHERE extensions.crypt(dob, h) = h OR extensions.crypt(dob || suffix.s, h) = h;
