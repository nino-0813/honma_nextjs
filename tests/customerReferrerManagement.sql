-- Run in an empty disposable database only.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql AS $$
  SELECT current_setting('app.test_admin', true) = 'yes';
$$;
CREATE TABLE public.customers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), last_name text, first_name text,
  referred_by_customer_id uuid REFERENCES public.customers, referrer_name text);
GRANT SELECT ON public.customers TO authenticated;
\ir ../migration_add_customer_referrers.sql
INSERT INTO public.customer_referrers(display_name) VALUES ('Old Name'), ('Other');
INSERT INTO public.customers(last_name, first_name) VALUES ('Old','Name'), ('Unrelated','Person');
INSERT INTO public.customers(last_name,referrer_name) VALUES ('ByName','Old　Name');
INSERT INTO public.customers(last_name,referrer_name,referred_by_customer_id)
  SELECT 'ById',NULL,id FROM public.customers WHERE last_name='Old';
INSERT INTO public.customers(last_name,referrer_name,referred_by_customer_id)
  SELECT 'Different','Old Name',id FROM public.customers WHERE last_name='Unrelated';
\ir ../migration_manage_customer_referrers.sql
\ir ../migration_manage_customer_referrers.sql
SET ROLE authenticated;
SET app.test_admin='yes';
SELECT id AS entry FROM public.admin_referrer_options() WHERE display_name='Old Name' \gset
SELECT public.admin_manage_referrer(:'entry','Old Name',' Corrected　 Name ');
DO $$
BEGIN
  IF (SELECT count(*) FROM customers WHERE referrer_name='Corrected Name' AND directory_referrer_id IS NOT NULL) <> 2
    OR (SELECT directory_referrer_id IS NOT NULL FROM customers WHERE last_name='Different')
    OR (SELECT customer_id FROM admin_referrer_options() WHERE display_name='Corrected Name') IS DISTINCT FROM
       (SELECT id FROM customers WHERE last_name='Old') THEN RAISE EXCEPTION 'Incorrect propagation or CRM identity'; END IF;
  BEGIN
    PERFORM admin_manage_referrer(id,'Corrected Name','Other') FROM admin_referrer_options() WHERE display_name='Corrected Name';
    RAISE EXCEPTION 'Accepted a duplicate';
  EXCEPTION WHEN unique_violation THEN NULL; END;
END $$;
SELECT public.admin_manage_referrer(:'entry','Corrected Name',NULL);
INSERT INTO public.customer_referrers(display_name) VALUES('Corrected Name');
DO $$
BEGIN
  IF (SELECT count(*) FROM admin_referrer_options() WHERE display_name='Corrected Name') <> 1 OR EXISTS
    (SELECT 1 FROM customers c JOIN admin_referrer_options() o ON c.directory_referrer_id=o.id WHERE c.last_name='ByName')
    THEN RAISE EXCEPTION 'Archived history reassigned'; END IF;
END $$;
SET app.test_admin='no';
DO $$ BEGIN
  BEGIN
    PERFORM admin_manage_referrer(gen_random_uuid(),'Other',NULL);
    RAISE EXCEPTION 'Non-admin allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  BEGIN
    INSERT INTO customers(last_name,directory_referrer_id)
      SELECT 'Stale',id FROM customer_referrers WHERE archived_at IS NOT NULL;
    RAISE EXCEPTION 'Archived assignment accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  IF has_function_privilege('anon','admin_manage_referrer(uuid,text,text)','EXECUTE') THEN RAISE EXCEPTION 'Anonymous mutation'; END IF;
END $$;
