import { useEffect, useMemo, useState } from 'react'
import { Check, Copy, Plus, Sparkles, Trash2 } from 'lucide-react'
import { copyText } from '@/workspace/clipboard'
import {
  CRM_INTENT_NAMES,
  CRM_INTERACTION_NAMES,
  CRM_PLATFORMS,
  CRM_SOURCE_TYPES,
  CRM_STAGES,
  addInteraction,
  customerDisplayName,
  newCrmId,
  parseTagList,
  type CrmCustomer,
  type CrmInteraction,
  type CrmProfile,
  type CrmState,
} from './model.ts'
import { applyAutoTags, buildRuleProfile, suggestLocalReplies } from './profile.ts'
import { analyzeCustomerWithAi, suggestReplyWithAi, toCrmAiCustomer, type CrmModelStatus } from './crm-client.ts'
import { collectGroups } from './insights.ts'
import { fmtDay, fmtTime, fromDateInput } from './crm-format.ts'
import type { CrmFlash, CrmMutate } from './crm-format.ts'
import BrandIcon from '@/workspace/BrandIcon'

type Props = {
  customer: CrmCustomer
  state: CrmState
  mutate: CrmMutate
  flash: CrmFlash
  modelStatus: CrmModelStatus | null
  aiConnectionId: string
  onAiConnectionChange: (id: string) => void
}

const INTERACTION_OPTIONS: { id: CrmInteraction['type']; name: string }[] = [
  { id: 'note', name: '备注' },
  { id: 'comment', name: '评论' },
  { id: 'dm', name: '私信' },
  { id: 'reply', name: '人工回复' },
  { id: 'lead', name: '线索' },
]

const profileLabel = (profile: CrmProfile) => (profile.source === 'ai' ? 'AI 画像' : '本机规则画像')

