import {useEffect, useMemo, useRef, useState} from 'react'
import {PUBLISH_PLATFORMS as PLATFORMS, takePublishHandoff, type PublishHandoff, type PublishPlatform} from '@/workspace/handoff'
import {PageHeader, PageHeaderLink} from '@/workspace/PageHeader'
import {addContentDraft, createContentDraft, transitionContentDraft, type DraftAsset} from '@/operations/model.ts'
import {useOperations} from '@/operations/useOperations.ts'
import {ContentCalendar, DraftCenter, ProfileManager} from './OperationsPanels.tsx'
import {AssetRow} from './AssetRow.tsx'
import {PLATFORM_GUIDANCE} from './platforms.ts'
import {checkPropagation} from './propagation.ts'
import {exclusiveValue} from '@/topics/viral-remix'
import {firstHourActions} from '@/topics/engagement'
import './publish.css'

type Review = {excerpt: string; issue: string; fix: string}
type Copy = {title: string; body: string; tags: string[]; hook: string; platformName: string; platform?: PublishPlatform; review?: Review[]; local?: boolean; warning?: string}
const scoreTone = (score: number) => (score >= 85 ? 'good' : score >= 60 ? 'mid' : 'low')
type PublishView = 'write' | 'center' | 'calendar' | 'profiles'
type GenerationMeta = {
  source: string
  platform: PublishPlatform
  accountId?: string
  topic?: string
  tone?: string
}

const VIEWS: {id: PublishView; label: string}[] = [
  {id: 'write', label: '写稿'},
  {id: 'center', label: '发布中心'},
  {id: 'calendar', label: '内容日历'},
  {id: 'profiles', label: '账号画像'},
]

