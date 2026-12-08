import { varieties } from './kgInventory';

export const riceReviewCategories = [varieties.koshihikari, varieties.kamenoo, varieties.nikomaru] as const;
export const reviewCategories = [...riceReviewCategories, 'その他'] as const;
export type ReviewCategory = typeof reviewCategories[number];
export function isReviewCategory(value: unknown): value is ReviewCategory {
  return reviewCategories.some(category => category === value);
}

export function productReviewCategory(product: { title: string; subcategory?: string; subcategories?: string[] }): ReviewCategory {
  const tags = [product.subcategory, ...(product.subcategories || [])];
  const entries = Object.entries(varieties);
  const matches = entries.filter(([key, label]) => tags.includes(key) || tags.includes(label));
  if (matches.length === 1) return matches[0][1];
  const named = entries.filter(([, label]) => product.title.includes(label));
  return named.length === 1 ? named[0][1] : 'その他';
}

export function reviewFields(name: unknown, category: unknown, message: unknown) {
  if (!isReviewCategory(category)) throw new Error('カテゴリーを選んでください。');
  if (typeof message !== 'string' || !message.trim()) throw new Error('メッセージを入力してください。');
  return { name: typeof name === 'string' && name.trim() ? name.trim() : '匿名', category, comment: message.trim() };
}
