import CustomerReviews from '@/components/CustomerReviews';

export const metadata = { title: 'お客様のレビュー' };
export default function ReviewsPage() {
  return <main className="mx-auto max-w-3xl px-5 pb-16 pt-28"><CustomerReviews /></main>;
}
