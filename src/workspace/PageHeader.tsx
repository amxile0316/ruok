import type { ReactNode } from 'react'
import { Link } from 'react-router'

type PageHeaderProps = {
  kicker: string
  title: string
  lede?: ReactNode
  sublede?: ReactNode
  actions?: ReactNode
  wide?: boolean
}

/** 内容型页面共用页头：统一标签、标题、说明、辅助说明与右侧操作区的间距和响应式行为。 */
export function PageHeader({ kicker, title, lede, sublede, actions, wide = false }: PageHeaderProps) {
  return (
    <header className={wide ? 'rk-page-head rk-page-head--wide' : 'rk-page-head'}>
      <div className="rk-page-head__copy">
        <p className="rk-page-head__kicker">{kicker}</p>
        <h1>{title}</h1>
        {lede && <p className="rk-page-head__lede">{lede}</p>}
        {sublede && <p className="rk-page-head__sublede">{sublede}</p>}
      </div>
      {actions && <div className="rk-page-head__actions">{actions}</div>}
    </header>
  )
}

export function PageHeaderLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="rk-page-head__ghost">{children}</Link>
}
