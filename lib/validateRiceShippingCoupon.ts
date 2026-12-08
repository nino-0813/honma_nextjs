import { riceShippingQuote } from './riceShippingCoupon';

export async function validateRiceShippingCoupon(db: any, body: any) {
  const input = body.shipping_coupon;
  if (!input) return;
  if (!db || !Array.isArray(body.items) || !body.items.length) throw new Error('クーポンの適用条件を確認できません。');
  const ids = [...new Set(body.items.map((item: any) => item.product_id))];
  const [lookup, products, links, methods] = await Promise.all([
    db.rpc('get_coupon_by_code', { p_code: input.code }),
    db.from('products').select('id,title,handle,category,categories,price,variants_config,is_free_shipping').in('id', ids),
    db.from('product_shipping_methods').select('product_id,shipping_method_id').in('product_id', ids),
    db.from('shipping_methods').select('*')
  ]);
  if ([lookup, products, links, methods].some(result => result.error)) throw new Error('クーポンの適用条件を取得できません。');
  const coupon = lookup.data?.[0];
  const now = Date.now();
  if (!coupon?.is_active || coupon.discount_type !== 'free_shipping' || Date.parse(coupon.starts_at) > now ||
      Date.parse(coupon.ends_at) < now || (coupon.usage_limit != null && coupon.usage_count >= coupon.usage_limit))
    throw new Error('この送料無料クーポンは現在ご利用いただけません。');
  if (coupon.once_per_user) {
    const user = body.auth_access_token && await db.auth.getUser(body.auth_access_token);
    if (!user?.data?.user) throw new Error('このクーポンを使うにはログインしてください。');
    const used = await db.from('orders').select('id').eq('auth_user_id', user.data.user.id)
      .eq('coupon_id', coupon.id).eq('payment_status', 'paid').limit(1);
    if (used.error || used.data?.length) throw new Error('クーポンの利用履歴を確認してください。');
  }
  let allowed: string[] | null = null;
  if (!coupon.applies_to_all) {
    const matches = await db.from('coupon_products').select('product_id').eq('coupon_id', coupon.id);
    if (matches.error) throw new Error('クーポンの対象商品を確認できません。');
    allowed = matches.data.map((row: any) => row.product_id);
  }
  const byProduct = new Map<string, any>(products.data.map((p: any) => [p.id, p]));
  let subtotal = 0;
  const lines = body.items.map((item: any) => {
    const product = byProduct.get(item.product_id);
    if (!product || item.purchase_type !== 'one_time' || !Number.isSafeInteger(item.quantity) || item.quantity < 1)
      throw new Error('対象商品と購入方法を確認してください。');
    let price = Number(product.price);
    if (product.handle === 'start-set') {
      // validateStartSetBenefit verifies this first-purchase price and shipping exemption.
      price = item.unit_price;
    } else {
      for (const group of product.variants_config || []) {
        const optionId = item.selected_options?.[group.id];
        const option = optionId ? group.options?.find((o: any) => o.id === optionId) : group.options?.[0];
        if (optionId && !option) throw new Error('商品の選択内容を確認してください。');
        price += Number(option?.priceAdjustment || 0);
      }
    }
    if (price !== item.unit_price) throw new Error('商品価格が変更されています。カートをご確認ください。');
    subtotal += price * item.quantity;
    return { product_id: product.id, product, title: product.title, quantity: item.quantity, purchaseType: item.purchase_type,
      free: product.handle === 'start-set' ? Boolean(item.free_shipping) : Boolean(product.is_free_shipping) };
  });
  const methodIds: Record<string, string[]> = {};
  for (const row of links.data) (methodIds[row.product_id] ||= []).push(row.shipping_method_id);
  const { shipping, discount } = riceShippingQuote(lines, allowed, methodIds, methods.data, input.prefecture, input.method);
  if (subtotal < (coupon.min_order_amount || 0) || input.discount !== discount ||
      body.amount !== subtotal + shipping - discount || Number(body.metadata?.shippingCost) !== shipping)
    throw new Error('送料またはクーポンの金額が変わりました。注文内容を確認してください。');
}