const copyText = async (text: string) => {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

function downloadMarkdown(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], {type: 'text/markdown'}))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function PublishPage() {
  const operations = useOperations()
  const [view, setView] = useState<PublishView>('write')
  const [selectedDraftId, setSelectedDraftId] = useState('')
  const [source, setSource] = useState('')
  const [platform, setPlatform] = useState<PublishPlatform>('xiaohongshu')
  const [tone, setTone] = useState('')
  const [accountId, setAccountId] = useState('')
  const [copy, setCopy] = useState<Copy | null>(null)
  const [video, setVideo] = useState<DraftAsset | undefined>(undefined)
  const [cover, setCover] = useState<DraftAsset | undefined>(undefined)
  const [generatedMeta, setGeneratedMeta] = useState<GenerationMeta | null>(null)
  const [busy, setBusy] = useState(false)
  const [rewriteBusy, setRewriteBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [origin, setOrigin] = useState<PublishHandoff | null>(null)
  // One-shot: consume the handoff once, not again on the second StrictMode mount.
  const handed = useRef(false)
  useEffect(() => {
    if (handed.current) return
    handed.current = true
    const handoff = takePublishHandoff()
    if (!handoff) return
    setOrigin(handoff)
    setSource(handoff.source)
    setPlatform(handoff.platform)
  }, [])

  const availableProfiles = useMemo(
    () => operations.state.profiles.filter(profile => profile.platform === platform),
    [operations.state.profiles, platform],
  )
  const selectedProfile = availableProfiles.find(profile => profile.id === accountId)

  const [previous, setPrevious] = useState<Copy | null>(null)
  const generate = async () => {
    if (!source.trim() || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch('/api/publish/generate', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({source, platform, tone, ...(selectedProfile ? {profile: selectedProfile} : {})}),
      })
      const body = await response.json() as {ok: boolean; result?: Copy; error?: string}
      if (!response.ok || !body.ok || !body.result) throw new Error(body.error || '生成失败')
      setCopy(body.result)
      setPrevious(null)
      setGeneratedMeta({
        source,
        platform,
        ...(selectedProfile ? {accountId: selectedProfile.id} : {}),
        ...(origin?.angle || origin?.title ? {topic: origin.angle || origin.title} : {}),
        ...(tone.trim() ? {tone: tone.trim()} : {}),
      })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  // 按体检意见改：把上一稿和意见一起送回服务端，只改点到的地方；标题和钩子由人定。
  const improve = async () => {
    if (!copy || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch('/api/publish/generate', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({
          source, platform, tone, ...(selectedProfile ? {profile: selectedProfile} : {}),
          revise: {title: copy.title, body: copy.body, tags: copy.tags, hook: copy.hook, review: copy.review ?? []},
        }),
      })
      const body = await response.json() as {ok: boolean; result?: Copy; error?: string}
      if (!response.ok || !body.ok || !body.result) throw new Error(body.error || '改写失败')
      setPrevious(copy)
      setCopy(body.result)
      setNotice('已按体检意见改过，可撤销')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  const copyPlatform = copy?.platform ?? generatedMeta?.platform ?? platform
  const propagation = useMemo(
    () => (copy ? checkPropagation(copy, copyPlatform) : null),
    [copy, copyPlatform],
  )
  // 三成独家干货：结构可以借，数据、案例、金句、实操得是自己的。
  const exclusive = useMemo(
    () => (copy ? exclusiveValue(`${copy.title}\n${copy.hook}\n${copy.body}\n${copy.tags.join(' ')}`) : null),
    [copy],
  )

  // 四级传播体检后的定向改写：用已接通的大模型只修短板，结果仍回填到可编辑结果区。
  const rewriteByPropagation = async () => {
    if (!copy || !propagation || busy || rewriteBusy) return
    if (!propagation.issues.length) {
      setNotice('当前稿已通过四级传播体检，没有需要改的短板')
      return
    }
    setRewriteBusy(true); setError(''); setNotice('')
    try {
      const response = await fetch('/api/publish/rewrite', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({
          source, platform: copyPlatform, tone,
          ...(selectedProfile ? {profile: selectedProfile} : {}),
          copy: {title: copy.title, body: copy.body, tags: copy.tags, hook: copy.hook},
        }),
      })
      const body = await response.json() as {
        ok: boolean
        result?: {copy?: Copy; platform?: PublishPlatform; platformName?: string}
        error?: string
      }
      if (!response.ok || !body.ok || !body.result?.copy) throw new Error(body.error || '改写失败')
      setPrevious(copy)
      setCopy({
        ...body.result.copy,
        platform: body.result.platform ?? copyPlatform,
        platformName: body.result.platformName ?? copy.platformName,
      })
      setNotice('已按四级传播体检改写，可撤销')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setRewriteBusy(false)
    }
  }

  const update = (patch: Partial<Copy>) => setCopy(current => (current ? {...current, ...patch} : current))
  const markdown = copy ? `${copy.title}\n\n${copy.body}\n\n${copy.tags.map(tag => `#${tag}`).join(' ')}` : ''

  const saveDraft = (sendToReview: boolean) => {
    if (!copy || !generatedMeta) return
    setError(''); setNotice('')
    if (!copy.title.trim()) {
      setError('保存前请填写标题')
      return
    }
    let draftId = ''
    const result = operations.commit(current => {
      const draft = createContentDraft({
        source: generatedMeta.source,
        platform: generatedMeta.platform,
        ...(generatedMeta.accountId ? {accountId: generatedMeta.accountId} : {}),
        ...(generatedMeta.topic ? {topic: generatedMeta.topic} : {}),
        ...(generatedMeta.tone ? {tone: generatedMeta.tone} : {}),
        title: copy.title.trim(),
        body: copy.body,
        tags: copy.tags.map(tag => tag.trim()).filter(Boolean),
        hook: copy.hook,
        ...(video ? {video} : {}),
        ...(cover ? {cover} : {}),
      })
      draftId = draft.id
      const added = addContentDraft(current, draft)
      return sendToReview ? transitionContentDraft(added, draft.id, 'in_review') : added
    })
    if (!result.ok && !result.committed) return
    setSelectedDraftId(draftId)
    setView('center')
    if (result.ok) setNotice(sendToReview ? '草稿已保存并送审' : '草稿已保存，可在发布中心继续编辑和送审')
  }

  return (
    <main className="publish-page">
      <PageHeader
        kicker="文案 · 本地草稿与人工发布"
        title="文案发布"
        lede="在本机生成并打磨发布文案，完成审核、排期与人工发布确认；也可以维护内容日历和账号画像。"
        sublede="默认不接第三方自动发布；如需真实平台发布，可在发布中心顶部可选连接 AiToEarn MCP，由你显式确认后提交并回写结果。"
        actions={<PageHeaderLink to="/">返回首页</PageHeaderLink>}
      />

      <nav className="publish-tabs" aria-label="文案发布视图" role="tablist">
        {VIEWS.map(item => (
          <button
            key={item.id}
            id={`publish-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={view === item.id}
            aria-controls={`publish-view-${item.id}`}
            className="publish-tab"
            onClick={() => setView(item.id)}
          >{item.label}</button>
        ))}
      </nav>

      <div className="publish-messages">
        {operations.loadError && <p className="publish-error" role="alert">运营数据读取失败：{operations.loadError.message}。为避免覆盖原数据，本地更改已停用；页面不会自动修复或覆盖损坏的新键。</p>}
        {operations.saveError && <p className="publish-error" role="alert">本地写入失败：{operations.saveError.message}。本次更改仍保留在当前页面内存中，刷新可能丢失。</p>}
        {operations.operationError && <p className="publish-error" role="alert">操作未完成：{operations.operationError.message}</p>}
        {notice && <p className="publish-notice" role="status">{notice}</p>}
      </div>

      <div id={`publish-view-${view}`} role="tabpanel" aria-labelledby={`publish-tab-${view}`}>
        {view === 'write' && (
          <div className="publish-grid">
            <section className="publish-panel publish-panel--source">
              <h2>素材</h2>
              {origin && <p className="publish-origin" role="status">来自选题：<b>{origin.title}</b>{origin.angle ? ` · ${origin.angle}` : ''}</p>}
              <textarea
                className="publish-textarea"
                value={source}
                onChange={event => setSource(event.target.value)}
                placeholder="成片标题、口播稿、功能点或一段文稿。事实越具体，文案越像你写的。"
                spellCheck={false}
              />
              <h2>发布包素材</h2>
              <div className="publish-assets">
                <AssetRow kind="video" label="成片" asset={video} onChange={setVideo} onError={setError} />
                <AssetRow kind="cover" label="封面" asset={cover} ratio={PLATFORM_GUIDANCE[platform].coverRatio} onChange={setCover} onError={setError} />
              </div>
              <p className="publish-hint">只记本机路径，不复制文件、不上传；成片时长会带进作品记录。</p>
              <h2>平台</h2>
              <div className="publish-chips" role="group" aria-label="发布平台">
                {PLATFORMS.map(item => (
                  <button key={item.id} type="button" className="publish-chip" aria-pressed={platform === item.id} onClick={() => setPlatform(item.id)}>{item.name}</button>
                ))}
              </div>
              <label className="publish-field">
                <span>账号画像（可选）</span>
                <select value={selectedProfile?.id ?? ''} onChange={event => setAccountId(event.target.value)}>
                  <option value="">不使用画像</option>
                  {availableProfiles.map(profile => <option key={profile.id} value={profile.id}>{profile.displayName}</option>)}
                </select>
              </label>
              <p className="publish-hint">只列出与当前平台一致的画像；画像提供写作上下文，不代表平台登录。</p>
              <label className="publish-field">
                <span>语气偏好（可选）</span>
                <input value={tone} onChange={event => setTone(event.target.value)} placeholder="例如：冷静、克制，不要感叹号" />
              </label>
              <button type="button" className="publish-go" onClick={() => { void generate() }} disabled={busy || rewriteBusy || !source.trim()}>
                {busy ? '正在生成…' : '生成发布文案'}
              </button>
              <p className="publish-hint">使用「设置 → 发布文案」里接通的本机智能体；没有接通时会把原因显示出来。</p>
              {error && <p className="publish-error" role="alert">{error}</p>}
            </section>

            <section className="publish-panel publish-panel--out">
              <h2>结果</h2>
              {!copy && <p className="publish-empty">生成后可以逐项改，再复制、导出，或保存为本地草稿。</p>}
              {copy && (
                <>
                  <label className="publish-field publish-field--title">
                    <span>标题 · {copy.platformName}</span>
                    <input value={copy.title} onChange={event => update({title: event.target.value})} />
                  </label>
                  <label className="publish-field">
                    <span>正文</span>
                    <textarea className="publish-body" value={copy.body} onChange={event => update({body: event.target.value})} />
                  </label>
                  <label className="publish-field">
                    <span>话题（逗号分隔）</span>
                    <input value={copy.tags.join('，')} onChange={event => update({tags: event.target.value.split(/[,，\s]+/).map(tag => tag.replace(/^#/, '')).filter(Boolean)})} />
                  </label>
                  <label className="publish-field">
                    <span>开场钩子</span>
                    <input value={copy.hook} onChange={event => update({hook: event.target.value})} />
                  </label>
                  {propagation && (
                    <section className="publish-propagation" aria-label="四级传播体检">
                      <div className="publish-propagation__head">
                        <div className="publish-propagation__title">
                          <b>四级传播体检</b>
                          <span className="publish-propagation__overall" data-score={scoreTone(propagation.overall)}>{propagation.overall} 分</span>
                          <span className="publish-propagation__verdict">{propagation.verdict}</span>
                        </div>
                        <button
                          type="button"
                          className="publish-btn publish-btn--primary"
                          disabled={busy || rewriteBusy || propagation.issues.length === 0}
                          onClick={() => { void rewriteByPropagation() }}
                        >{rewriteBusy ? '正在改写…' : 'AI 一键改写'}</button>
                      </div>
                      <div className="publish-propagation__grid" aria-label="四级传播得分">
                        {propagation.levels.map((level, index) => (
                          <div key={level.id} className="publish-propagation__level" data-level={level.id} data-score={scoreTone(level.score)} title={level.fullName}>
                            <div className="publish-propagation__level-top">
                              <span className="publish-propagation__step">{String(index + 1).padStart(2, '0')}</span>
                              <b>{level.name}</b>
                              <em>{level.score}</em>
                            </div>
                            <div className="publish-propagation__bar"><i style={{width: `${level.score}%`}} /></div>
                            <small>{level.verdict}</small>
                          </div>
                        ))}
                      </div>
                      {propagation.issues.length > 0 ? (
                        <>
                          <ul className="publish-propagation__issues">
                            {[
                              ...propagation.levels.flatMap(level => level.issues.slice(0, 1)),
                              ...propagation.levels.flatMap(level => level.issues.slice(1)),
                            ].slice(0, 4).map(issue => (
                              <li key={`${issue.level}-${issue.code}`}>
                                <span className="publish-propagation__tag">{issue.levelName}</span>
                                <div>
                                  <b>{issue.label}</b>
                                  <p>{issue.detail}</p>
                                  <small>改法：{issue.fix}</small>
                                </div>
                              </li>
                            ))}
                          </ul>
                          {propagation.issues.length > 4 && <p className="publish-hint">另有 {propagation.issues.length - 4} 项小问题，AI 改写时会一并处理。</p>}
                        </>
                      ) : (
                        <p className="publish-propagation__ok">四级检查都通过：标题能拦住人、正文接得住、结尾有互动理由、平台规格也合适。发布前再人工通读一遍即可。</p>
                      )}
                      <p className="publish-hint">本机规则实时评估当前稿；AI 改写使用「设置 → 接入」里已接通的大模型，只修短板、不新增素材外事实，改写后仍由你确认再发。</p>
                    </section>
                  )}
                  {copy.review && copy.review.length > 0 && (
                  <div className="publish-review">
                    <div className="publish-review__head">
                      <b>AI 味体检</b>
                      <span>{copy.review.length} 处</span>
                      <button type="button" className="publish-btn" disabled={busy || rewriteBusy} onClick={() => void improve()}>{busy ? '正在改…' : '按建议改'}</button>
                    </div>
                    <ul>
                      {copy.review.map((item, index) => (
                        <li key={`${index}-${item.excerpt.slice(0, 8)}`}>
                          <q>{item.excerpt}</q>
                          <p>{item.issue}{item.fix ? ` · ${item.fix}` : ''}</p>
                        </li>
                      ))}
                    </ul>
                    <p className="publish-hint">只改这几处，标题、钩子和段落结构保留原样。</p>
                  </div>
                  )}
                  {/* 撤销放在体检块外面：改完问题清空时体检块会消失，撤销不能跟着消失。 */}
                  {previous && (
                    <p className="publish-review__undo">
                      已按体检意见改过一次。
                      <button type="button" className="publish-btn" onClick={() => { setCopy(previous); setPrevious(null); setNotice('已复原到上一稿') }}>撤销</button>
                    </p>
                  )}
                  <div className="publish-firsthour">
                    <div className="publish-firsthour__head">
                      <b>三成独家干货</b>
                      <span data-state={exclusive?.passed ? 'ok' : 'todo'}>{(exclusive?.kinds.length ?? 0)}/4 类</span>
                    </div>
                    <p className="publish-firsthour__hint">{exclusive?.hint}</p>
                    <div className="publish-firsthour__subhead">发布后首小时：评论权重高于点赞</div>
                    <ul>
                      {firstHourActions().map(item => <li key={item.at}><em>{item.at}</em>{item.action}</li>)}
                    </ul>
                  </div>
                  <div className="publish-exports">
                    <button type="button" className="publish-btn publish-btn--primary" onClick={() => { void copyText(markdown).then(ok => setNotice(ok ? '已复制全文' : '复制失败，请手动选择')) }}>复制全文</button>
                    <button type="button" className="publish-btn" onClick={() => { void copyText(copy.tags.map(tag => `#${tag}`).join(' ')).then(ok => setNotice(ok ? '已复制话题' : '复制失败')) }}>复制话题</button>
                    <button type="button" className="publish-btn" onClick={() => { downloadMarkdown(`发布文案-${copy.platformName}.md`, markdown); setNotice('已导出 Markdown') }}>导出 Markdown</button>
                    <button type="button" className="publish-btn" onClick={() => saveDraft(false)}>保存草稿</button>
                    <button type="button" className="publish-btn publish-btn--primary" onClick={() => saveDraft(true)}>保存并送审</button>
                  </div>
                  {copy.local && <p className="publish-local">本机智能体未接通，已按素材摘句生成；接通后可在设置里让智能体改写。{copy.warning ? `（${copy.warning}）` : ''}</p>}
                </>
              )}
            </section>
          </div>
        )}

        {view === 'center' && (
          <DraftCenter
            drafts={operations.state.drafts}
            works={operations.state.works}
            selectedId={selectedDraftId}
            onSelect={setSelectedDraftId}
            commit={operations.commit}
            notify={setNotice}
          />
        )}
        {view === 'calendar' && <ContentCalendar drafts={operations.state.drafts} />}
        {view === 'profiles' && <ProfileManager profiles={operations.state.profiles} commit={operations.commit} notify={setNotice} />}
      </div>
    </main>
  )
}
