BEGIN;
CREATE TABLE IF NOT EXISTS public.review_invitations (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  notified_at timestamptz,
  due_on date GENERATED ALWAYS AS (((notified_at AT TIME ZONE 'Asia/Tokyo')::date) + 7) STORED,
  claimed_at timestamptz,
  sent_at timestamptz,
  provider_id text
);
ALTER TABLE public.review_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.review_invitations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.review_invitations TO service_role;

-- Reserve one invitation per order before sending the shipping notification.
-- A split first payment can belong to several contracts, but is still one order.
CREATE OR REPLACE FUNCTION public.prepare_review_invitation(item uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE o orders; recurring boolean; first_id uuid;
BEGIN
  SELECT i.is_subscription, i.order_id INTO recurring, first_id FROM order_items i WHERE i.id=item;
  SELECT * INTO STRICT o FROM orders WHERE id=first_id;
  IF recurring THEN
    IF o.notes LIKE '[定期請求]%' THEN RETURN false; END IF;
    IF NOT EXISTS (SELECT 1 FROM subscriptions WHERE metadata->>'order_id'=o.id::text) THEN
      IF o.stripe_subscription_id IS NULL THEN RETURN false; END IF;
      SELECT coalesce(s.metadata->>'order_id', (
        SELECT id::text FROM orders WHERE stripe_subscription_id=o.stripe_subscription_id ORDER BY created_at,id LIMIT 1
      ))::uuid INTO first_id FROM subscriptions s WHERE s.stripe_subscription_id=o.stripe_subscription_id;
      IF first_id IS DISTINCT FROM o.id THEN RETURN false; END IF;
    END IF;
  END IF;
  INSERT INTO review_invitations(order_id) VALUES (o.id) ON CONFLICT DO NOTHING;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.claim_review_invitations(batch_size integer) RETURNS TABLE(order_id uuid,email text,name text)
LANGUAGE sql SECURITY INVOKER SET search_path = public, pg_temp AS $$
  WITH due AS (
    SELECT q.order_id FROM review_invitations q JOIN orders o ON o.id=q.order_id
    WHERE q.due_on <= (now() AT TIME ZONE 'Asia/Tokyo')::date AND q.claimed_at IS NULL AND q.sent_at IS NULL
      AND o.email IS NOT NULL AND o.order_status <> 'cancelled'
    ORDER BY q.due_on,q.order_id LIMIT least(greatest(batch_size,1),100) FOR UPDATE OF q SKIP LOCKED
  ), claimed AS (
    UPDATE review_invitations q SET claimed_at=now() FROM due WHERE q.order_id=due.order_id RETURNING q.order_id
  ) SELECT o.id,o.email,concat_ws(' ',o.last_name,o.first_name) FROM claimed JOIN orders o ON o.id=claimed.order_id;
$$;
REVOKE ALL ON FUNCTION public.prepare_review_invitation(uuid), public.claim_review_invitations(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_review_invitation(uuid), public.claim_review_invitations(integer) TO service_role;
COMMIT;
