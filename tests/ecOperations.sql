-- Run only inside an empty disposable PostgreSQL database.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA storage;
CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, allowed_mime_types text[]);
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE TABLE reviews(id uuid PRIMARY KEY, product_name text, rating decimal NOT NULL, date date NOT NULL,
  created_at timestamptz DEFAULT now(), status text DEFAULT 'published');
CREATE TABLE coupons(id uuid PRIMARY KEY, discount_type text);
CREATE TABLE orders(id uuid PRIMARY KEY, email text, first_name text, last_name text, notes text,
  stripe_subscription_id text, subscription_shipping_date date, order_status text DEFAULT 'shipped', created_at timestamptz);
CREATE TABLE order_items(id uuid PRIMARY KEY, order_id uuid, is_subscription boolean);
CREATE TABLE subscriptions(stripe_subscription_id text, metadata jsonb);
INSERT INTO reviews VALUES ('00000000-0000-4000-8000-000000000001','亀の尾',4,current_date);
\ir ../migration_add_customer_reviews.sql
\ir ../migration_add_review_invitations.sql
\ir ../migration_add_free_shipping_coupon.sql
INSERT INTO orders(id,email,created_at,stripe_subscription_id) SELECT md5(n::text)::uuid,'test@example.invalid',now()+n*interval '1 day',
  CASE WHEN n IN (3,4) THEN 'sub' ELSE NULL END FROM generate_series(1,4) n;
INSERT INTO order_items SELECT id,id,stripe_subscription_id IS NOT NULL FROM orders;
INSERT INTO subscriptions VALUES ('sub', '{}'::jsonb);
DO $$
BEGIN
  IF (SELECT category FROM reviews LIMIT 1) <> '亀の尾' THEN RAISE EXCEPTION 'Legacy review migration'; END IF;
  INSERT INTO reviews(id, category) VALUES (gen_random_uuid(),'その他');
  PERFORM delete_selected_reviews(ARRAY['00000000-0000-4000-8000-000000000001'::uuid]);
  IF (SELECT count(*) FROM reviews) <> 1 THEN RAISE EXCEPTION 'Bulk delete selection'; END IF;
  IF has_function_privilege('anon','delete_selected_reviews(uuid[])','EXECUTE') THEN RAISE EXCEPTION 'Anonymous delete'; END IF;
  IF NOT prepare_review_invitation(md5('1')::uuid) OR NOT prepare_review_invitation(md5('1')::uuid)
    OR NOT prepare_review_invitation(md5('2')::uuid) OR NOT prepare_review_invitation(md5('3')::uuid)
    OR prepare_review_invitation(md5('4')::uuid) THEN RAISE EXCEPTION 'Review invitation eligibility'; END IF;
  IF (SELECT count(*) FROM review_invitations) <> 3 THEN RAISE EXCEPTION 'Duplicate invitation'; END IF;
  UPDATE review_invitations SET notified_at=now()-interval '7 days' WHERE order_id=md5('1')::uuid;
  UPDATE review_invitations SET notified_at=now()-interval '6 days' WHERE order_id=md5('2')::uuid;
  IF (SELECT count(*) FROM claim_review_invitations(5)) <> 1 OR EXISTS (SELECT 1 FROM claim_review_invitations(5))
    THEN RAISE EXCEPTION 'Invitation timing or duplicate claim'; END IF;
  INSERT INTO coupons VALUES (gen_random_uuid(),'free_shipping');
  UPDATE orders SET coupon_discount_type='free_shipping' WHERE id=md5('1')::uuid;
  IF (SELECT count(*) FROM orders WHERE coupon_discount_type='free_shipping') <> 1 THEN
    RAISE EXCEPTION 'Order shipping discount snapshot';
  END IF;
END $$;
