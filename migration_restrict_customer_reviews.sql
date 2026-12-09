BEGIN;

-- Only payment processing and administrators may confirm a customer payment.
-- The checkout still creates and updates its pending order through the client.
CREATE OR REPLACE FUNCTION public.protect_order_review_eligibility() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_admin() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.payment_status = 'paid' OR NEW.paid_at IS NOT NULL THEN
      RAISE EXCEPTION 'Only payment processing may confirm a payment' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.paid_at IS DISTINCT FROM OLD.paid_at
      OR (NEW.payment_status = 'paid' AND (OLD.payment_status IS DISTINCT FROM 'paid'
          OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
          OR (OLD.order_status = 'cancelled' AND NEW.order_status IS DISTINCT FROM OLD.order_status))) THEN
    RAISE EXCEPTION 'Only payment processing may confirm a payment' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_order_review_eligibility ON public.orders;
CREATE TRIGGER protect_order_review_eligibility BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.protect_order_review_eligibility();

-- Admin privileges used by the order and review policies are provisioned server-side.
CREATE OR REPLACE FUNCTION public.protect_profile_admin_flag() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_admin IS TRUE THEN
      RAISE EXCEPTION 'Only server administration may grant administrator access' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    RAISE EXCEPTION 'Only server administration may change administrator access' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_profile_admin_flag ON public.profiles;
CREATE TRIGGER protect_profile_admin_flag BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_admin_flag();

CREATE OR REPLACE FUNCTION public.can_write_customer_review(customer_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.orders
    WHERE auth_user_id = customer_id AND payment_status = 'paid' AND order_status IS DISTINCT FROM 'cancelled'
  );
$$;
REVOKE ALL ON FUNCTION public.can_write_customer_review(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_write_customer_review(uuid) TO service_role;

ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone can view published reviews" ON public.reviews;
DROP POLICY IF EXISTS "Members can read published reviews" ON public.reviews;
CREATE POLICY "Members can read published reviews" ON public.reviews FOR SELECT TO authenticated
  USING (status = 'published');
DROP POLICY IF EXISTS "Review access requires a member account" ON public.reviews;
CREATE POLICY "Review access requires a member account" ON public.reviews AS RESTRICTIVE FOR ALL TO authenticated
  USING (auth.uid() IS NOT NULL AND (auth.jwt()->>'is_anonymous') IS DISTINCT FROM 'true');
DROP POLICY IF EXISTS "Only admins may directly insert reviews" ON public.reviews;
CREATE POLICY "Only admins may directly insert reviews" ON public.reviews AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());
REVOKE ALL ON public.reviews FROM PUBLIC, anon;
GRANT SELECT ON public.reviews TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_review_helpful(review_id uuid) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE public.reviews SET helpful_count = helpful_count + 1
  WHERE id = review_id AND status = 'published'
    AND auth.uid() IS NOT NULL AND (auth.jwt()->>'is_anonymous') IS DISTINCT FROM 'true'
  RETURNING helpful_count;
$$;
REVOKE ALL ON FUNCTION public.mark_review_helpful(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_review_helpful(uuid) TO authenticated;

UPDATE storage.buckets SET public = false, allowed_mime_types = ARRAY['image/jpeg', 'image/webp']
WHERE id = 'review-images';
DROP POLICY IF EXISTS "Members can download published review photos" ON storage.objects;
CREATE POLICY "Members can download published review photos" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'review-images');
DROP POLICY IF EXISTS "Review photos require access to their review" ON storage.objects;
CREATE POLICY "Review photos require access to their review" ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'review-images' OR (
    auth.uid() IS NOT NULL AND (auth.jwt()->>'is_anonymous') IS DISTINCT FROM 'true' AND (
      public.is_admin() OR EXISTS (
        SELECT 1 FROM public.reviews r, unnest(r.images) AS photo(url)
        WHERE r.status = 'published' AND (
          photo.url = 'review-images/' || storage.objects.name OR
          substring(photo.url FROM '/storage/v1/object/public/review-images/(.+)$') = storage.objects.name
        )
      )
    )
  ));
DROP POLICY IF EXISTS "Guests cannot download review photos" ON storage.objects;
CREATE POLICY "Guests cannot download review photos" ON storage.objects AS RESTRICTIVE FOR SELECT TO anon
  USING (bucket_id <> 'review-images');
DROP POLICY IF EXISTS "Admins can upload review photos" ON storage.objects;
CREATE POLICY "Admins can upload review photos" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'review-images' AND public.is_admin());

COMMIT;
