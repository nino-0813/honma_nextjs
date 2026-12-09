import CustomerReviews from '@/components/CustomerReviews';

export const metadata = { title: 'お客様のレビュー' };
export default function ReviewsPage() {
  return <main className="bg-white"><div className="mx-auto max-w-5xl px-5 pb-20 pt-28 sm:px-8"><CustomerReviews /></div></main>;
}
