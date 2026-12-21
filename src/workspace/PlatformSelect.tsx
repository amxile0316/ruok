/**
 * 平台下拉选择：原生 select 的 option 无法放图标，这里用按钮 + 浮层列表统一展示平台品牌徽标。
 * 浮层通过 portal 挂到 body，避免被面板的 overflow 裁切；键盘操作与原生 select 保持一致。
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Layers } from 'lucide-react'
import BrandIcon from './BrandIcon'
import './platform-select.css'

export type PlatformSelectOption = {
  readonly value: string
  readonly label: string
  /** 不传时按 value / label 自动匹配平台图标；传 null 表示不显示图标。 */
  readonly iconId?: string | null
}

type Props = {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly options: readonly PlatformSelectOption[]
  readonly ariaLabel?: string
  readonly disabled?: boolean
  readonly className?: string
}

const ICON_BY_NAME: Record<string, string> = {
  xiaohongshu: 'xiaohongshu',
  '小红书': 'xiaohongshu',
  douyin: 'douyin',
  '抖音': 'douyin',
  bilibili: 'bilibili',
  'B 站': 'bilibili',
  'B站': 'bilibili',
  shipinhao: 'shipinhao',
  '视频号': 'shipinhao',
  wechat: 'wechat',
  '微信/企微': 'wechat',
  youtube: 'youtube',
  'YouTube': 'youtube',
  x: 'x',
  'X': 'x',
  other: 'other',
  '其他': 'other',
  all: 'all',
  '全部平台': 'all',
}

function iconIdOf(option: PlatformSelectOption | undefined) {
  if (!option) return null
  if (option.iconId !== undefined) return option.iconId
  return ICON_BY_NAME[option.value] ?? ICON_BY_NAME[option.label] ?? option.value
}

function PlatformMark({ id, size = 15 }: { readonly id: string | null; readonly size?: number }) {
  if (!id) return <span className="platform-select__icon-slot" aria-hidden="true" />
  if (id === 'all') {
    return (
      <span className="brand-icon brand-icon--fallback" style={{ width: size, height: size }} aria-hidden="true">
        <Layers size={size} strokeWidth={1.8} />
      </span>
    )
  }
  return <BrandIcon id={id} size={size} />
}

export default function PlatformSelect({ value, onChange, options, ariaLabel, disabled = false, className = '' }: Props) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const selectedIndex = Math.max(0, options.findIndex(option => option.value === value))
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(selectedIndex)
  const [menuPosition, setMenuPosition] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null)
  const selected = options[selectedIndex]

  const placeMenu = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const width = Math.min(Math.max(rect.width, 176), Math.max(120, window.innerWidth - 16))
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8))
    const estimatedHeight = Math.min(options.length * 36 + 12, 300)
    const spaceBelow = window.innerHeight - rect.bottom
    const spaceAbove = rect.top
    const openUp = spaceBelow < Math.min(estimatedHeight, 200) && spaceAbove > spaceBelow
    const available = Math.max(120, (openUp ? spaceAbove : spaceBelow) - 12)
    setMenuPosition(openUp
      ? { left, width, bottom: window.innerHeight - rect.top + 4, maxHeight: Math.min(300, available) }
      : { left, width, top: rect.bottom + 4, maxHeight: Math.min(300, available) })
  }, [options.length])

  useLayoutEffect(() => {
    if (!open) return
    placeMenu()
    const reposition = () => placeMenu()
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, placeMenu])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open])

  useEffect(() => {
    if (!open) return
    document.getElementById(`${uid}-opt-${activeIndex}`)?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex, uid])

  const commit = (index: number) => {
    const option = options[index]
    if (option && option.value !== value) onChange(option.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const openMenu = () => {
    if (disabled) return
    setActiveIndex(selectedIndex)
    setOpen(true)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setActiveIndex(selectedIndex)
        setOpen(true)
        return
      }
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex(index => (index + delta + options.length) % options.length)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open) commit(activeIndex)
      else openMenu()
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
    } else if (event.key === 'Home' && open) {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === 'End' && open) {
      event.preventDefault()
      setActiveIndex(options.length - 1)
    } else if (event.key === 'Tab' && open) {
      setOpen(false)
    }
  }

  return (
    <div className={['platform-select', className].filter(Boolean).join(' ')}>
      <button
        ref={triggerRef}
        type="button"
        className="platform-select__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${uid}-menu` : undefined}
        aria-activedescendant={open ? `${uid}-opt-${activeIndex}` : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => { if (open) setOpen(false); else openMenu() }}
        onKeyDown={onKeyDown}
      >
        <span className="platform-select__value">
          <PlatformMark id={iconIdOf(selected)} />
          <span className="platform-select__label">{selected?.label ?? ''}</span>
        </span>
        <ChevronDown size={14} className="platform-select__chevron" aria-hidden="true" />
      </button>
      {open && menuPosition && createPortal(
        <div
          ref={menuRef}
          id={`${uid}-menu`}
          className="platform-select__menu"
          role="listbox"
          aria-label={ariaLabel}
          style={{ left: menuPosition.left, top: menuPosition.top, bottom: menuPosition.bottom, width: menuPosition.width, maxHeight: menuPosition.maxHeight }}
        >
          {options.map((option, index) => (
            <button
              key={option.value || '__all__'}
              id={`${uid}-opt-${index}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={option.value === value}
              className="platform-select__option"
              onPointerDown={event => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => commit(index)}
            >
              <PlatformMark id={iconIdOf(option)} />
              <span className="platform-select__label">{option.label}</span>
              <Check size={13} className="platform-select__check" aria-hidden="true" />
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}
