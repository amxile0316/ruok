/**
 * 平台品牌徽标：有 theSVG 素材的平台使用本地内联 SVG，缺失平台回落为文字徽标。
 * 图标始终紧邻平台文字出现，因此对读屏隐藏，避免重复播报。
 */
import { CirclePlay, Globe, Music2 } from 'lucide-react'
import { BRAND_MARK_SVG } from './brand-mark-data.ts'
import './brand-icon.css'

type Props = {
  readonly id: string
  readonly size?: number
  readonly className?: string
}

export default function BrandIcon({ id, size = 16, className = '' }: Props) {
  const markup = (BRAND_MARK_SVG as Readonly<Record<string, string>>)[id]
  const classes = ['brand-icon', markup ? 'brand-icon--brand' : 'brand-icon--fallback', className].filter(Boolean).join(' ')
  return (
    <span className={classes} style={{ width: size, height: size }} aria-hidden="true">
      {markup ? (
        <span className="brand-icon__mark" dangerouslySetInnerHTML={{ __html: markup }} />
      ) : id === 'douyin' ? (
        <Music2 size={size} strokeWidth={1.8} />
      ) : id === 'shipinhao' ? (
        <CirclePlay size={size} strokeWidth={1.8} />
      ) : (
        <Globe size={size} strokeWidth={1.8} />
      )}
    </span>
  )
}
