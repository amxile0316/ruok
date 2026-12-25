// Added by the RUOK fork on 2026-12-25: 创意库页面（内置 100 条起号创意，可筛选、复制开拍脚本、存进选题篮）。
import { useCallback, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Ban, Check, Copy, Search } from 'lucide-react'
import {
  CAPABILITY_COPY, IDEAS, IDEA_FILTERS, TOPIC_BASKET_KEY, countIdeas, filterIdeas, groupIdeas,
  ideaScript, mergeBasketTopic, type CreativeIdea, type IdeaFilter,
} from './idea-library'
import { copyText } from '@/workspace/clipboard'
import { PageHeader, PageHeaderLink } from '@/workspace/PageHeader'
import './ideas.css'

function readBasket(): unknown[] {
  try {
    const raw = window.localStorage.getItem(TOPIC_BASKET_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch { return [] }
}

function basketTitles(): string[] {
  return readBasket().flatMap(item => (item && typeof item === 'object' && typeof (item as { title?: unknown }).title === 'string' ? [(item as { title: string }).title] : []))
}

export default function IdeasPage() {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<IdeaFilter>('all')
  const [notice, setNotice] = useState('')
  const [copied, setCopied] = useState(0)
  const [kept, setKept] = useState<readonly string[]>(basketTitles)
  const timer = useRef<number | undefined>(undefined)

  const flash = useCallback((text: string) => {
    setNotice(text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNotice(''), 2400)
  }, [])

  const counts = useMemo(() => countIdeas(IDEAS, query), [query])
  const groups = useMemo(() => groupIdeas(filterIdeas(IDEAS, filter, query)), [filter, query])

  const copyScript = async (idea: CreativeIdea) => {
    const ok = await copyText(ideaScript(idea))
    setCopied(ok ? idea.no : 0)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(0), 2000)
    flash(ok ? `已复制 #${String(idea.no).padStart(2, '0')} 的开拍脚本` : '复制失败，可以手动选中文字复制')
  }

  const keep = (idea: CreativeIdea) => {
    const existing = readBasket()
    const { list, duplicate } = mergeBasketTopic(existing, idea, Date.now())
    if (duplicate) { flash('选题篮里已经有这一条'); return }
    try {
      window.localStorage.setItem(TOPIC_BASKET_KEY, JSON.stringify(list))
      setKept(basketTitles())
      flash('已存进选题篮，去智能选题就能看到')
    } catch { flash('存不进去：本地存储不可用') }
  }

  return <main className="ideas-page">
    <PageHeader
      kicker="创意 · 内置 100 条"
      title="创意库"
      lede="十个方向的短视频创意，每条写了画面长什么样、为什么能留住人、适合什么赛道，以及有什么版权或功效上的坑。挑一条复制开拍脚本，或直接存进选题篮。"
      sublede="创意整理自公开流传的起号清单，只保留画面与方法，不复制原文。能力标记只回答一件事：这条画面能不能由 RUOK 自己渲染出来。出片是 HTML 逐帧渲染（文字、图形、动效），纯图形与信息图能直接做；需要写实奇观、角色表演的，画面交给外部视频模型生成，RUOK 负责分镜、剪辑与审片机检。"
      actions={<PageHeaderLink to="/">返回首页</PageHeaderLink>}
    />

    <section className="ideas-tools" aria-label="搜索与筛选">
      <label className="ideas-search">
        <Search size={15} aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder="搜画面、赛道或方向，例如 微缩 / 复利 / 美妆"
          onChange={event => setQuery(event.target.value)}
        />
      </label>
      <div className="ideas-filters" role="group" aria-label="按出片能力和合规提示筛选">
        {IDEA_FILTERS.map(item => <button
          key={item.id}
          type="button"
          className={filter === item.id ? 'ideas-chip ideas-chip--on' : 'ideas-chip'}
          aria-pressed={filter === item.id}
          onClick={() => setFilter(item.id)}
        >{item.label}<span className="ideas-chip__count">{counts[item.id]}</span></button>)}
      </div>
    </section>

    {notice && <p className="ideas-notice" role="status">{notice}</p>}

    {groups.length === 0
      ? <section className="ideas-empty">
        <h2>没有匹配的创意</h2>
        <p>换成更短的词试试，比如「微缩」「宠物」「科普」，或者把筛选切回全部。</p>
      </section>
      : groups.map(group => <section className="ideas-group" key={group.direction.id} aria-labelledby={`ideas-group-${group.direction.id}`}>
        <header className="ideas-group__head">
          <div>
            <h2 id={`ideas-group-${group.direction.id}`}>{group.direction.label}</h2>
            <p>{group.direction.line}</p>
          </div>
          <span className="ideas-group__count">{group.ideas.length} 条</span>
        </header>
        <ul className="ideas-cards">
          {group.ideas.map(idea => <li key={idea.no}>
            <article className="ideas-card">
              <div className="ideas-card__head">
                <span className="ideas-card__no">{String(idea.no).padStart(2, '0')}</span>
                <h3>{idea.title}</h3>
                <span className={`ideas-card__cap ideas-card__cap--${idea.capability}`}>{CAPABILITY_COPY[idea.capability].label}</span>
              </div>
              <p className="ideas-card__scene">{idea.scene}</p>
              <dl className="ideas-card__meta">
                <div><dt>为什么有效</dt><dd>{idea.why}</dd></div>
                <div><dt>适合</dt><dd>{idea.fit}</dd></div>
              </dl>
              {idea.risk && <p className="ideas-card__risk"><Ban size={13} aria-hidden="true" /><span>{idea.risk}</span></p>}
              <div className="ideas-card__actions">
                <button type="button" className="ideas-btn" onClick={() => void copyScript(idea)}>
                  {copied === idea.no ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  {copied === idea.no ? '已复制' : '复制开拍脚本'}
                </button>
                <button type="button" className="ideas-btn" onClick={() => keep(idea)} disabled={kept.includes(idea.title)}>
                  {kept.includes(idea.title) ? '已在选题篮' : '存进选题篮'}
                </button>
                {idea.capability === 'local' && <Link className="ideas-btn ideas-btn--go" to="/general">用这条出片</Link>}
              </div>
            </article>
          </li>)}
        </ul>
      </section>)}

    <footer className="ideas-foot">
      <p>十条方向各十条，一共 100 条。先挑一条跟手头账号或生意最沾边的做出来看数据，别一天换一个方向——账号标签一乱就白忙。</p>
      <p>合规提示的条目不是不能做，是发布前要改：去掉注册商标和版权角色、功效表述不写治疗、真人照片先拿授权、科普数据自己核一遍。</p>
      <nav><Link to="/topics">去智能选题</Link><span aria-hidden="true">·</span><Link to="/styles">看风格库</Link><span aria-hidden="true">·</span><Link to="/general">新建通用剪辑</Link></nav>
    </footer>
  </main>
}
