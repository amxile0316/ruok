import { useState } from 'react'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { newCrmId, splitKeywords, type CrmState } from './model.ts'
import { applyTagRulesToAll } from './profile.ts'
import type { CrmFlash, CrmMutate } from './crm-format.ts'

type Props = {
  state: CrmState
  mutate: CrmMutate
  flash: CrmFlash
}

export default function CrmRulesTab({ state, mutate, flash }: Props) {
  const [tag, setTag] = useState('')
  const [keywords, setKeywords] = useState('')

  const addRule = () => {
    const cleanTag = tag.trim().replace(/^#+/, '')
    const list = splitKeywords(keywords)
    if (!cleanTag || !list.length) {
      flash('标签名和至少一个关键词都要填写')
      return
    }
    const now = Date.now()
    mutate(current => {
      const existing = current.tagRules.find(rule => rule.tag.toLowerCase() === cleanTag.toLowerCase())
      if (existing) {
        const seen = new Set(existing.keywords.map(word => word.toLowerCase()))
        const additions = list.filter(word => !seen.has(word.toLowerCase()))
        return {
          ...current,
          tagRules: current.tagRules.map(rule => (rule.id === existing.id ? { ...rule, keywords: [...rule.keywords, ...additions] } : rule)),
        }
      }
      return {
        ...current,
        tagRules: [...current.tagRules, { id: newCrmId('rule', now), tag: cleanTag.slice(0, 24), keywords: list }],
      }
    })
    setTag('')
    setKeywords('')
    flash('已保存标签规则')
  }

  const removeRule = (id: string, name: string) => {
    if (!window.confirm(`确认删除标签规则「${name}」？已打上的标签不会自动移除。`)) return
    mutate(current => ({ ...current, tagRules: current.tagRules.filter(rule => rule.id !== id) }))
    flash('已删除标签规则')
  }

  const applyAll = () => {
    const result = applyTagRulesToAll(state, state.tagRules, Date.now())
    if (!result.tagged) {
      flash('没有需要补标签的客户')
      return
    }
    mutate(() => result.state)
    flash(`已为 ${result.tagged} 位客户补齐标签`)
  }

  return (
    <div className="crm-tab-grid">
      <section className="crm-panel crm-form-panel" aria-label="新增标签规则">
        <h2>新增 / 补充标签规则</h2>
        <label className="crm-field">
          <span>标签名</span>
          <input value={tag} onChange={event => setTag(event.target.value)} placeholder="如：价格咨询" />
        </label>
        <label className="crm-field">
          <span>命中关键词（逗号、顿号或换行分隔）</span>
          <textarea rows={4} value={keywords} onChange={event => setKeywords(event.target.value)} placeholder="多少钱, 价格, 收费, 费用" />
        </label>
        <div className="crm-actions">
          <button type="button" className="crm-btn crm-btn--go" onClick={addRule}><Plus size={14} />保存规则</button>
          <button type="button" className="crm-btn" onClick={applyAll}><RefreshCw size={14} />给全部客户重新打标签</button>
        </div>
        <p className="crm-hint">导入线索、添加互动记录时会自动按这些规则打标签；规则只增补标签，不会删除你手动加的标签。</p>
      </section>

      <section className="crm-panel" aria-label="标签规则列表">
        <div className="crm-section__head">
          <h2>当前标签规则（{state.tagRules.length}）</h2>
        </div>
        <ul className="crm-rule-list">
          {state.tagRules.map(rule => (
            <li key={rule.id} className="crm-rule">
              <div className="crm-rule__head">
                <span className="crm-chip crm-chip--tag">{rule.tag}</span>
                <button type="button" className="crm-icon-btn" onClick={() => removeRule(rule.id, rule.tag)} title="删除规则" aria-label={`删除规则 ${rule.tag}`}><Trash2 size={14} /></button>
              </div>
              <div className="crm-chips">
                {rule.keywords.map(keyword => <span key={keyword} className="crm-chip crm-chip--static">{keyword}</span>)}
              </div>
            </li>
          ))}
          {!state.tagRules.length && <li className="crm-empty">还没有标签规则，可在左侧新增。</li>}
        </ul>
      </section>
    </div>
  )
}
