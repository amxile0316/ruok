/**
 * 让智能体改（内置智能体第一版）：一句话交给已接通的 API 密钥，模型直接改这一版的文字与时间，写在 edited.json 里。
 * 收起时只留一行；展开后是输入框、字数上限和它做过的每一步。改完把这版分轨重新读一次（onChanged），人改的地方也留在其中。
 */
import { useState } from 'react'
import { ChevronDown, Wand2 } from 'lucide-react'
import { errorText, generalEditorApi, type InlineAgentResult } from './general-api'
import { Spinner } from './GeneralBits'

export function GeneralInlineAgent({ projectId, onChanged }: { projectId: string; onChanged: () => void }) {
  // 默认收起，展开状态不持久化：每次进编辑界面都从收起开始
  const [open, setOpen] = useState(false)
  const [prompt, setPrompt] = useState('')
  // 每条字数上限：留空则不限
  const [maxChars, setMaxChars] = useState('')
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<InlineAgentResult>()
  const [failure, setFailure] = useState<string>()

  const run = async () => {
    if (running || !prompt.trim()) return
    setRunning(true)
    setFailure(undefined)
    try {
      const limit = maxChars.trim() === '' ? undefined : Number(maxChars)
      const done = await generalEditorApi.inlineAgent(projectId, prompt.trim(), limit)
      setResult(done)
      // 真的改了才重新读分轨：没有改动时这一版还是原样
      if (done.revisionAfter > done.revisionBefore) onChanged()
    } catch (error) {
      setResult(undefined)
      // 服务端的中文原文照搬，不换成泛化文案
      setFailure(errorText(error))
    } finally {
      setRunning(false)
    }
  }

  return <section className="ge-ia" aria-label="让智能体改">
    <button type="button" className="ge-ia-fold" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <Wand2 aria-hidden />让智能体改<ChevronDown aria-hidden />
    </button>
    {open && <div className="ge-ia-body">
      <label className="ge-field"><span>要改什么</span>
        <textarea rows={3} value={prompt} disabled={running} onChange={event => setPrompt(event.currentTarget.value)}
          placeholder="例如：把三条字幕都压到 12 字以内" />
        <small>它只改这一版的文字和时间，画面与声音不动</small>
      </label>
      <label className="ge-field"><span>每条字数上限</span>
        <input className="ge-ia-num" type="number" min={1} max={5000} step={1} value={maxChars} disabled={running}
          placeholder="留空则不限" onChange={event => setMaxChars(event.currentTarget.value)} />
      </label>
      <button type="button" className="ge-insp-btn" disabled={running || !prompt.trim()} onClick={() => { void run() }}>
        {running ? <><Spinner size={13} />正在改…</> : <><Wand2 size={14} aria-hidden />执行</>}
      </button>
      {failure && <p className="ge-ia-error" role="alert">{failure}</p>}
      {result && <div className="ge-ia-result">
        <p className="ge-ia-summary">{result.summary}</p>
        <ol className="ge-ia-steps" aria-label="它做了什么">
          {result.steps.map((step, index) => <li key={`${step.step}-${index}`} data-ok={step.ok || undefined} data-failed={step.ok ? undefined : true}>
            <b>{step.tool}</b><span>{step.ok ? '成功' : '失败'}</span>
            {step.error && <small>{step.error}</small>}
          </li>)}
        </ol>
        <p className="ge-ia-usage">改了 {result.changed.length} 处 · 输入 {result.usage.prompt_tokens} tokens，输出 {result.usage.completion_tokens} tokens</p>
      </div>}
    </div>}
  </section>
}