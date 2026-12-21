import { useState } from 'react'
import { Copy, Plus, Trash2 } from 'lucide-react'
import { copyText } from '@/workspace/clipboard'
import { newCrmId, type CrmReplyTemplate, type CrmState } from './model.ts'
import type { CrmFlash, CrmMutate } from './crm-format.ts'

type Props = {
  state: CrmState
  mutate: CrmMutate
  flash: CrmFlash
}

const SCENES = ['通用', '跟进', '价格咨询', '求教程', '购买意向', '商务合作', '售后问题']
const emptyForm = { name: '', scene: '通用', content: '' }

export default function CrmTemplatesTab({ state, mutate, flash }: Props) {
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState('')

  const resetForm = () => {
    setForm(emptyForm)
    setEditingId('')
  }

  const save = () => {
    const name = form.name.trim()
    const content = form.content.trim()
    if (!name || !content) {
      flash('话术名称和正文都要填写')
      return
    }
    const now = Date.now()
    if (editingId) {
      mutate(current => ({
        ...current,
        templates: current.templates.map(item => (item.id === editingId ? { ...item, name, scene: form.scene.trim() || '通用', content, updatedAt: now } : item)),
      }))
      flash('话术已更新')
    } else {
      const template: CrmReplyTemplate = {
        id: newCrmId('tpl', now),
        name,
        scene: form.scene.trim() || '通用',
        content,
        createdAt: now,
        updatedAt: now,
      }
      mutate(current => ({ ...current, templates: [...current.templates, template] }))
      flash('已添加话术')
    }
    resetForm()
  }

  const edit = (template: CrmReplyTemplate) => {
    setEditingId(template.id)
    setForm({ name: template.name, scene: template.scene, content: template.content })
  }

  const remove = (template: CrmReplyTemplate) => {
    if (!window.confirm(`确认删除话术「${template.name}」？`)) return
    mutate(current => ({ ...current, templates: current.templates.filter(item => item.id !== template.id) }))
    if (editingId === template.id) resetForm()
    flash('已删除话术')
  }

  const copy = async (content: string) => {
    const ok = await copyText(content)
    flash(ok ? '已复制话术模板（{name}/{work} 会在客户详情里自动替换）' : '复制失败，请手动选中复制')
  }

  return (
    <div className="crm-tab-grid">
      <section className="crm-panel crm-form-panel" aria-label="编辑话术">
        <h2>{editingId ? '编辑话术' : '新增话术'}</h2>
        <label className="crm-field">
          <span>话术名称</span>
          <input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="如：价格咨询" />
        </label>
        <label className="crm-field">
          <span>适用场景（会和客户标签自动匹配）</span>
          <input list="crm-scene-options" value={form.scene} onChange={event => setForm({ ...form, scene: event.target.value })} placeholder="通用" />
          <datalist id="crm-scene-options">
            {SCENES.map(scene => <option key={scene} value={scene} />)}
          </datalist>
        </label>
        <label className="crm-field">
          <span>话术正文</span>
          <textarea rows={5} value={form.content} onChange={event => setForm({ ...form, content: event.target.value })} placeholder="可用 {name} 称呼客户、{work} 带入来源作品名称" />
        </label>
        <div className="crm-actions">
          <button type="button" className="crm-btn crm-btn--go" onClick={save}><Plus size={14} />{editingId ? '保存修改' : '添加话术'}</button>
          {editingId && <button type="button" className="crm-btn" onClick={resetForm}>取消编辑</button>}
        </div>
        <p className="crm-hint">话术只用于生成建议和复制，复制后请到平台人工发送；不要用来自动群发。</p>
      </section>

      <section className="crm-panel" aria-label="话术库">
        <div className="crm-section__head">
          <h2>话术库（{state.templates.length}）</h2>
        </div>
        <div className="crm-suggestions">
          {state.templates.map(template => (
            <div key={template.id} className="crm-suggestion">
              <div className="crm-suggestion__top">
                <strong>{template.name}</strong>
                <span className="crm-chip crm-chip--tag">{template.scene}</span>
                <span className="crm-actions crm-actions--end">
                  <button type="button" className="crm-icon-btn" onClick={() => void copy(template.content)} title="复制话术" aria-label="复制话术"><Copy size={14} /></button>
                  <button type="button" className="crm-btn crm-btn--small" onClick={() => edit(template)}>编辑</button>
                  <button type="button" className="crm-icon-btn" onClick={() => remove(template)} title="删除话术" aria-label="删除话术"><Trash2 size={14} /></button>
                </span>
              </div>
              <p>{template.content}</p>
            </div>
          ))}
          {!state.templates.length && <p className="crm-empty">话术库为空，先在左侧添加一条常用话术。</p>}
        </div>
      </section>
    </div>
  )
}
