BEGIN;
ALTER TABLE public.coupons DROP CONSTRAINT IF EXISTS coupons_discount_type_check;
ALTER TABLE public.coupons ADD CONSTRAINT coupons_discount_type_check
  CHECK (discount_type IN ('percentage','fixed','other','free_shipping'));
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS coupon_discount_type text;
COMMIT;
