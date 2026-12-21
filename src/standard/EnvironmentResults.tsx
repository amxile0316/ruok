import type {EnvironmentCheck} from '../../shared/creation-tools'
import './environment-results.css'

/** 失败信息第一行通常是给用户看的原因，其余是命令输出，折叠起来避免刷屏。 */
function splitFailure(message = '') {
  const [first = '', ...rest] = message.split(/\r?\n/)
  return {headline: first.trim() || '检查未通过', detail: rest.join('\n').trim()}
}

export function EnvironmentResults({value}:{value:EnvironmentCheck}) {
 return <section className="env-check" aria-label="出片工具检查" aria-live="polite">
  {!value.ok && <p className="env-check__lead" style={{color:'var(--ruok-warning)'}}>先准备好以下工具，再开始做片。填写的内容已保留。</p>}
  {value.ok && value.items.length === 0 && <p className="env-check__ready">所有出片工具已就绪。</p>}
  {value.items.length > 0 && <ul className="env-check__list">
   {value.items.map(item => {
    if (item.ok) return <li key={item.id} className="env-check__item">
     <div className="env-check__row">
      <span className="env-check__mark" aria-hidden="true">✓</span>
      <span className="env-check__label">{item.label}</span>
      <span className="env-check__state env-check__state--ok">通过</span>
     </div>
     <div className="env-check__body">
      <p className="env-check__value">{item.version}</p>
      {item.path && <p className="env-check__path">{item.path}</p>}
     </div>
    </li>
    const {headline, detail} = splitFailure(item.message)
    return <li key={item.id} className="env-check__item env-check__item--warn">
     <div className="env-check__row" style={{color:'var(--ruok-warning)'}}>
      <span className="env-check__mark" aria-hidden="true">!</span>
      <span className="env-check__label">{item.label}</span>
      <span className="env-check__state env-check__state--warn">需要处理</span>
     </div>
     <div className="env-check__body">
      <p className="env-check__summary">{headline}</p>
      {item.install && <p className="env-check__install">{item.install}</p>}
      {detail && <details className="env-check__detail">
       <summary>技术信息（{detail.split(/\r?\n/).length} 行）</summary>
       <pre>{detail}</pre>
      </details>}
     </div>
    </li>
   })}
  </ul>}
 </section>
}
