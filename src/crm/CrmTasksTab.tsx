import { useMemo, useState } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { customerDisplayName, newCrmId, type CrmState } from './model.ts'
import { fmtDay, fromDateInput, isOverdue } from './crm-format.ts'
import type { CrmFlash, CrmMutate } from './crm-format.ts'

type Props = {
  state: CrmState
  mutate: CrmMutate
  flash: CrmFlash
  selectedId: string
}

export default function CrmTasksTab({ state, mutate, flash, selectedId }: Props) {
  const [customerId, setCustomerId] = useState('')
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')

  const resolvedCustomerId = customerId || selectedId || state.customers[0]?.id || ''
  const nameOf = useMemo(() => {
    const map = new Map<string, string>()
    for (const customer of state.customers) map.set(customer.id, customerDisplayName(customer))
    return map
  }, [state.customers])
  const openTasks = useMemo(
    () => state.tasks.filter(task => !task.done).sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a.createdAt - b.createdAt),
    [state.tasks],
  )
  const doneTasks = useMemo(
    () => state.tasks.filter(task => task.done).sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt)),
    [state.tasks],
  )

  const addTask = () => {
    const cleanTitle = title.trim()
    if (!resolvedCustomerId) {
      flash('先在客户池新增一位客户，再创建跟进任务')
      return
    }
    if (!cleanTitle) {
      flash('先写跟进任务内容')
      return
    }
    const now = Date.now()
    mutate(current => ({
      ...current,
      tasks: [
        ...current.tasks,
        { id: newCrmId('task', now), customerId: resolvedCustomerId, title: cleanTitle.slice(0, 120), dueAt: fromDateInput(due), done: false, createdAt: now, completedAt: null },
      ],
    }))
    setTitle('')
    setDue('')
    flash('已添加跟进任务')
  }

  const toggleTask = (id: string) => {
    const now = Date.now()
    mutate(current => ({
      ...current,
      tasks: current.tasks.map(task => (task.id === id ? { ...task, done: !task.done, completedAt: task.done ? null : now } : task)),
    }))
  }

  const removeTask = (id: string) => {
    mutate(current => ({ ...current, tasks: current.tasks.filter(task => task.id !== id) }))
    flash('已删除任务')
  }

  return (
    <div className="crm-tab-grid">
      <section className="crm-panel crm-form-panel" aria-label="新增跟进任务">
        <h2>新增跟进任务</h2>
        <div className="crm-detail__grid">
          <label className="crm-field">
            <span>客户</span>
            <select value={resolvedCustomerId} onChange={event => setCustomerId(event.target.value)} disabled={!state.customers.length}>
              {!state.customers.length && <option value="">还没有客户</option>}
              {state.customers.map(customer => (
                <option key={customer.id} value={customer.id}>{customerDisplayName(customer)}</option>
              ))}
            </select>
          </label>
          <label className="crm-field">
            <span>截止日期（可选）</span>
            <input type="date" value={due} onChange={event => setDue(event.target.value)} />
          </label>
        </div>
        <label className="crm-field">
          <span>任务内容</span>
          <input value={title} onChange={event => setTitle(event.target.value)} placeholder="如：明天发报价说明，问清使用场景" />
        </label>
        <div className="crm-actions">
          <button type="button" className="crm-btn crm-btn--go" onClick={addTask}><Plus size={14} />添加任务</button>
        </div>
        <p className="crm-hint">任务只在本机提醒，不会自动给客户发消息；完成后可在右侧勾选。</p>
      </section>

      <section className="crm-panel" aria-label="待办任务">
        <div className="crm-section__head">
          <h2>待跟进（{openTasks.length}）</h2>
        </div>
        <ul className="crm-task-list">
          {openTasks.map(task => (
            <li key={task.id} className="crm-task" data-overdue={isOverdue(task.dueAt) ? 'true' : undefined}>
              <button type="button" className="crm-task__check" onClick={() => toggleTask(task.id)} title="标记完成" aria-label="标记完成"><Check size={14} /></button>
              <div className="crm-task__body">
                <strong>{task.title}</strong>
                <span className="crm-hint">
                  {nameOf.get(task.customerId) ?? '（客户已删除）'} · {task.dueAt === null ? '未设截止日期' : `${fmtDay(task.dueAt)}${isOverdue(task.dueAt) ? ' · 已逾期' : ''}`}
                </span>
              </div>
              <button type="button" className="crm-icon-btn" onClick={() => removeTask(task.id)} title="删除任务" aria-label="删除任务"><Trash2 size={14} /></button>
            </li>
          ))}
          {!openTasks.length && <li className="crm-empty">没有待跟进任务。</li>}
        </ul>

        {doneTasks.length > 0 && (
          <>
            <div className="crm-section__head crm-section__head--sub">
              <h2>已完成（{doneTasks.length}）</h2>
            </div>
            <ul className="crm-task-list crm-task-list--done">
              {doneTasks.slice(0, 30).map(task => (
                <li key={task.id} className="crm-task">
                  <button type="button" className="crm-task__check" data-done="true" onClick={() => toggleTask(task.id)} title="恢复为待办" aria-label="恢复为待办"><Check size={14} /></button>
                  <div className="crm-task__body">
                    <strong>{task.title}</strong>
                    <span className="crm-hint">{nameOf.get(task.customerId) ?? '（客户已删除）'} · 完成于 {fmtDay(task.completedAt)}</span>
                  </div>
                  <button type="button" className="crm-icon-btn" onClick={() => removeTask(task.id)} title="删除任务" aria-label="删除任务"><Trash2 size={14} /></button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  )
}