export default function CrmCustomerDetail({
  customer,
  state,
  mutate,
  flash,
  modelStatus,
  aiConnectionId,
  onAiConnectionChange,
}: Props) {
  const [tagDraft, setTagDraft] = useState('')
  const [interactionType, setInteractionType] = useState<CrmInteraction['type']>('note')
  const [interactionText, setInteractionText] = useState('')
  const [quickTaskTitle, setQuickTaskTitle] = useState('')
  const [quickTaskDue, setQuickTaskDue] = useState('')
  const [replyGoal, setReplyGoal] = useState('')
  const [replyDraft, setReplyDraft] = useState('')
  const [replyError, setReplyError] = useState('')
  const [profileError, setProfileError] = useState('')
  const [profileBusy, setProfileBusy] = useState(false)
  const [replyBusy, setReplyBusy] = useState(false)

  const customerId = customer.id
  useEffect(() => {
    setTagDraft('')
    setInteractionType('note')
    setInteractionText('')
    setQuickTaskTitle('')
    setQuickTaskDue('')
    setReplyGoal('')
    setReplyDraft('')
    setReplyError('')
    setProfileError('')
  }, [customerId])

  const patchCustomer = (change: (current: CrmCustomer) => CrmCustomer) => {
    mutate(current => ({
      ...current,
      customers: current.customers.map(item => (item.id === customerId ? { ...change(item), updatedAt: Date.now() } : item)),
    }))
  }

  const suggestions = useMemo(() => suggestLocalReplies(customer, state.templates), [customer, state.templates])
  const groups = useMemo(() => collectGroups(state.customers), [state.customers])
  const timeline = useMemo(() => [...customer.interactions].sort((a, b) => b.at - a.at), [customer.interactions])
  const tasks = useMemo(
    () => state.tasks.filter(task => task.customerId === customerId && !task.done).sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity)),
    [state.tasks, customerId],
  )

  const copy = async (text: string, message = '已复制，请到平台手动发送（本工具不会自动群发）') => {
    const ok = await copyText(text)
    flash(ok ? message : '复制失败，请手动选中复制')
  }

  const addTag = (raw: string) => {
    const tags = parseTagList(raw)
    if (!tags.length) return
    patchCustomer(current => ({
      ...current,
      tags: [...current.tags, ...tags.filter(tag => !current.tags.some(item => item.toLowerCase() === tag.toLowerCase()))],
    }))
    setTagDraft('')
  }

  const removeTag = (tag: string) => {
    patchCustomer(current => ({ ...current, tags: current.tags.filter(item => item !== tag) }))
  }

  const runAutoTag = () => {
    const next = applyAutoTags(customer, state.tagRules)
    if (next === customer) {
      flash('没有命中新的标签规则')
      return
    }
    patchCustomer(() => next)
    flash(`已自动补上 ${next.tags.length - customer.tags.length} 个标签`)
  }

  const runRuleProfile = () => {
    setProfileError('')
    patchCustomer(current => ({ ...current, profile: buildRuleProfile(current) }))
    flash('已按本机规则更新画像（未联网）')
  }

  const runAiProfile = async () => {
    if (profileBusy) return
    setProfileBusy(true)
    setProfileError('')
    try {
      const result = await analyzeCustomerWithAi({
        customer: toCrmAiCustomer(customer),
        connectionId: aiConnectionId || undefined,
      })
      patchCustomer(current => ({ ...current, profile: result.profile }))
      flash(`AI 画像已更新${result.connection?.name ? `（${result.connection.name}）` : ''}`)
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : String(error))
    } finally {
      setProfileBusy(false)
    }
  }

  const runAiReply = async () => {
    if (replyBusy) return
    setReplyBusy(true)
    setReplyError('')
    try {
      const result = await suggestReplyWithAi({
        customer: toCrmAiCustomer(customer),
        profile: customer.profile,
        goal: replyGoal,
        templates: suggestions.map(item => ({ name: item.name, scene: item.scene, content: item.content })),
        connectionId: aiConnectionId || undefined,
      })
      setReplyDraft(result.reply)
      flash(`AI 回复建议已生成${result.connection?.name ? `（${result.connection.name}）` : ''}，请确认后复制`)
    } catch (error) {
      setReplyError(error instanceof Error ? error.message : String(error))
    } finally {
      setReplyBusy(false)
    }
  }

  const submitInteraction = () => {
    const content = interactionText.trim()
    if (!content) {
      flash('先写互动内容')
      return
    }
    mutate(current => ({
      ...current,
      customers: current.customers.map(item => {
        if (item.id !== customerId) return item
        const next = addInteraction(item, { type: interactionType, content })
        return applyAutoTags(next, current.tagRules)
      }),
    }))
    setInteractionText('')
    flash('已添加互动记录并自动打标签')
  }

  const recordReply = () => {
    const content = replyDraft.trim()
    if (!content) return
    const advanced = customer.stage === 'new'
    patchCustomer(current => {
      const next = addInteraction(current, { type: 'reply', content })
      return advanced ? { ...next, stage: 'following' } : next
    })
    setReplyDraft('')
    flash(advanced ? '已记录为人工回复，阶段改为跟进中' : '已记录为人工回复')
  }

  const addQuickTask = () => {
    const title = quickTaskTitle.trim()
    if (!title) {
      flash('先写跟进任务内容')
      return
    }
    const now = Date.now()
    mutate(current => ({
      ...current,
      tasks: [
        ...current.tasks,
        { id: newCrmId('task', now), customerId, title: title.slice(0, 120), dueAt: fromDateInput(quickTaskDue), done: false, createdAt: now, completedAt: null },
      ],
    }))
    setQuickTaskTitle('')
    setQuickTaskDue('')
    flash('已加入跟进任务')
  }

  const removeCustomer = () => {
    if (!window.confirm(`确认删除客户「${customerDisplayName(customer)}」及其跟进任务？`)) return
    mutate(current => ({
      ...current,
      customers: current.customers.filter(item => item.id !== customerId),
      tasks: current.tasks.filter(task => task.customerId !== customerId),
    }))
    flash('已删除客户')
  }

  const modelAvailable = modelStatus?.available === true
  const avatarInitial = (customer.name.trim() || '客').slice(0, 1)

  return (
    <section className="crm-panel crm-detail" aria-label="客户档案">
      <div className="crm-detail__head">
        <span className="crm-detail__avatar" aria-hidden="true">{avatarInitial}</span>
        <div className="crm-detail__title">
          <input
            className="crm-detail__name"
            aria-label="客户昵称"
            value={customer.name}
            onChange={event => patchCustomer(current => ({ ...current, name: event.target.value }))}
            placeholder="客户昵称"
          />
          <p className="crm-detail__meta">最近互动 {fmtTime(customer.lastInteractionAt)} · 资料只存本机</p>
        </div>
        <button type="button" className="crm-icon-btn" onClick={removeCustomer} title="删除客户" aria-label="删除客户">
          <Trash2 size={15} />
        </button>
      </div>

      <div className="crm-detail__grid">
        <label className="crm-field">
          <span>平台</span>
          <div className="crm-select-wrap">
            <BrandIcon id={customer.platform} size={15} className="crm-select-wrap__icon" />
            <select value={customer.platform} onChange={event => patchCustomer(current => ({ ...current, platform: event.target.value as CrmCustomer['platform'] }))}>
              {CRM_PLATFORMS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </div>
        </label>
        <label className="crm-field">
          <span>跟进阶段</span>
          <select value={customer.stage} onChange={event => patchCustomer(current => ({ ...current, stage: event.target.value as CrmCustomer['stage'] }))}>
            {CRM_STAGES.map(item => <option key={item.id} value={item.id} title={item.hint}>{item.name}</option>)}
          </select>
        </label>
        <label className="crm-field">
          <span>平台账号 / UID</span>
          <input value={customer.handle} onChange={event => patchCustomer(current => ({ ...current, handle: event.target.value }))} placeholder="用于合并同一客户" />
        </label>
        <label className="crm-field">
          <span>联系方式（只存本机）</span>
          <input value={customer.contact} onChange={event => patchCustomer(current => ({ ...current, contact: event.target.value }))} placeholder="微信 / 手机 / 企微" />
        </label>
        <label className="crm-field">
          <span>来源作品</span>
          <input value={customer.sourceWork} onChange={event => patchCustomer(current => ({ ...current, sourceWork: event.target.value }))} placeholder="从哪条视频/笔记来的" />
        </label>
        <label className="crm-field">
          <span>分组 / 归类</span>
          <input
            list="crm-group-options"
            value={customer.group}
            onChange={event => patchCustomer(current => ({ ...current, group: event.target.value }))}
            placeholder="如：待跟进、老客户"
          />
          <datalist id="crm-group-options">
            {groups.map(group => <option key={group} value={group} />)}
          </datalist>
        </label>
        <label className="crm-field">
          <span>来源类型</span>
          <select value={customer.sourceType} onChange={event => patchCustomer(current => ({ ...current, sourceType: event.target.value as CrmCustomer['sourceType'] }))}>
            {CRM_SOURCE_TYPES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="crm-field">
          <span>作品链接</span>
          <input value={customer.sourceWorkUrl} onChange={event => patchCustomer(current => ({ ...current, sourceWorkUrl: event.target.value }))} placeholder="可选，http(s) 链接" />
        </label>
      </div>

      <div className="crm-section">
        <div className="crm-section__head">
          <h3>标签</h3>
          <button type="button" className="crm-btn crm-btn--small" onClick={runAutoTag}>自动补齐标签</button>
        </div>
        <div className="crm-chips">
          {customer.tags.map(tag => (
            <span key={tag} className="crm-chip crm-chip--tag">
              {tag}
              <button type="button" onClick={() => removeTag(tag)} aria-label={`移除标签 ${tag}`}>×</button>
            </span>
          ))}
          {!customer.tags.length && <span className="crm-hint">还没有标签，导入或添加互动时会按规则自动打标签。</span>}
        </div>
        <div className="crm-inline-add">
          <input
            value={tagDraft}
            onChange={event => setTagDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addTag(tagDraft) } }}
            placeholder="手动加标签，回车确认（多个用逗号分隔）"
          />
          <button type="button" className="crm-btn crm-btn--small" onClick={() => addTag(tagDraft)}><Plus size={13} />添加</button>
        </div>
      </div>

      <div className="crm-section">
        <label className="crm-field">
          <span>备注</span>
          <textarea rows={2} value={customer.note} onChange={event => patchCustomer(current => ({ ...current, note: event.target.value }))} placeholder="人工补充的情况、预算、顾虑、下次联系时间等" />
        </label>
      </div>

      <div className="crm-section">
        <div className="crm-section__head">
          <h3>客户画像</h3>
          <div className="crm-actions">
            <button type="button" className="crm-btn crm-btn--small" onClick={runRuleProfile}>本机规则分析</button>
            <button
              type="button"
              className="crm-btn crm-btn--small crm-btn--ai"
              onClick={() => void runAiProfile()}
              disabled={profileBusy || !modelAvailable}
              title={modelAvailable ? undefined : modelStatus?.reason}
            >
              <Sparkles size={13} />{profileBusy ? '分析中…' : 'AI 深度分析'}
            </button>
          </div>
        </div>
        {modelStatus?.candidates && modelStatus.candidates.length > 1 && (
          <label className="crm-inline-select">
            <span>模型来源</span>
            <select value={aiConnectionId} onChange={event => onAiConnectionChange(event.target.value)}>
              {modelStatus.candidates.map(item => <option key={item.connectionId} value={item.connectionId}>{item.name} · {item.model}</option>)}
            </select>
          </label>
        )}
        {modelStatus && !modelAvailable && <p className="crm-hint">{modelStatus.reason ?? '还没有接通可用的模型 API，可先用本机规则分析。'}</p>}
        {profileError && <p className="crm-error" role="alert">{profileError}</p>}
        {customer.profile ? (
          <div className="crm-profile">
            <div className="crm-profile__meta">
              <span className="crm-chip crm-chip--static">{profileLabel(customer.profile)}</span>
              <span className="crm-hint">{fmtTime(customer.profile.analyzedAt)}</span>
              <span className="crm-chip crm-chip--static">意向：{CRM_INTENT_NAMES[customer.profile.intent]}</span>
            </div>
            <p className="crm-profile__summary">{customer.profile.summary}</p>
            {customer.profile.needs.length > 0 && <p className="crm-profile__line"><strong>需求：</strong>{customer.profile.needs.join('；')}</p>}
            {customer.profile.concerns.length > 0 && <p className="crm-profile__line"><strong>顾虑：</strong>{customer.profile.concerns.join('；')}</p>}
            {customer.profile.suggestedAngle && <p className="crm-profile__line"><strong>下一步：</strong>{customer.profile.suggestedAngle}</p>}
          </div>
        ) : (
          <p className="crm-hint">还没有画像。可先点「本机规则分析」（不联网），或接通模型 API 后点「AI 深度分析」。</p>
        )}
      </div>

      <div className="crm-section">
        <div className="crm-section__head">
          <h3>回复建议</h3>
          <span className="crm-hint">只生成建议，复制后请到平台手动发送</span>
        </div>
        <div className="crm-suggestions">
          {suggestions.map(item => (
            <div key={item.templateId} className="crm-suggestion">
              <div className="crm-suggestion__top">
                <strong>{item.name}</strong>
                <span className="crm-hint">{item.scene}</span>
                <button type="button" className="crm-icon-btn" onClick={() => void copy(item.content)} title="复制话术" aria-label="复制话术"><Copy size={14} /></button>
              </div>
              <p>{item.content}</p>
            </div>
          ))}
          {!suggestions.length && <p className="crm-hint">话术库还是空的，可到「话术库」添加常用模板。</p>}
        </div>
        <div className="crm-inline-add">
          <input value={replyGoal} onChange={event => setReplyGoal(event.target.value)} placeholder="可选：本次回复目标，如 回应价格问题并约下一步" />
          <button
            type="button"
            className="crm-btn crm-btn--small crm-btn--ai"
            onClick={() => void runAiReply()}
            disabled={replyBusy || !modelAvailable}
            title={modelAvailable ? undefined : modelStatus?.reason}
          >
            <Sparkles size={13} />{replyBusy ? '生成中…' : 'AI 生成回复建议'}
          </button>
        </div>
        {replyError && <p className="crm-error" role="alert">{replyError}</p>}
        {replyDraft && (
          <div className="crm-reply-draft">
            <textarea rows={4} value={replyDraft} onChange={event => setReplyDraft(event.target.value)} aria-label="AI 回复建议草稿" />
            <div className="crm-actions">
              <button type="button" className="crm-btn crm-btn--go crm-btn--small" onClick={() => void copy(replyDraft)}><Copy size={13} />复制回复</button>
              <button type="button" className="crm-btn crm-btn--small" onClick={recordReply}><Check size={13} />记录为已人工回复</button>
            </div>
          </div>
        )}
      </div>

      <div className="crm-section">
        <div className="crm-section__head">
          <h3>跟进任务</h3>
          <span className="crm-hint">{tasks.length ? `待办 ${tasks.length} 项` : '暂无待办'}</span>
        </div>
        {tasks.length > 0 && (
          <ul className="crm-mini-list">
            {tasks.map(task => (
              <li key={task.id}><span>{task.title}</span><em>{fmtDay(task.dueAt)}</em></li>
            ))}
          </ul>
        )}
        <div className="crm-inline-add">
          <input value={quickTaskTitle} onChange={event => setQuickTaskTitle(event.target.value)} placeholder="新增跟进任务，如 明天发报价说明" />
          <input type="date" value={quickTaskDue} onChange={event => setQuickTaskDue(event.target.value)} aria-label="任务截止日期" />
          <button type="button" className="crm-btn crm-btn--small" onClick={addQuickTask}><Plus size={13} />添加任务</button>
        </div>
      </div>

      <div className="crm-section">
        <div className="crm-section__head">
          <h3>互动时间线</h3>
          <span className="crm-hint">共 {customer.interactions.length} 条</span>
        </div>
        <div className="crm-interaction-add">
          <select value={interactionType} onChange={event => setInteractionType(event.target.value as CrmInteraction['type'])} aria-label="互动类型">
            {INTERACTION_OPTIONS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <textarea rows={2} value={interactionText} onChange={event => setInteractionText(event.target.value)} placeholder="粘贴客户新评论/私信，或记录你的沟通内容" />
          <button type="button" className="crm-btn crm-btn--small" onClick={submitInteraction}><Plus size={13} />添加记录</button>
        </div>
        <ol className="crm-timeline">
          {timeline.map(item => (
            <li key={item.id}>
              <div className="crm-timeline__meta">
                <span className="crm-chip crm-chip--static">{CRM_INTERACTION_NAMES[item.type] ?? item.type}</span>
                <span className="crm-hint">{fmtTime(item.at)}</span>
                {item.workTitle && <span className="crm-hint">《{item.workTitle}》</span>}
              </div>
              <p>{item.content}</p>
            </li>
          ))}
          {!timeline.length && <li className="crm-empty">还没有互动记录，可在上方补一条评论、私信或备注。</li>}
        </ol>
      </div>
    </section>
  )
}
