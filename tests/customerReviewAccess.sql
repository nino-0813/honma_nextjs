-- Run only inside an empty disposable PostgreSQL database.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA auth, storage TO anon, authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
  SELECT nullif(current_setting('test.user_id', true), '')::uuid
$$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('is_anonymous', current_setting('test.anonymous', true) = 'true')
$$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY, is_admin boolean DEFAULT false);
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin)
$$;
CREATE TABLE public.orders(
  id integer GENERATED ALWAYS AS IDENTITY, auth_user_id uuid, payment_status text DEFAULT 'pending',
  paid_at timestamptz, order_status text DEFAULT 'pending'
);
CREATE TABLE public.reviews(
  id uuid PRIMARY KEY, status text, images text[], date date, created_at timestamptz
);
CREATE TABLE storage.buckets(id text PRIMARY KEY, public boolean, allowed_mime_types text[]);
CREATE TABLE storage.objects(bucket_id text, name text);
GRANT ALL ON public.reviews, public.profiles, public.orders, storage.objects TO anon, authenticated, service_role;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view published reviews" ON public.reviews FOR SELECT USING (status = 'published');
CREATE POLICY "Admins can manage all reviews" ON public.reviews FOR ALL USING (public.is_admin());
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Existing storage policy" ON storage.objects FOR SELECT USING (true);

INSERT INTO public.profiles VALUES
  ('00000000-0000-4000-8000-000000000001', false), ('00000000-0000-4000-8000-000000000009', true);
INSERT INTO public.orders(auth_user_id, payment_status, order_status) VALUES
  ('00000000-0000-4000-8000-000000000001', 'paid', 'processing'),
  ('00000000-0000-4000-8000-000000000002', 'pending', 'pending'),
  ('00000000-0000-4000-8000-000000000003', 'paid', 'cancelled'),
  ('00000000-0000-4000-8000-000000000004', 'refunded', 'cancelled');
INSERT INTO public.reviews VALUES
  ('10000000-0000-4000-8000-000000000001', 'published',
    ARRAY['review-images/photo.jpg', 'https://example.invalid/storage/v1/object/public/review-images/legacy.jpg'],
    current_date, now()),
  ('10000000-0000-4000-8000-000000000002', 'draft', ARRAY['review-images/draft.jpg'], current_date, now());
INSERT INTO storage.buckets VALUES ('review-images', true, ARRAY['image/jpeg']);
INSERT INTO storage.objects VALUES
  ('review-images', 'photo.jpg'), ('review-images', 'draft.jpg'), ('review-images', 'legacy.jpg'),
  ('product-images', 'product.jpg');

\ir ../migration_add_review_helpful.sql
\ir ../migration_restrict_customer_reviews.sql
\ir ../migration_restrict_customer_reviews.sql

DO $$
BEGIN
  IF (SELECT public FROM storage.buckets WHERE id = 'review-images') THEN RAISE EXCEPTION 'Public bucket'; END IF;
  IF has_table_privilege('anon', 'public.reviews', 'SELECT') THEN RAISE EXCEPTION 'Guest review access'; END IF;
  IF has_function_privilege('anon', 'public.mark_review_helpful(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'Guest vote access'; END IF;
  IF has_function_privilege('authenticated', 'public.can_write_customer_review(uuid)', 'EXECUTE') THEN RAISE EXCEPTION 'Purchase history lookup exposed'; END IF;
END $$;

SET ROLE anon;
DO $$
BEGIN
  IF (SELECT array_agg(name) FROM storage.objects) IS DISTINCT FROM ARRAY['product.jpg'] THEN RAISE EXCEPTION 'Guest storage policy'; END IF;
END $$;
RESET ROLE;

SET ROLE service_role;
DO $$
BEGIN
  IF NOT public.can_write_customer_review('00000000-0000-4000-8000-000000000001')
     OR public.can_write_customer_review('00000000-0000-4000-8000-000000000002')
     OR public.can_write_customer_review('00000000-0000-4000-8000-000000000003')
     OR public.can_write_customer_review('00000000-0000-4000-8000-000000000004')
     OR public.can_write_customer_review('00000000-0000-4000-8000-000000000005')
  THEN RAISE EXCEPTION 'Purchase eligibility'; END IF;
END $$;
RESET ROLE;

SET ROLE authenticated;
SET test.user_id = '00000000-0000-4000-8000-000000000001';
SET test.anonymous = 'true';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.reviews) OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'review-images')
    OR public.mark_review_helpful('10000000-0000-4000-8000-000000000001') IS NOT NULL
  THEN RAISE EXCEPTION 'Anonymous session accessed a review'; END IF;
END $$;

SET test.anonymous = 'false';
DO $$
BEGIN
  IF (SELECT count(*) FROM public.reviews) <> 1
    OR (SELECT count(*) FROM storage.objects WHERE bucket_id = 'review-images') <> 2
    OR public.mark_review_helpful('10000000-0000-4000-8000-000000000001') IS DISTINCT FROM 1
  THEN RAISE EXCEPTION 'Member access'; END IF;
  BEGIN
    INSERT INTO public.reviews VALUES ('10000000-0000-4000-8000-000000000003', 'published', '{}');
    RAISE EXCEPTION 'Direct review insert accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO public.orders(auth_user_id) VALUES ('00000000-0000-4000-8000-000000000001');
  UPDATE public.orders SET order_status = 'pending' WHERE id = 5;
  BEGIN
    UPDATE public.orders SET payment_status = 'paid' WHERE id = 5;
    RAISE EXCEPTION 'Untrusted payment update accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.orders(auth_user_id, payment_status)
      VALUES ('00000000-0000-4000-8000-000000000001', 'paid');
    RAISE EXCEPTION 'Untrusted paid order accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.profiles SET is_admin = true WHERE id = auth.uid();
    RAISE EXCEPTION 'Untrusted administrator change accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SET test.user_id = '00000000-0000-4000-8000-000000000009';
DO $$
BEGIN
  IF (SELECT count(*) FROM public.reviews) <> 2 OR
    (SELECT count(*) FROM storage.objects WHERE bucket_id = 'review-images') <> 3
  THEN RAISE EXCEPTION 'Admin access'; END IF;
  UPDATE public.orders SET payment_status = 'paid', paid_at = now() WHERE id = 5;
END $$;
