BEGIN;
ALTER TABLE public.reviews ADD COLUMN IF NOT EXISTS category text;
UPDATE public.reviews SET category = CASE
  WHEN product_name LIKE '%コシヒカリ%' THEN 'コシヒカリ'
  WHEN product_name LIKE '%亀の尾%' THEN '亀の尾'
  WHEN product_name LIKE '%にこまる%' THEN 'にこまる'
  ELSE 'その他' END WHERE category IS NULL;
ALTER TABLE public.reviews ALTER COLUMN category SET DEFAULT 'その他',
  ALTER COLUMN category SET NOT NULL, ALTER COLUMN rating DROP NOT NULL,
  ALTER COLUMN date SET DEFAULT ((now() AT TIME ZONE 'Asia/Tokyo')::date);
ALTER TABLE public.reviews DROP CONSTRAINT IF EXISTS reviews_category_check;
ALTER TABLE public.reviews ADD CONSTRAINT reviews_category_check
  CHECK (category IN ('コシヒカリ','亀の尾','にこまる','その他'));
CREATE INDEX IF NOT EXISTS reviews_published_category_date ON public.reviews(category, date DESC, created_at DESC) WHERE status = 'published';
INSERT INTO storage.buckets(id, name, public, allowed_mime_types)
  VALUES ('review-images', 'review-images', true, ARRAY['image/jpeg']) ON CONFLICT (id) DO NOTHING;
CREATE OR REPLACE FUNCTION public.delete_selected_reviews(review_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Administrator required'; END IF;
  DELETE FROM public.reviews WHERE id = ANY(review_ids);
END $$;
REVOKE ALL ON FUNCTION public.delete_selected_reviews(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_selected_reviews(uuid[]) TO authenticated;
COMMIT;
