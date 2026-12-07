// Keep this list in sync with the card brands in the store's JPY Stripe Payment Element.
const acceptedCards = [
  { icon: 'visa', name: 'Visa' },
  { icon: 'jcb', name: 'JCB' },
  { icon: 'mastercard', name: 'Mastercard' },
  { icon: 'amex', name: 'American Express' },
  { icon: 'diners', name: 'Diners Club' },
  { icon: 'discover', name: 'Discover' },
];

export default function AcceptedCards({ className = '' }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 ${className}`}>
      <span className="text-xs tracking-normal text-gray-600">ご利用可能なカード</span>
      <ul aria-label="対応カードブランド" className="grid w-full max-w-72 grid-cols-6 gap-1">
        {acceptedCards.map(({ icon, name }) => (
          <li key={icon}>
            <img
              src={`/images/payment/${icon}.svg`}
              alt={name}
              title={name}
              width={45}
              height={29}
              className="block h-auto w-full rounded border border-gray-200 bg-white"
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
