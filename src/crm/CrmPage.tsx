import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ChartNoAxesCombined, ListTodo, MessageSquare, Tag, Upload, Users } from 'lucide-react'
import CrmCustomersTab from './CrmCustomersTab.tsx'
import CrmImportTab from './CrmImportTab.tsx'
import CrmTasksTab from './CrmTasksTab.tsx'
import CrmTemplatesTab from './CrmTemplatesTab.tsx'
import CrmInsightsTab from './CrmInsightsTab.tsx'
import CrmRulesTab from './CrmRulesTab.tsx'
import { loadCrmState, saveCrmState } from './storage.ts'
import { fetchCrmModelStatus, type CrmModelStatus } from './crm-client.ts'
import type { CrmState } from './model.ts'
import type { CrmFlash, CrmMutate } from './crm-format.ts'
import './crm.css'

const AI_SOURCE_KEY = 'ruok.crm.ai-connection.v1'

const loadAiSource = (): string => {
  try { return window.localStorage.getItem(AI_SOURCE_KEY) ?? '' } catch { return '' }
}
const saveAiSource = (connectionId: string) => {
  try {
    if (connectionId) window.localStorage.setItem(AI_SOURCE_KEY, connectionId)
    else window.localStorage.removeItem(AI_SOURCE_KEY)
  } catch { /* 存不下只影响下次默认选择 */ }
}

type TabId = 'customers' | 'import' | 'tasks' | 'templates' | 'insights' | 'rules'

const TABS: readonly { id: TabId; label: string; icon: typeof Users }[] = [
  { id: 'customers', label: '客户池', icon: Users },
  { id: 'import', label: '导入线索', icon: Upload },
  { id: 'tasks', label: '跟进任务', icon: ListTodo },
  { id: 'templates', label: '话术库', icon: MessageSquare },
  { id: 'insights', label: '来源与漏斗', icon: ChartNoAxesCombined },
  { id: 'rules', label: '标签规则', icon: Tag },
]

export default function CrmPage() {
  const [initial] = useState(() => loadCrmState())
  const [state, setState] = useState<CrmState>(initial.state)
  const [loadError] = useState(initial.ok ? '' : initial.error ?? '')
  const [saveWarning, setSaveWarning] = useState('')
  const [tab, setTab] = useState<TabId>('customers')
  const [selectedId, setSelectedId] = useState('')
  const [notice, setNotice] = useState('')
  const [modelStatus, setModelStatus] = useState<CrmModelStatus | null>(null)
  const [aiConnectionId, setAiConnectionId] = useState(() => loadAiSource())
  const initialRef = useRef(state)
  const timer = useRef<number | undefined>(undefined)

  const flash: CrmFlash = useCallback((message: string) => {
    setNotice(message)
    if (timer.current !== undefined) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNotice(''), 2400)
  }, [])

  useEffect(() => () => {
    if (timer.current !== undefined) window.clearTimeout(timer.current)
  }, [])

  const mutate: CrmMutate = useCallback(updater => {
    setState(current => ({ ...updater(current), updatedAt: Date.now() }))
  }, [])

  useEffect(() => {
    // 首次挂载不写回：读取失败时保留原始坏数据，等用户真正修改后再保存。
    if (state === initialRef.current) return
    const ok = saveCrmState(state)
    setSaveWarning(ok ? '' : '保存失败：本机存储不可用或空间不足，本次修改可能丢失')
  }, [state])

  useEffect(() => {
    let alive = true
    void fetchCrmModelStatus().then(status => {
      if (!alive) return
      setModelStatus(status)
      const candidates = status.candidates ?? []
      if (!candidates.length) return
      const saved = loadAiSource()
      const picked = candidates.some(item => item.connectionId === saved) ? saved : candidates[0].connectionId
      setAiConnectionId(picked)
      saveAiSource(picked)
    })
    return () => { alive = false }
  }, [])

  const changeAiConnection = (connectionId: string) => {
    setAiConnectionId(connectionId)
    saveAiSource(connectionId)
  }

  const openTaskCount = state.tasks.filter(task => !task.done).length
  const badgeOf = (id: TabId): number | null => {
    if (id === 'customers') return state.customers.length
    if (id === 'tasks') return openTaskCount
    return null
  }

  return (
    <div className="crm-page">
      <header className="crm-head">
        <div>
          <p className="crm-kicker">客户运营 · 本地私域</p>
          <h1>客户运营</h1>
          <p className="crm-lede">
            把 B 站、小红书、视频号、抖音等公域评论、私信和线索统一收进本机客户池：自动打标签、归类、生成客户画像，匹配话术库与 AI 回复建议。
            数据只存本机，回复由你确认后复制到平台人工发送，不做自动群发或违规导流。
          </p>
        </div>
        <Link to="/analytics" className="crm-ghost">看运营分析</Link>
      </header>

      {notice && <p className="crm-notice" role="status">{notice}</p>}
      {loadError && <p className="crm-error crm-banner" role="alert">{loadError}</p>}
      {saveWarning && <p className="crm-error crm-banner" role="alert">{saveWarning}</p>}

      <nav className="crm-tabs" aria-label="客户运营功能">
        {TABS.map(item => {
          const Icon = item.icon
          const badge = badgeOf(item.id)
          return (
            <button
              key={item.id}
              type="button"
              className="crm-tab"
              aria-pressed={tab === item.id}
              onClick={() => setTab(item.id)}
            >
              <Icon size={15} />{item.label}
              {badge !== null && badge > 0 && <span className="crm-tab__count">{badge}</span>}
            </button>
          )
        })}
      </nav>

      {tab === 'customers' && (
        <CrmCustomersTab
          state={state}
          mutate={mutate}
          flash={flash}
          selectedId={selectedId}
          setSelectedId={setSelectedId}
          modelStatus={modelStatus}
          aiConnectionId={aiConnectionId}
          onAiConnectionChange={changeAiConnection}
        />
      )}
      {tab === 'import' && <CrmImportTab state={state} mutate={mutate} flash={flash} />}
      {tab === 'tasks' && <CrmTasksTab state={state} mutate={mutate} flash={flash} selectedId={selectedId} />}
      {tab === 'templates' && <CrmTemplatesTab state={state} mutate={mutate} flash={flash} />}
      {tab === 'insights' && <CrmInsightsTab state={state} />}
      {tab === 'rules' && <CrmRulesTab state={state} mutate={mutate} flash={flash} />}
    </div>
  )
}
