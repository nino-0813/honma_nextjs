export const PRODUCT_CATEGORIES = [
  { id: 'お米', name: 'お米', subcategories: [
    { value: 'コシヒカリ', label: 'コシヒカリ' },
    { value: '亀の尾', label: '亀の尾' },
    { value: 'にこまる', label: 'にこまる' },
    { value: '年間契約', label: '年間契約' },
    { value: 'スタートセット', label: 'お試しセット' },
  ] },
  { id: '原木しいたけ', name: '原木しいたけ', subcategories: [] },
  { id: 'Crescentmoon', name: 'Crescentmoon', subcategories: [] },
  { id: 'ワケあり', name: 'ワケあり', subcategories: [] },
  { id: 'チケット', name: 'チケット', subcategories: [] },
  { id: 'その他', name: 'その他', subcategories: [] },
];

export interface CatalogCategories {
  handle?: string | null;
  category?: string | null;
  categories?: string[] | null;
}

export function catalogCategories(product: CatalogCategories | null | undefined): string[] {
  if (!product) return [];
  if (product.handle === 'sadonko-donko') return ['原木しいたけ'];
  const raw = product.categories?.length ? product.categories : product.category ? [product.category] : [];
  return [...new Set(raw.map(value => value === '訳あり' ? 'ワケあり' : value))];
}

export const UNKNOWN_ORDER_CATEGORY = 'カテゴリー未確認';
export function matchesOrderCategories(items: { product_id?: string | null }[], selected: string[], catalog: Map<string, CatalogCategories>) {
  if (!selected.length) return true;
  if (!items.length) return selected.includes(UNKNOWN_ORDER_CATEGORY);
  return items.some(item => {
    const categories = catalogCategories(catalog.get(item.product_id || '')).filter(id => PRODUCT_CATEGORIES.some(category => category.id === id));
    return categories.length ? categories.some(id => selected.includes(id)) : selected.includes(UNKNOWN_ORDER_CATEGORY);
  });
}
