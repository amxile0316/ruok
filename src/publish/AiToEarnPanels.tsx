import {useCallback, useEffect, useMemo, useState} from 'react'
import type {ContentDraft, AiToEarnSubmission} from '@/operations/model.ts'
import {confirmPublication, recordAiToEarnSubmission} from '@/operations/model.ts'
import type {OperationsCommitResult, OperationsUpdater} from '@/operations/useOperations.ts'
import {loadDailyCollectConfigs, saveDailyCollectConfig, type CollectPlatformId} from '@/analytics/daily-collect.ts'
import {
  RUOK_TO_AITOEARN_PLATFORM,
  aiPlatformName,
  loadAiToEarnAccounts,
  loadAiToEarnSettings,
  refreshAiToEarnStatus,
  saveAiToEarnSettings,
  submitAiToEarnPublish,
  testAiToEarn,
  type AiToEarnAccount,
  type AiToEarnPresetId,
  type AiToEarnSettingsView,
  type AiToEarnStatusResponse,
  type AiToEarnTask,
  type AiToEarnTestResult,
} from './aitoearn-client.ts'

type Commit = (updater: OperationsUpdater) => OperationsCommitResult
type Notify = (message: string) => void

const STATUS_LABELS: Record<number, string> = {
  [-1]: '发布失败',
  0: '等待发布',
  1: '已发布',
  2: '发布中',
  3: '等待更新',
  4: '更新中',
  5: '更新失败',
  6: '排队中',
  7: '平台已定时',
  8: '等待用户操作',
  9: '已取消',
}

const statusText = (status: number | null | undefined) =>
  status === null || status === undefined ? '状态未知' : STATUS_LABELS[status] ?? `状态 ${status}`

const errorText = (failure: unknown) => failure instanceof Error ? failure.message : String(failure)

const COLLECTABLE: readonly string[] = ['bilibili', 'x', 'douyin', 'xiaohongshu', 'youtube']

