BEGIN;

CREATE TABLE IF NOT EXISTS public.customer_referrers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  name_key text GENERATED ALWAYS AS (regexp_replace(display_name, '[[:space:]　]+', '', 'g')) STORED UNIQUE,
  CHECK (name_key <> '')
);
ALTER TABLE public.customer_referrers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_referrers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.customer_referrers TO authenticated;
DROP POLICY IF EXISTS admin_read_referrers ON public.customer_referrers;
CREATE POLICY admin_read_referrers ON public.customer_referrers FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS admin_add_referrers ON public.customer_referrers;
CREATE POLICY admin_add_referrers ON public.customer_referrers FOR INSERT TO authenticated WITH CHECK (public.is_admin());

-- Keep an existing CRM relationship when possible. Only resolve a name to a customer when the match is unique.
CREATE OR REPLACE FUNCTION public.admin_referrer_options()
RETURNS TABLE(id uuid, display_name text, customer_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT r.id, r.display_name, CASE WHEN count(c.id) = 1 THEN (array_agg(c.id))[1] END
  FROM customer_referrers r
  LEFT JOIN customers c ON regexp_replace(concat(c.last_name, c.first_name), '[[:space:]　]+', '', 'g') = r.name_key
  WHERE public.is_admin()
  GROUP BY r.id, r.display_name
  ORDER BY r.display_name, r.id;
$$;
REVOKE ALL ON FUNCTION public.admin_referrer_options() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_referrer_options() TO authenticated;
COMMIT;
