import Link from 'next/link';
import FadeIn from '@/components/FadeIn';

const COMMUNITY_IMAGES = [
  { src: '/images/home/community-v2/sado-rice-fields.webp', alt: '佐渡の海と山を望む田園風景' },
  { src: '/images/home/community-v2/harvest-road.webp', alt: '収穫期の田んぼで農作業をする人たち' },
  { src: '/images/home/community-v2/family-rice-field.webp', alt: '佐渡の田んぼを歩く親子' },
  { src: '/images/home/community-v2/wild-berries.webp', alt: '野いちごを摘む親子の手' },
];

// 商品ページで1行ずつ等間隔に並べる文面（SubscriptionCopy と同じ内容）
const SUBSCRIPTION_LINES = [
  'イケベジは佐渡ヶ島と共にこれからも前に進み続けます。',
  'その佐渡の中で、イケベジが生まれ継ないでいく集落が「豊田集落」',
  '定期便は、リーズナブルに安定してお届けする仕組みであると共に、',
  'お客様とイケベジが一緒に歩んでいくための形です。',
  '無意識の日常の一杯のご飯が、着実に日本の農業を変え、',
  'この「豊田集落」を繋いでいく一杯になります。',
];

function SubscriptionCopy() {
  return (
    <>
      <p>
        イケベジは佐渡ヶ島と共にこれからも前に進み続けます。<br />
        その佐渡の中で、イケベジが生まれ継ないでいく集落が「豊田集落」
      </p>
      <p>
        定期便は、リーズナブルに安定してお届けする仕組みであると共に、<br />
        お客様とイケベジが一緒に歩んでいくための形です。
      </p>
      <p>
        無意識の日常の一杯のご飯が、着実に日本の農業を変え、<br />
        この「豊田集落」を繋いでいく一杯になります。
      </p>
    </>
  );
}

function MobileSubscriptionCopy() {
  return (
    <>
      <p>
        <span className="block whitespace-nowrap">イケベジは佐渡ヶ島と共に</span>
        <span className="block whitespace-nowrap">これからも前に進み続けます。</span>
      </p>
      <p>
        <span className="block whitespace-nowrap">その佐渡の中にあり、</span>
        <span className="block whitespace-nowrap">イケベジが生まれ継ないでいく集落が</span>
        <span className="block whitespace-nowrap">「豊田集落」。</span>
      </p>
      <p>
        <span className="block whitespace-nowrap">定期便は</span>
        <span className="block whitespace-nowrap">リーズナブルに安定して</span>
        <span className="block whitespace-nowrap">お届けする仕組みであると共に</span>
      </p>
      <p>
        <span className="block whitespace-nowrap">お客様とイケベジが</span>
        <span className="block whitespace-nowrap">一緒に歩んでいくための形です。</span>
      </p>
      <p>
        <span className="block whitespace-nowrap">日常の一杯のごはんが</span>
        <span className="block whitespace-nowrap">着実に日本の農業を変え</span>
        <span className="block whitespace-nowrap">この豊田集落を繋いでいく</span>
        <span className="block whitespace-nowrap">一杯になります。</span>
      </p>
    </>
  );
}

// 定期便のお茶碗の絵（白背景のJPG。元データが届いたら透過PNGに差し替える）
function SubscriptionBowl({ className = '' }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/images/home/subscription-bowl.jpg" alt="" aria-hidden="true" loading="lazy" className={`block ${className}`} />
  );
}

