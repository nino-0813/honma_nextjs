BEGIN;

ALTER TABLE public.customer_referrers
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS linked_customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL;
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS directory_referrer_id uuid REFERENCES public.customer_referrers(id);
CREATE INDEX IF NOT EXISTS customers_directory_referrer_idx ON public.customers(directory_referrer_id);
-- Archived entries keep their identity even if the same name is registered again.
CREATE UNIQUE INDEX IF NOT EXISTS customer_referrers_active_name_key
  ON public.customer_referrers(name_key) WHERE archived_at IS NULL;
ALTER TABLE public.customer_referrers DROP CONSTRAINT IF EXISTS customer_referrers_name_key_key;
REVOKE INSERT ON public.customer_referrers FROM authenticated;
GRANT INSERT(display_name) ON public.customer_referrers TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_referrer_options()
RETURNS TABLE(id uuid, display_name text, customer_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp AS $$
  SELECT r.id, r.display_name,
    coalesce(r.linked_customer_id, CASE WHEN count(c.id) = 1 THEN (array_agg(c.id))[1] END)
  FROM public.customer_referrers r
  LEFT JOIN public.customers c ON regexp_replace(concat(c.last_name, c.first_name), '[[:space:]　]+', '', 'g') = r.name_key
  WHERE public.is_admin() AND r.archived_at IS NULL
  GROUP BY r.id ORDER BY r.display_name, r.id;
$$;

-- Bind a manual selection to the active entry and take the current name under the same lock as a rename.
CREATE OR REPLACE FUNCTION public.set_directory_referrer_name() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.directory_referrer_id IS NOT NULL THEN
    SELECT display_name INTO STRICT NEW.referrer_name FROM public.customer_referrers
      WHERE id = NEW.directory_referrer_id AND archived_at IS NULL FOR SHARE;
  END IF;
  RETURN NEW;
EXCEPTION WHEN NO_DATA_FOUND THEN
  RAISE EXCEPTION 'この紹介者は削除されています。画面を更新してください。' USING ERRCODE='P0002';
END $$;
REVOKE ALL ON FUNCTION public.set_directory_referrer_name() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS set_directory_referrer_name ON public.customers;
CREATE TRIGGER set_directory_referrer_name BEFORE INSERT OR UPDATE OF directory_referrer_id
  ON public.customers FOR EACH ROW EXECUTE FUNCTION public.set_directory_referrer_name();

-- Both changes verify the name the administrator saw. The function never changes the identity used for referral accounting.
CREATE OR REPLACE FUNCTION public.admin_manage_referrer(p_id uuid, p_expected_name text, p_new_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  entry public.customer_referrers%ROWTYPE;
  crm_id uuid;
  corrected text := btrim(regexp_replace(p_new_name, '[[:space:]　]+', ' ', 'g'));
BEGIN
  IF public.is_admin() IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO entry FROM public.customer_referrers WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR entry.archived_at IS NOT NULL OR entry.display_name IS DISTINCT FROM p_expected_name THEN
    RAISE EXCEPTION '紹介者が変更されています。一覧を更新してください。' USING ERRCODE='P0002';
  END IF;
  IF corrected IS NOT NULL AND length(corrected) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION '氏名は1〜100文字で入力してください。' USING ERRCODE='22023';
  END IF;
  IF corrected = entry.display_name THEN RETURN; END IF;

  SELECT o.customer_id INTO crm_id FROM public.admin_referrer_options() o WHERE o.id = entry.id;
  -- Older assignments have only a name or a CRM link. Do not cross an existing, different CRM link.
  UPDATE public.customers c SET directory_referrer_id = entry.id
    WHERE c.directory_referrer_id IS NULL AND (
      (crm_id IS NOT NULL AND c.referred_by_customer_id = crm_id) OR
      (c.referred_by_customer_id IS NULL AND regexp_replace(c.referrer_name, '[[:space:]　]+', '', 'g') = entry.name_key)
    );
  IF corrected IS NULL THEN
    UPDATE public.customer_referrers SET archived_at = now(), linked_customer_id = crm_id WHERE id = entry.id;
  ELSE
    UPDATE public.customer_referrers SET display_name = corrected, linked_customer_id = crm_id WHERE id = entry.id;
    UPDATE public.customers SET referrer_name = corrected WHERE directory_referrer_id = entry.id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.admin_manage_referrer(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_manage_referrer(uuid,text,text) TO authenticated;

COMMIT;