function ensureDailyCollectTarget(platform: string, workLink: string) {
  if (!COLLECTABLE.includes(platform)) return false
  try {
    const id = platform as CollectPlatformId
    const existing = loadDailyCollectConfigs().find(item => item.platform === id)
    const lines = (existing?.targets ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    if (lines.includes(workLink)) return false
    saveDailyCollectConfig({platform: id, targets: [...lines, workLink].join('\n'), uid: existing?.uid ?? ''})
    return true
  } catch { return false }
}

function localInput(value?: string) {
  const date = value ? new Date(value) : new Date()
  if (!Number.isFinite(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function isoFromLocal(value: string, label: string) {
  const date = new Date(value)
  if (!value || !Number.isFinite(date.getTime())) throw new Error(`${label}无效`)
  return date.toISOString()
}

function submittedAtFrom(status: AiToEarnStatusResponse) {
  const stamp = status.publishTime ? Date.parse(status.publishTime) : Number.NaN
  return Number.isFinite(stamp) ? new Date(stamp).toISOString() : new Date().toISOString()
}

function mapTasks(tasks: AiToEarnTask[]) {
  return tasks.map(task => ({
    id: task.id,
    ...(task.platform ? {platform: task.platform} : {}),
    ...(task.accountId ? {accountId: task.accountId} : {}),
    ...(task.status !== undefined ? {status: task.status} : {}),
    ...(task.workLink ? {workLink: task.workLink} : {}),
    ...(task.platformWorkId ? {platformWorkId: task.platformWorkId} : {}),
    ...(task.errorMsg ? {errorMsg: task.errorMsg} : {}),
  }))
}

export function useAiToEarn() {
  const [settings, setSettings] = useState<AiToEarnSettingsView | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<AiToEarnTestResult | null>(null)
  const [error, setError] = useState('')
  const [accounts, setAccounts] = useState<AiToEarnAccount[]>([])
  const [accountsSource, setAccountsSource] = useState<'mcp' | 'rest' | ''>('')
  const [accountsError, setAccountsError] = useState('')
  const [loadingAccounts, setLoadingAccounts] = useState(false)

  const loadAccounts = useCallback(async () => {
    setLoadingAccounts(true)
    setAccountsError('')
    try {
      const result = await loadAiToEarnAccounts()
      setAccounts(result.accounts)
      setAccountsSource(result.source)
    } catch (failure) {
      setAccounts([])
      setAccountsSource('')
      setAccountsError(errorText(failure))
    } finally {
      setLoadingAccounts(false)
    }
  }, [])

  const runTest = useCallback(async () => {
    setTesting(true)
    setError('')
    try {
      const result = await testAiToEarn()
      setTestResult(result)
      void loadAccounts()
      return result
    } catch (failure) {
      setTestResult(null)
      setError(errorText(failure))
      return null
    } finally {
      setTesting(false)
    }
  }, [loadAccounts])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const view = await loadAiToEarnSettings()
        if (!alive) return
        setSettings(view)
        setLoading(false)
        if (view.configured) void runTest()
      } catch (failure) {
        if (!alive) return
        setError(errorText(failure))
        setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [runTest])

  const save = useCallback(async (input: {preset: AiToEarnPresetId; endpoint?: string; apiKey?: string; clearApiKey?: boolean}) => {
    setSaving(true)
    setError('')
    setTestResult(null)
    try {
      const view = await saveAiToEarnSettings(input)
      setSettings(view)
      if (view.configured) {
        await runTest()
      } else {
        setAccounts([])
        setAccountsSource('')
        setAccountsError('')
      }
      return view
    } catch (failure) {
      setError(errorText(failure))
      throw failure
    } finally {
      setSaving(false)
    }
  }, [runTest])

  return {
    settings, loading, saving, testing, testResult, error,
    accounts, accountsSource, accountsError, loadingAccounts,
    save, runTest, loadAccounts,
  }
}

export type AiToEarnState = ReturnType<typeof useAiToEarn>

const CAPABILITY_LABELS: Array<[keyof AiToEarnTestResult['capabilities'], string]> = [
  ['platforms', '平台列表'],
  ['accounts', '账号列表'],
  ['publish', '创建发布'],
  ['publishNow', '立即发布'],
  ['publishRecord', '发布记录'],
  ['works', '作品列表'],
  ['analytics', '作品数据'],
]

export function AiToEarnConnectionPanel({ai, notify}: {ai: AiToEarnState; notify: Notify}) {
  const [preset, setPreset] = useState<AiToEarnPresetId>('local')
  const [endpoint, setEndpoint] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [formError, setFormError] = useState('')

  useEffect(() => {
    if (!ai.settings) return
    setPreset(ai.settings.preset)
    setEndpoint(ai.settings.endpoint)
    setApiKey('')
  }, [ai.settings?.preset, ai.settings?.endpoint])

  const selectedPreset = ai.settings?.presets.find(item => item.id === preset)
  const presetEndpoint = selectedPreset?.endpoint ?? ''
  const configured = Boolean(ai.settings?.configured)

  const save = async () => {
    setFormError('')
    try {
      const view = await ai.save({
        preset,
        ...(preset === 'custom' ? {endpoint} : {}),
        ...(apiKey.trim() ? {apiKey: apiKey.trim()} : {}),
      })
      setApiKey('')
      notify?.(view.configured ? 'AiToEarn 配置已保存，正在验证连接' : 'AiToEarn 配置已保存；请填写 API Key 后再测试连接')
    } catch (failure) {
      setFormError(errorText(failure))
    }
  }

  const clearKey = async () => {
    setFormError('')
    try {
      await ai.save({preset, ...(preset === 'custom' ? {endpoint} : {}), clearApiKey: true})
      notify?.('已清除 AiToEarn API Key')
    } catch (failure) {
      setFormError(errorText(failure))
    }
  }

  const capabilities = ai.testResult?.capabilities
  const effectiveError = formError || ai.error

  return (
    <section className="publish-panel publish-aitoearn" aria-label="AiToEarn 连接配置">
      <div className="publish-panel-head">
        <div>
          <h2>AiToEarn 直连（可选）</h2>
          <p>通过 MCP 把已审核内容发到 AiToEarn 已绑定的账号，并回写发布结果。API Key 由 Windows DPAPI 加密保存，不写日志、不回传界面；不连接时本地流程完全不变。</p>
        </div>
        <span>{configured ? '已配置' : '未配置'}</span>
      </div>
      <div className="publish-aitoearn__form">
        <label className="publish-field">
          <span>接入位置</span>
          <select value={preset} disabled={ai.saving} onChange={event => {
            const next = event.target.value as AiToEarnPresetId
            setPreset(next)
            const item = ai.settings?.presets.find(row => row.id === next)
            if (item?.endpoint) setEndpoint(item.endpoint)
            else if (next === 'custom' && !endpoint) setEndpoint(ai.settings?.endpoint ?? '')
          }}>
            {(ai.settings?.presets ?? [
              {id: 'local', label: '本地自部署（Docker）', endpoint: ''},
              {id: 'cn', label: 'AiToEarn 中国站', endpoint: ''},
              {id: 'ai', label: 'AiToEarn 国际站', endpoint: ''},
              {id: 'custom', label: '自定义 MCP 地址', endpoint: ''},
            ]).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label className="publish-field">
          <span>MCP 地址</span>
          <input
            value={preset === 'custom' ? endpoint : presetEndpoint || ai.settings?.endpoint || ''}
            disabled={preset !== 'custom' || ai.saving}
            onChange={event => setEndpoint(event.target.value)}
            placeholder="http://127.0.0.1:8080/api/unified/mcp"
            spellCheck={false}
          />
        </label>
        <label className="publish-field">
          <span>API Key {ai.settings?.hasApiKey ? '（已保存，留空则保持不变）' : ''}</span>
          <input
            type="password"
            value={apiKey}
            disabled={ai.saving}
            onChange={event => setApiKey(event.target.value)}
            placeholder={ai.settings?.hasApiKey ? '••••••••（不显示已保存密钥）' : '在 AiToEarn Web 设置里创建 AI Key'}
            autoComplete="off"
          />
        </label>
      </div>
      <div className="publish-exports">
        <button type="button" className="publish-btn publish-btn--primary" disabled={ai.saving || ai.loading} onClick={() => { void save() }}>
          {ai.saving ? '正在保存并测试…' : '保存配置'}
        </button>
        <button type="button" className="publish-btn" disabled={!configured || ai.testing || ai.saving || ai.loading} onClick={() => { void ai.runTest() }}>
          {ai.testing ? '正在测试…' : '测试连接'}
        </button>
        {ai.settings?.hasApiKey && (
          <button type="button" className="publish-btn publish-btn--danger" disabled={ai.saving} onClick={() => { void clearKey() }}>
            清除 API Key
          </button>
        )}
      </div>
      {ai.loading && <p className="publish-hint">正在读取 AiToEarn 配置…</p>}
      {effectiveError && <p className="publish-error" role="alert">{effectiveError}</p>}
      {ai.testResult && (
        <div className="publish-aitoearn__status">
          <p className="publish-notice" role="status">{ai.testResult.message} · {ai.testResult.endpoint}</p>
          <div className="publish-aitoearn__caps" aria-label="AiToEarn MCP 能力">
            {CAPABILITY_LABELS.map(([key, label]) => (
              <span key={key} className={`publish-aitoearn__cap ${capabilities?.[key] ? 'publish-aitoearn__cap--on' : ''}`}>
                {label}{capabilities?.[key] ? '可用' : '未提供'}
              </span>
            ))}
          </div>
          {capabilities && !capabilities.publish && (
            <p className="publish-hint">当前 MCP 没有发现发布工具，只能读取状态；请确认接入的是支持发布的 unified MCP。</p>
          )}
          {!capabilities?.publishNow && capabilities?.publish && (
            <p className="publish-hint">当前 MCP 没有立即发布工具，发布时会走定时任务；可在 AiToEarn 后台确认。</p>
          )}
          <p className="publish-hint">
            {ai.loadingAccounts
              ? '正在读取 AiToEarn 账号…'
              : ai.accountsError
                ? `账号列表读取失败：${ai.accountsError}`
                : `已读取 ${ai.accounts.length} 个 AiToEarn 账号${ai.accountsSource ? `（来源：${ai.accountsSource === 'mcp' ? 'MCP' : 'REST 辅助接口'}）` : ''}`}
          </p>
        </div>
      )}
    </section>
  )
}

export function AiToEarnPublishPanel({draft, ai, commit, notify, dirty}: {
  draft: ContentDraft
  ai: AiToEarnState
  commit: Commit
  notify: Notify
  dirty: boolean
}) {
  const aiPlatform = RUOK_TO_AITOEARN_PLATFORM[draft.platform]
  const platformAccounts = useMemo(() => ai.accounts.filter(account => account.platform === aiPlatform), [ai.accounts, aiPlatform])
  const [accountId, setAccountId] = useState('')
  const [manualAccountId, setManualAccountId] = useState('')
  const [mode, setMode] = useState<'now' | 'schedule'>('now')
  const [scheduleAt, setScheduleAt] = useState(() => localInput(new Date(Date.now() + 3_600_000).toISOString()))
  const [optionText, setOptionText] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [localError, setLocalError] = useState('')
  const [statusNote, setStatusNote] = useState('')

  useEffect(() => {
    setAccountId('')
    setManualAccountId('')
    setMode('now')
    setScheduleAt(localInput(new Date(Date.now() + 3_600_000).toISOString()))
    setOptionText('')
    setConfirmed(false)
    setBusy(false)
    setLocalError('')
    setStatusNote('')
  }, [draft.id])

  useEffect(() => {
    if (platformAccounts.length > 0) {
      if (!platformAccounts.some(account => account.id === accountId)) setAccountId(platformAccounts[0].id)
    } else if (accountId) {
      setAccountId('')
    }
  }, [platformAccounts, accountId])

  const testCapabilities = ai.testResult?.capabilities
  const connected = Boolean(ai.settings?.configured && testCapabilities)
  const effectiveAccountId = manualAccountId.trim() || accountId
  const submission = draft.aitoearn

  const reconcileStatus = async (flowId: string, base: Omit<AiToEarnSubmission, 'updatedAt'>, silent: boolean) => {
    try {
      const status = await refreshAiToEarnStatus(flowId)
      const common = {
        ...base,
        flowId,
        status: status.status,
        statusLabel: status.statusLabel,
        ...(status.workLink ? {workLink: status.workLink} : {}),
        ...(status.platformWorkId ? {platformWorkId: status.platformWorkId} : {}),
        ...(status.error ? {error: status.error} : {}),
      }
      if (status.status === 1) {
        let workId = ''
        const result = commit(state => {
          const recorded = recordAiToEarnSubmission(state, draft.id, {...common, error: undefined})
          const published = confirmPublication(recorded, draft.id, {
            confirmed: true,
            publishedAt: submittedAtFrom(status),
            ...(status.workLink ? {externalUrl: status.workLink} : {}),
            ...(status.platformWorkId ? {platformWorkId: status.platformWorkId} : {}),
            source: 'aitoearn',
          })
          workId = published.work.id
          return published.state
        })
        if (!result.ok) {
          if (!silent) setLocalError(result.error.message || '回写 AiToEarn 发布结果失败')
          return false
        }
        const dailyAdded = status.workLink ? ensureDailyCollectTarget(draft.platform, status.workLink) : false
        const message = `AiToEarn 已发布，已回写作品 ${workId}${status.platformWorkId ? `（平台作品 ${status.platformWorkId}）` : ''}${dailyAdded ? '，并已把作品链接加入每日采集目标' : ''}`
        setStatusNote(message)
        notify(message)
        return true
      }
      const result = commit(state => recordAiToEarnSubmission(state, draft.id, common))
      if (!result.ok) {
        if (!silent) setLocalError(result.error.message || '更新 AiToEarn 状态失败')
        return false
      }
      if (!silent) {
        if (status.error) setLocalError(`AiToEarn：${status.statusLabel}（${status.error}）`)
        const message = `AiToEarn 状态已刷新：${status.statusLabel}`
        setStatusNote(message)
        notify(message)
      }
      return true
    } catch (failure) {
      if (!silent) setLocalError(errorText(failure))
      return false
    }
  }

  const submit = async () => {
    if (busy) return
    setBusy(true)
    setLocalError('')
    setStatusNote('')
    notify('')
    try {
      if (!effectiveAccountId) throw new Error('请选择 AiToEarn 账号，或手动填写账号 ID')
      if (dirty) throw new Error('请先保存修改，再通过 AiToEarn 发布')
      let option: Record<string, unknown> | undefined
      if (optionText.trim()) {
        let parsed: unknown
        try { parsed = JSON.parse(optionText) } catch { throw new Error('平台选项不是有效的 JSON') }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('平台选项必须是 JSON 对象')
        if (Object.keys(parsed as Record<string, unknown>).length) option = parsed as Record<string, unknown>
      }
      const publishAtIso = mode === 'schedule' ? isoFromLocal(scheduleAt, '定时发布时间') : undefined
      const response = await submitAiToEarnPublish({
        draftId: draft.id,
        platform: draft.platform,
        accountId: effectiveAccountId,
        title: draft.title,
        body: draft.body,
        tags: draft.tags,
        hook: draft.hook,
        ...(draft.video?.path ? {videoPath: draft.video.path} : {}),
        ...(draft.cover?.path ? {coverPath: draft.cover.path} : {}),
        immediate: mode === 'now',
        ...(publishAtIso ? {publishAt: publishAtIso} : {}),
        ...(option ? {option} : {}),
      })
      const submittedAt = new Date().toISOString()
      const firstStatus = response.tasks[0]?.status
      const base: Omit<AiToEarnSubmission, 'updatedAt'> = {
        flowId: response.flowId,
        status: firstStatus ?? null,
        statusLabel: firstStatus !== undefined ? statusText(firstStatus) : response.immediate ? '已提交，等待发布' : '已创建定时任务',
        tasks: mapTasks(response.tasks),
        submittedAt,
      }
      const result = commit(state => recordAiToEarnSubmission(state, draft.id, base))
      if (!result.ok && !result.committed) return
      setConfirmed(false)
      const warning = response.warnings?.length ? `；${response.warnings.join('；')}` : ''
      setStatusNote(`已提交到 AiToEarn（flowId ${response.flowId}）${response.immediate ? '，已请求立即发布' : `，计划 ${new Date(publishAtIso ?? submittedAt).toLocaleString('zh-CN')}`}${warning}`)
      notify('已提交到 AiToEarn；正在核对发布状态')
      // 插件类平台可能在创建 flow 时就已发布，提交后立即核对一次；失败不覆盖已提交结果。
      await reconcileStatus(response.flowId, base, true)
    } catch (failure) {
      setLocalError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  const refresh = async () => {
    if (!submission || busy) return
    setBusy(true)
    setLocalError('')
    try {
      const {updatedAt: _updatedAt, ...base} = submission
      await reconcileStatus(submission.flowId, base, false)
    } finally {
      setBusy(false)
    }
  }

  if (!connected && !submission) {
    return (
      <section className="publish-subsection publish-aitoearn-publish">
        <h3>AiToEarn 自动发布（可选）</h3>
        <p className="publish-hint">还没有完成 AiToEarn 连接。可在发布中心顶部填写本地/云端地址与 API Key 并测试连接；不连接时继续使用「我已在平台发布」人工确认。</p>
      </section>
    )
  }

  if (submission) {
    return (
      <section className="publish-subsection publish-aitoearn-publish">
        <h3>AiToEarn 发布记录</h3>
        <p className="publish-hint">
          发布流：<code>{submission.flowId}</code> · 状态：<b>{submission.statusLabel}</b> · 提交 {new Date(submission.submittedAt).toLocaleString('zh-CN')}
        </p>
        {submission.workLink && <p className="publish-hint">作品链接：<a href={submission.workLink} target="_blank" rel="noreferrer">{submission.workLink}</a></p>}
        {submission.platformWorkId && <p className="publish-hint">平台作品 ID：{submission.platformWorkId}</p>}
        {submission.error && <p className="publish-error" role="alert">AiToEarn：{submission.error}</p>}
        {localError && <p className="publish-error" role="alert">{localError}</p>}
        {statusNote && <p className="publish-notice" role="status">{statusNote}</p>}
        <div className="publish-exports">
          <button type="button" className="publish-btn publish-btn--primary" disabled={busy} onClick={() => { void refresh() }}>
            {busy ? '正在查询…' : '刷新 AiToEarn 状态'}
          </button>
        </div>
        <p className="publish-hint">状态来自 AiToEarn 发布记录查询；变为「已发布」后会自动回写平台作品 ID、创建作品记录，并把作品链接加入每日采集目标。</p>
        {connected && (
          <details className="publish-aitoearn__advanced">
            <summary>重新提交一条新的发布流</summary>
            <p className="publish-hint">仅在需要重试或重新排期时使用；会生成新的 flowId，不会修改上面的记录。</p>
            <PublishForm
              draft={draft} ai={ai} aiPlatform={aiPlatform} platformAccounts={platformAccounts}
              accountId={accountId} setAccountId={setAccountId}
              manualAccountId={manualAccountId} setManualAccountId={setManualAccountId}
              mode={mode} setMode={setMode}
              scheduleAt={scheduleAt} setScheduleAt={setScheduleAt}
              optionText={optionText} setOptionText={setOptionText}
              confirmed={confirmed} setConfirmed={setConfirmed}
              dirty={dirty} busy={busy} submit={submit}
            />
          </details>
        )}
      </section>
    )
  }

  return (
    <section className="publish-subsection publish-aitoearn-publish">
      <h3>AiToEarn 自动发布（可选）</h3>
      {!connected ? (
        <p className="publish-hint">AiToEarn 已保存配置，但连接还没有测试通过；请到顶部点「测试连接」。</p>
      ) : (
        <>
          {!testCapabilities?.publish && (
            <p className="publish-error" role="alert">当前 AiToEarn MCP 没有提供发布工具，无法自动发布；请检查接入端点或升级 AiToEarn。</p>
          )}
          <PublishForm
            draft={draft} ai={ai} aiPlatform={aiPlatform} platformAccounts={platformAccounts}
            accountId={accountId} setAccountId={setAccountId}
            manualAccountId={manualAccountId} setManualAccountId={setManualAccountId}
            mode={mode} setMode={setMode}
            scheduleAt={scheduleAt} setScheduleAt={setScheduleAt}
            optionText={optionText} setOptionText={setOptionText}
            confirmed={confirmed} setConfirmed={setConfirmed}
            dirty={dirty} busy={busy} submit={submit}
          />
          {localError && <p className="publish-error" role="alert">{localError}</p>}
          {statusNote && <p className="publish-notice" role="status">{statusNote}</p>}
        </>
      )}
    </section>
  )
}

function PublishForm({
  draft, ai, aiPlatform, platformAccounts, accountId, setAccountId, manualAccountId, setManualAccountId,
  mode, setMode, scheduleAt, setScheduleAt, optionText, setOptionText, confirmed, setConfirmed, dirty, busy, submit,
}: {
  draft: ContentDraft
  ai: AiToEarnState
  aiPlatform: string
  platformAccounts: AiToEarnAccount[]
  accountId: string
  setAccountId: (value: string) => void
  manualAccountId: string
  setManualAccountId: (value: string) => void
  mode: 'now' | 'schedule'
  setMode: (value: 'now' | 'schedule') => void
  scheduleAt: string
  setScheduleAt: (value: string) => void
  optionText: string
  setOptionText: (value: string) => void
  confirmed: boolean
  setConfirmed: (value: boolean) => void
  dirty: boolean
  busy: boolean
  submit: () => Promise<void>
}) {
  const effectiveAccountId = manualAccountId.trim() || accountId
  const canSubmit = Boolean(effectiveAccountId) && confirmed && !busy && !dirty && (mode === 'now' || Boolean(scheduleAt))
  return (
    <div className="publish-aitoearn__publish">
      <p className="publish-local">会通过 AiToEarn 向所选账号真实发布（需要 AiToEarn 已绑定平台账号并配置好平台开发者凭据）。发布属于一次性动作，请先核对标题、正文、成片和封面。</p>
      {ai.loadingAccounts && <p className="publish-hint">正在读取账号…</p>}
      {ai.accountsError && <p className="publish-error" role="alert">账号列表读取失败：{ai.accountsError}。可手动填写账号 ID 继续。</p>}
      {!ai.loadingAccounts && !ai.accountsError && platformAccounts.length === 0 && (
        <p className="publish-hint">AiToEarn 里还没有「{aiPlatformName(aiPlatform)}」账号。请先在 AiToEarn Web 绑定该平台账号，或在下方手动填写账号 ID。</p>
      )}
      {platformAccounts.length > 0 && (
        <label className="publish-field">
          <span>AiToEarn 账号 · {aiPlatformName(aiPlatform)}</span>
          <select value={accountId} onChange={event => { setAccountId(event.target.value); setManualAccountId('') }} disabled={busy}>
            {platformAccounts.map(account => (
              <option key={account.id} value={account.id}>
                {account.nickname}{account.uid ? `（${account.uid}）` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="publish-field">
        <span>{platformAccounts.length > 0 ? '或手动填写账号 ID（高级，填了优先使用）' : 'AiToEarn 账号 ID'}</span>
        <input value={manualAccountId} onChange={event => setManualAccountId(event.target.value)} placeholder="例如 66f0..." disabled={busy} spellCheck={false} />
      </label>
      <label className="publish-field">
        <span>发布方式</span>
        <select value={mode} onChange={event => setMode(event.target.value as 'now' | 'schedule')} disabled={busy}>
          <option value="now">立即发布（创建 flow 后调用立即发布）</option>
          <option value="schedule">定时发布（按本地时间）</option>
        </select>
      </label>
      {mode === 'schedule' && (
        <label className="publish-field">
          <span>计划发布时间（本地时间）</span>
          <input type="datetime-local" value={scheduleAt} onChange={event => setScheduleAt(event.target.value)} disabled={busy} />
        </label>
      )}
      <label className="publish-field">
        <span>平台选项 JSON（可选；B 站必须提供分区，例如 {'{"tid": 160}'}）</span>
        <textarea value={optionText} onChange={event => setOptionText(event.target.value)} placeholder='{"tid": 160}' disabled={busy} rows={2} spellCheck={false} />
      </label>
      <p className="publish-hint">
        将发布：{draft.title || '无标题'} · 成片 {draft.video ? draft.video.name : '未添加'} · 封面 {draft.cover ? draft.cover.name : '未添加'}
        {draft.video ? '（本地素材会先上传到 AiToEarn 资产库换取 URL）' : '（未添加成片时按 AiToEarn 平台规则校验，可能被拒绝）'}
      </p>
      <label className="publish-check">
        <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={busy} />
        <span>我确认通过 AiToEarn 向所选账号发布此内容，并已核对事实、素材授权和平台规范</span>
      </label>
      {dirty && <p className="publish-hint">有未保存修改，请先保存再发布。</p>}
      <div className="publish-exports">
        <button type="button" className="publish-btn publish-btn--primary" disabled={!canSubmit} onClick={() => { void submit() }}>
          {busy ? '正在提交到 AiToEarn…' : '通过 AiToEarn 发布'}
        </button>
      </div>
    </div>
  )
}