// fitParent：商品ページ用。親の幅に合わせ、本文の横に写真を並べる。
export default function SubscriptionCTA({ desktopSplit = false, fitParent = false }: { desktopSplit?: boolean; fitParent?: boolean }) {
  return (
    <section className="bg-white pb-32 text-primary md:pb-48">
      <div className="site-shell md:hidden">
        <FadeIn>
          <div className="site-reading-column">
            {desktopSplit && <h2 className="font-serif text-[26px] font-semibold leading-[1.55] tracking-[0.08em] md:text-[42px] lg:text-[50px]">4700人とつくる<br className="md:hidden" />イケベジ定期便</h2>}
            <div className="site-reading-text subscription-reading-text mt-8 space-y-10 font-serif text-gray-600 md:mt-12">
              <MobileSubscriptionCopy />
            </div>
          </div>
        </FadeIn>
        <FadeIn className="mx-2 mt-8 md:mt-12">
          <div className="grid grid-cols-2 overflow-hidden">
            {COMMUNITY_IMAGES.map((image) => (
              <div key={image.src} className="aspect-[3/2] overflow-hidden bg-dim">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={image.src} alt={image.alt} loading="lazy" className="h-full w-full object-cover" />
              </div>
            ))}
          </div>
        </FadeIn>
        {/* スマホ：写真の下に縦書き「イケベジ定期便」とお茶碗の絵を中央に並べる */}
        <FadeIn className="mt-20 flex flex-col items-center">
          <span className="block font-serif text-[15px] leading-none tracking-[0.3em] text-primary [writing-mode:vertical-rl]">イケベジ定期便</span>
          <SubscriptionBowl className="mt-14 w-[150px]" />
        </FadeIn>
        <div className="mx-2 mt-16 text-center">
          <Link href="/collections/rice/yearly?view=lp" className="site-pill-link subscription-pill-link">
            定期便を始める →
          </Link>
        </div>
      </div>

      {desktopSplit ? (
        <div className="site-shell hidden md:block">
          <div className="grid grid-cols-2 items-stretch gap-20 lg:gap-32">
            <div className="flex min-w-0 flex-col justify-center">
              <FadeIn>
                <div className="site-reading-column">
                  <h2 className="font-serif text-[42px] font-semibold leading-[1.55] tracking-[0.08em] lg:text-[50px]">
                    4700人とつくる<br />イケベジ定期便
                  </h2>
                  <div className="site-reading-text subscription-reading-text mt-12 space-y-10 font-serif text-gray-600">
                    <SubscriptionCopy />
                  </div>
                  <SubscriptionBowl className="mx-auto mt-16 w-[180px]" />
                </div>
              </FadeIn>
              <div className="mt-12 flex justify-end">
                <Link href="/collections/rice/yearly?view=lp" className="site-pill-link subscription-pill-link">
                  定期便を始める →
                </Link>
              </div>
            </div>

            <div className="min-h-0 overflow-hidden">
              <FadeIn className="ml-auto grid w-2/3 overflow-hidden">
                {COMMUNITY_IMAGES.map((image) => (
                  <div key={image.src} className="aspect-video overflow-hidden bg-dim">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={image.src} alt={image.alt} loading="lazy" className="h-full w-full object-cover" />
                  </div>
                ))}
              </FadeIn>
            </div>
          </div>
        </div>
      ) : fitParent ? (
        // 商品ページ：見出しを上に置き、左に本文、右に写真2×2とボタンを並べる
        <div className="hidden md:block">
          <FadeIn>
            <p className="font-serif text-xl font-semibold tracking-wider text-primary md:text-2xl">イケベジ定期便</p>
          </FadeIn>
          <div className="mt-10 grid grid-cols-[1fr_40%] gap-x-12 lg:gap-x-16">
            {/* 本文6行を写真の上端から下端まで等間隔に並べる（行間の余白ぶん -my-2） */}
            <FadeIn className="-my-2 h-[calc(100%+1rem)]">
              <div className="site-reading-text subscription-reading-text flex h-full max-w-none! flex-col justify-between gap-2 text-left font-serif text-gray-600">
                {SUBSCRIPTION_LINES.map((line) => <p key={line}>{line}</p>)}
              </div>
            </FadeIn>
            <FadeIn>
              <div className="grid grid-cols-2 overflow-hidden">
                {COMMUNITY_IMAGES.map((image) => (
                  <div key={image.src} className="aspect-[3/2] overflow-hidden bg-dim">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={image.src} alt={image.alt} loading="lazy" className="h-full w-full object-cover" />
                  </div>
                ))}
              </div>
            </FadeIn>
            <div className="col-start-2 mt-10 text-right">
              <Link href="/collections/rice/yearly?view=lp" className="site-pill-link subscription-pill-link">
                定期便を始める →
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="site-shell hidden md:block">
          <div className="grid grid-cols-[280px_1fr] gap-16">
            <FadeIn>
              <p className="font-serif text-xl font-semibold tracking-wider text-primary md:text-2xl">イケベジ定期便</p>
            </FadeIn>
            <FadeIn>
              <div className="site-reading-text subscription-reading-text space-y-10 text-left font-serif text-gray-600">
                <SubscriptionCopy />
              </div>
              <div className="mt-12 text-left">
                <Link href="/collections/rice/yearly?view=lp" className="site-pill-link subscription-pill-link">
                  定期便を始める →
                </Link>
              </div>
            </FadeIn>
          </div>
          <FadeIn className="mt-12">
            <div className="grid grid-cols-2 overflow-hidden">
              {COMMUNITY_IMAGES.map((image) => (
                <div key={image.src} className="aspect-[3/2] overflow-hidden bg-dim">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image.src} alt={image.alt} loading="lazy" className="h-full w-full object-cover" />
                </div>
              ))}
            </div>
          </FadeIn>
        </div>
      )}
    </section>
  );
}
