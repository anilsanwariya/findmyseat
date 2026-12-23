-- Log a payment and move the due date in one transaction.
--
-- Before this, the app inserted the payment and then updated the booking in two
-- separate calls. Two people logging for the same student at once could both
-- start from the same due date (two payments, one month credited); a dropped
-- connection could leave a payment without its due-date change; and staff
-- allowed to collect payments but not to manage bookings had their due-date
-- update silently refused.
--
-- log_payment locks the booking, refuses if its due date is no longer the one
-- the caller saw, then writes both rows. The caller picks the payment id, so a
-- retry after a lost response returns the payment already saved instead of
-- logging it twice. Nothing here changes existing rows.
CREATE OR REPLACE FUNCTION public.log_payment(
  p_payment_id uuid,
  p_allocation_id uuid,
  p_expected_due date,
  p_amount numeric,
  p_method public.payment_method,
  p_transaction_reference text,
  p_reference_note text,
  p_covers_until date,
  p_is_partial boolean,
  p_receipt_url text,
  p_payment_date date,
  p_today date
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  a public.allocations%ROWTYPE;
  existing public.payments%ROWTYPE;
  staff_id uuid;
  new_due date;
  new_status public.allocation_status;
  today date := coalesce(p_today, current_date);
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in again.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO a FROM public.allocations WHERE id = p_allocation_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This booking no longer exists.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (
    public.is_org_admin(uid, a.org_id)
    AND public.staff_lib_ok(uid, a.library_id)
    AND public.staff_perm_ok(uid, 'collect_payments')
  ) THEN
    RAISE EXCEPTION 'You don''t have permission to collect payments for this branch.'
      USING ERRCODE = '42501';
  END IF;

  -- A retry of a payment that was already saved: report it, change nothing.
  SELECT * INTO existing FROM public.payments WHERE id = p_payment_id;
  IF FOUND THEN
    IF existing.allocation_id IS DISTINCT FROM p_allocation_id THEN
      RAISE EXCEPTION 'Payment id already used.' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object(
      'id', existing.id, 'duplicate', true,
      'next_due_date', a.next_due_date, 'status', a.status
    );
  END IF;

  IF NOT a.is_active THEN
    RAISE EXCEPTION 'This booking has ended. Reopen the student to log a payment.'
      USING ERRCODE = 'P0001';
  END IF;
  IF a.next_due_date IS DISTINCT FROM p_expected_due THEN
    RAISE EXCEPTION 'stale_due_date' USING ERRCODE = '40001',
      DETAIL = 'The due date changed since the form was opened.';
  END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'Amount cannot be negative.' USING ERRCODE = '22023';
  END IF;
  IF p_covers_until IS NULL THEN
    RAISE EXCEPTION 'Please set the new due date.' USING ERRCODE = '22023';
  END IF;

  SELECT sp.id INTO staff_id FROM public.staff_profiles sp WHERE sp.user_id = uid;

  INSERT INTO public.payments (
    id, org_id, library_id, student_id, allocation_id, amount_paid, method,
    transaction_reference, reference_note, covers_until, is_partial,
    collected_by_staff_id, receipt_url, payment_date
  ) VALUES (
    p_payment_id, a.org_id, a.library_id, a.student_id, a.id, p_amount, p_method,
    nullif(btrim(p_transaction_reference), ''), nullif(btrim(p_reference_note), ''),
    p_covers_until, coalesce(p_is_partial, false),
    staff_id, p_receipt_url, coalesce(p_payment_date, today)
  );

  -- Part payments never move the due date (src/lib/payments.ts).
  new_due := CASE WHEN coalesce(p_is_partial, false) THEN a.next_due_date ELSE p_covers_until END;
  new_status := CASE
    WHEN new_due IS NOT NULL AND new_due < today THEN 'overdue'
    WHEN coalesce(p_is_partial, false) THEN 'pending'
    ELSE 'paid'
  END;
  UPDATE public.allocations SET next_due_date = new_due, status = new_status WHERE id = a.id;

  RETURN jsonb_build_object(
    'id', p_payment_id, 'duplicate', false, 'next_due_date', new_due, 'status', new_status
  );
END $$;

REVOKE ALL ON FUNCTION public.log_payment(
  uuid, uuid, date, numeric, public.payment_method, text, text, date, boolean, text, date, date
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_payment(
  uuid, uuid, date, numeric, public.payment_method, text, text, date, boolean, text, date, date
) TO authenticated;

-- Amounts are never negative. NOT VALID leaves any existing rows untouched.
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_amount_not_negative;
ALTER TABLE public.payments ADD CONSTRAINT payments_amount_not_negative
  CHECK (amount_paid >= 0) NOT VALID;
