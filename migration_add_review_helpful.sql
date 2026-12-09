-- 口コミの「役に立った」件数。会員は公開中の口コミに1件ずつ加算できる。
-- 同じ人の重複はブラウザ側（localStorage）で抑えている。
BEGIN;
ALTER TABLE public.reviews ADD COLUMN IF NOT EXISTS helpful_count integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS reviews_published_helpful ON public.reviews(helpful_count DESC, date DESC, created_at DESC) WHERE status = 'published';

CREATE OR REPLACE FUNCTION public.mark_review_helpful(review_id uuid) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE public.reviews SET helpful_count = helpful_count + 1
  WHERE id = review_id AND status = 'published'
    AND auth.uid() IS NOT NULL AND (auth.jwt()->>'is_anonymous') IS DISTINCT FROM 'true'
  RETURNING helpful_count;
$$;
REVOKE ALL ON FUNCTION public.mark_review_helpful(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_review_helpful(uuid) TO authenticated;
COMMIT;
