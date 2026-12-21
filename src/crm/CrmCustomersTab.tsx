import { useMemo, useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import CrmCustomerDetail from './CrmCustomerDetail.tsx'
import {
  CRM_PLATFORMS,
  CRM_SOURCE_TYPES,
  CRM_STAGES,
  createCustomer,
  customerDisplayName,
  parseTagList,
  platformName,
  sourceTypeName,
  stageName,
  type CrmPlatform,
  type CrmSourceType,
  type CrmStage,
  type CrmState,
} from './model.ts'
import { applyAutoTags } from './profile.ts'
import { collectGroups, collectTags, filterCustomers, type CrmFilter } from './insights.ts'
import type { CrmModelStatus } from './crm-client.ts'
import { fmtTime } from './crm-format.ts'
import type { CrmFlash, CrmMutate } from './crm-format.ts'
import BrandIcon from '@/workspace/BrandIcon'

type Props = {
  state: CrmState
  mutate: CrmMutate
  flash: CrmFlash
  selectedId: string
  setSelectedId: (id: string) => void
  modelStatus: CrmModelStatus | null
  aiConnectionId: string
  onAiConnectionChange: (id: string) => void
}

type AddForm = {
  name: string
  platform: CrmPlatform
  sourceType: CrmSourceType
  contact: string
  sourceWork: string
  text: string
  tags: string
}

const emptyAddForm: AddForm = { name: '', platform: 'douyin', sourceType: 'manual', contact: '', sourceWork: '', text: '', tags: '' }

export default function CrmCustomersTab({
  state,
  mutate,
  flash,
  selectedId,
  setSelectedId,
  modelStatus,
  aiConnectionId,
  onAiConnectionChange,
}: Props) {
  const [filter, setFilter] = useState<CrmFilter>({})
  const [addOpen, setAddOpen] = useState(false)
  const [addForm, setAddForm] = useState<AddForm>(emptyAddForm)

  const tags = useMemo(() => collectTags(state.customers), [state.customers])
  const groups = useMemo(() => collectGroups(state.customers), [state.customers])
  const filtered = useMemo(() => filterCustomers(state.customers, filter), [state.customers, filter])
  const filteredSorted = useMemo(
    () => [...filtered].sort((a, b) => b.lastInteractionAt - a.lastInteractionAt),
    [filtered],
  )
  const selected = state.customers.find(item => item.id === selectedId)
    ?? filteredSorted[0]
    ?? state.customers[0]
    ?? null
  const hasFilter = Boolean((filter.search ?? '').trim() || filter.platform || filter.stage || filter.tag || filter.group)

  const submitAdd = () => {
    const name = addForm.name.trim()
    const text = addForm.text.trim()
    if (!name && !text) {
      flash('至少填写昵称或首次互动内容')
      return
    }
    const now = Date.now()
    const draft = createCustomer({
      name,
      platform: addForm.platform,
      sourceType: addForm.sourceType,
      contact: addForm.contact,
      sourceWork: addForm.sourceWork,
      text,
      tags: parseTagList(addForm.tags),
    }, now)
    const customer = applyAutoTags(draft, state.tagRules, now)
    mutate(current => ({ ...current, customers: [...current.customers, customer] }))
    setSelectedId(customer.id)
    setAddForm(emptyAddForm)
    setAddOpen(false)
    flash(`已新增客户「${customerDisplayName(customer)}」`)
  }

  return (
    <div className="crm-customers">
      <section className="crm-panel crm-customers__pool" aria-label="客户池">
        <div className="crm-section__head">
          <h2>客户池</h2>
          <div className="crm-actions">
            <span className="crm-hint">共 {state.customers.length} 位，当前显示 {filteredSorted.length} 位</span>
            <button type="button" className="crm-btn crm-btn--small crm-btn--go" onClick={() => setAddOpen(open => !open)}>
              <Plus size={13} />{addOpen ? '收起' : '新增客户'}
            </button>
          </div>
        </div>

        {addOpen && (
          <div className="crm-add-form">
            <div className="crm-add-form__head">
              <strong>新增客户</strong>
              <span className="crm-hint">至少填写昵称或一段首次互动内容</span>
            </div>
            <div className="crm-detail__grid">
              <label className="crm-field">
                <span>客户昵称</span>
                <input value={addForm.name} onChange={event => setAddForm({ ...addForm, name: event.target.value })} placeholder="对方在平台的昵称" />
              </label>
              <label className="crm-field">
                <span>平台</span>
                <div className="crm-select-wrap">
                  <BrandIcon id={addForm.platform} size={15} className="crm-select-wrap__icon" />
                  <select value={addForm.platform} onChange={event => setAddForm({ ...addForm, platform: event.target.value as CrmPlatform })}>
                    {CRM_PLATFORMS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </div>
              </label>
              <label className="crm-field">
                <span>来源类型</span>
                <select value={addForm.sourceType} onChange={event => setAddForm({ ...addForm, sourceType: event.target.value as CrmSourceType })}>
                  {CRM_SOURCE_TYPES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <label className="crm-field">
                <span>联系方式（只存本机）</span>
                <input value={addForm.contact} onChange={event => setAddForm({ ...addForm, contact: event.target.value })} placeholder="微信 / 手机 / 企微" />
              </label>
              <label className="crm-field">
                <span>来源作品</span>
                <input value={addForm.sourceWork} onChange={event => setAddForm({ ...addForm, sourceWork: event.target.value })} placeholder="从哪条视频/笔记来的" />
              </label>
              <label className="crm-field">
                <span>标签（逗号分隔）</span>
                <input value={addForm.tags} onChange={event => setAddForm({ ...addForm, tags: event.target.value })} placeholder="如：老客户、价格咨询" />
              </label>
            </div>
            <label className="crm-field">
              <span>首次互动内容</span>
              <textarea rows={2} value={addForm.text} onChange={event => setAddForm({ ...addForm, text: event.target.value })} placeholder="对方的评论 / 私信原话，方便自动打标签和生成画像" />
            </label>
            <div className="crm-actions">
              <button type="button" className="crm-btn crm-btn--go crm-btn--small" onClick={submitAdd}>保存客户</button>
              <button type="button" className="crm-btn crm-btn--small" onClick={() => { setAddForm(emptyAddForm); setAddOpen(false) }}>取消</button>
            </div>
          </div>
        )}

        <div className="crm-toolbar">
          <div className="crm-toolbar__row">
            <input
              value={filter.search ?? ''}
              onChange={event => setFilter({ ...filter, search: event.target.value })}
              placeholder="搜昵称、备注、评论内容…"
              aria-label="搜索客户"
            />
            {hasFilter && (
              <button type="button" className="crm-btn crm-btn--small" onClick={() => setFilter({})}><RefreshCw size={12} />重置</button>
            )}
          </div>
          <div className="crm-toolbar__filters">
            <div className="crm-select-wrap">
              {filter.platform ? <BrandIcon id={filter.platform} size={15} className="crm-select-wrap__icon" /> : null}
              <select value={filter.platform ?? ''} onChange={event => setFilter({ ...filter, platform: event.target.value as CrmPlatform | '' })} aria-label="按平台筛选">
                <option value="">全部平台</option>
                {CRM_PLATFORMS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </div>
            <select value={filter.stage ?? ''} onChange={event => setFilter({ ...filter, stage: event.target.value as CrmStage | '' })} aria-label="按阶段筛选">
              <option value="">全部阶段</option>
              {CRM_STAGES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <select value={filter.tag ?? ''} onChange={event => setFilter({ ...filter, tag: event.target.value })} aria-label="按标签筛选">
              <option value="">全部标签</option>
              {tags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
            </select>
            <select value={filter.group ?? ''} onChange={event => setFilter({ ...filter, group: event.target.value })} aria-label="按分组筛选">
              <option value="">全部分组</option>
              {groups.map(group => <option key={group} value={group}>{group}</option>)}
            </select>
          </div>
        </div>

        <div className="crm-list">
          {filteredSorted.map(customer => (
            <button
              key={customer.id}
              type="button"
              className="crm-item"
              data-selected={selected?.id === customer.id ? 'true' : undefined}
              onClick={() => setSelectedId(customer.id)}
            >
              <span className="crm-item__top">
                <strong>{customerDisplayName(customer)}</strong>
                <span className="crm-chip crm-chip--static"><BrandIcon id={customer.platform} size={13} />{platformName(customer.platform)}</span>
                <span className="crm-chip crm-chip--stage" data-stage={customer.stage}>{stageName(customer.stage)}</span>
              </span>
              <span className="crm-item__meta">
                {sourceTypeName(customer.sourceType)}
                {customer.sourceWork ? ` · 《${customer.sourceWork}》` : ''}
                {' · '}{fmtTime(customer.lastInteractionAt)}
              </span>
              {(customer.tags.length > 0 || customer.group) && (
                <span className="crm-item__tags">
                  {customer.group && <span className="crm-chip crm-chip--group">{customer.group}</span>}
                  {customer.tags.slice(0, 4).map(tag => <span key={tag} className="crm-chip crm-chip--tag">{tag}</span>)}
                  {customer.tags.length > 4 && <span className="crm-hint">+{customer.tags.length - 4}</span>}
                </span>
              )}
            </button>
          ))}
          {!filteredSorted.length && (
            <p className="crm-empty">{state.customers.length ? '没有符合筛选条件的客户。' : '客户池还是空的：可以到「导入线索」粘贴评论/私信，或点「新增客户」手动录入。'}</p>
          )}
        </div>
      </section>

      {selected ? (
        <CrmCustomerDetail
          key={selected.id}
          customer={selected}
          state={state}
          mutate={mutate}
          flash={flash}
          modelStatus={modelStatus}
          aiConnectionId={aiConnectionId}
          onAiConnectionChange={onAiConnectionChange}
        />
      ) : (
        <section className="crm-panel crm-detail crm-detail--empty">
          <p className="crm-empty">左侧选中客户后，这里会显示统一档案、自动标签、客户画像、回复建议与互动时间线。</p>
        </section>
      )}
    </div>
  )
}
