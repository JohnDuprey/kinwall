// The holiday shop on a kid's Rewards (Rewards.tsx): rewards marked holiday, in their own section
// while the countdown is on, under a strip of the countdown's wrapping paper in the kid's color with
// a gold ribbon, named after the countdown. The cards are the ordinary reward cards.
import { useId, type ReactNode } from 'react'
import { Paper } from './GiftArt.tsx'
import type { HolidayShop } from './countdown.ts'
import type { Member } from './types.ts'
import { formatDate, t } from './i18n.ts'

export default function HolidayShopSection({ shop, member, children }: { shop: HolidayShop; member: Member; children: ReactNode }) {
  const p = `shop${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const titleId = `${p}-title`
  const ref = (name: string) => `url(#${p}-${name})` // an SVG paint server of this banner's own
  return (
    <section className="holiday-shop" aria-labelledby={titleId} style={{ ['--m' as string]: member.color }}>
      <div className="holiday-shop-banner">
        <svg className="holiday-shop-paper" aria-hidden="true">
          <defs>
            <Paper id={`${p}-paper`} wrap={shop.style} />
            <linearGradient id={`${p}-satin`} x1="0" y1="0" x2="0" y2="1">
              {['#c97d0e', '#ffcf45', '#fff4c2', '#ffcf45', '#c97d0e'].map((c, i) => <stop key={i} offset={[0, 0.3, 0.5, 0.7, 1][i]} stopColor={c} />)}
            </linearGradient>
          </defs>
          <rect width="100%" height="100%" fill={ref('paper')} />
          <rect y="50%" width="100%" height="20" transform="translate(0 -10)" fill={ref('satin')} />
        </svg>
        <div className="holiday-shop-label">
          <span className="holiday-shop-icon" aria-hidden="true">🎁</span>
          <span className="holiday-shop-text">
            <h3 id={titleId}>{t('{title} shop', { title: shop.title })}</h3>
            {shop.until && <span className="snap-meta">{t('Special rewards for your countdown points · here until {date}', { date: formatDate(new Date(`${shop.until}T12:00:00`), { month: 'short', day: 'numeric' }) })}</span>}
          </span>
        </div>
      </div>
      <ul className="sticker-packs holiday-shop-items">{children}</ul>
    </section>
  )
}
