import { useRef, useState, type ChangeEvent } from 'react'
import { Upload } from 'lucide-react'
import {
  CRM_PLATFORMS,
  CRM_SOURCE_TYPES,
  type CrmPlatform,
  type CrmSourceType,
  type CrmState,
} from './model.ts'
import { importLeadsFromText, type ImportReport } from './import.ts'
import type { CrmFlash, CrmMutate } from './crm-format.ts'
import BrandIcon from '@/workspace/BrandIcon'

type Props = {
  state: CrmState
  mutate: CrmMutate
  flash: CrmFlash
}

const SAMPLE = [
  '昵称,平台,来源类型,来源作品,互动内容,联系方式,标签,时间',
  '小鹿爱剪辑,小红书,评论,3 步做出高级感片头,"教程能出详细版吗？",,,',
  '阿哲,抖音,私信,AI 口播怎么不假,"这套多少钱？什么时候能开始？",wx_azhe,,',
  'Mia,视频号,评论,3 步做出高级感片头,"已收藏，太有用了！",,,',
  '小鹿爱剪辑,小红书,评论,3 步做出高级感片头,"跟着做了一遍，还是卡在转场",,,',
].join('\n')

const FORMAT_LABELS: Readonly<Record<string, string>> = {
  json: 'JSON',
  csv: 'CSV 表格',
  tsv: 'TSV 表格',
  markdown: 'Markdown 表格',
  text: '逐行文本',
  empty: '空内容',
}

export default function CrmImportTab({ state, mutate, flash }: Props) {
  const [text, setText] = useState('')
  const [platform, setPlatform] = useState<CrmPlatform>('douyin')
  const [sourceType, setSourceType] = useState<CrmSourceType>('comment')
  const [fileName, setFileName] = useState('')
  const [report, setReport] = useState<ImportReport | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (file.size > 2_000_000) {
      flash('文件超过 2MB，请拆分后再导入')
      event.target.value = ''
      return
    }
    try {
      const content = await file.text()
      setText(content)
      setFileName(file.name)
      flash(`已读取 ${file.name}，点「解析并导入」生效`)
    } catch {
      flash('读取文件失败，请确认文件是文本格式')
    }
    event.target.value = ''
  }

  const handleImport = () => {
    if (!text.trim()) {
      flash('先粘贴内容或选择要导入的文件')
      return
    }
    const result = importLeadsFromText(state, text, {
      defaultPlatform: platform,
      defaultSourceType: sourceType,
      now: Date.now(),
      rules: state.tagRules,
    })
    mutate(() => result.state)
    setReport(result.report)
    const changed = result.report.added + result.report.merged
    flash(changed > 0 ? `导入完成：新增 ${result.report.added}，合并 ${result.report.merged}` : '没有导入新的客户或记录')
  }

  return (
    <div className="crm-tab-grid">
      <section className="crm-panel crm-form-panel" aria-label="导入线索">
        <h2>导入评论 / 私信 / 线索</h2>
        <p className="crm-hint">
          支持 CSV、TSV、Markdown 表格、JSON 数组和逐行文本。表头可用中文或英文：昵称、平台、来源类型、来源作品、互动内容、联系方式、标签、时间等。
          同一平台下账号、联系方式、昵称或评论内容相同会合并到原客户，不重复建档。
        </p>
        <div className="crm-detail__grid">
          <label className="crm-field">
            <span>未写平台时默认归到</span>
            <div className="crm-select-wrap">
              <BrandIcon id={platform} size={15} className="crm-select-wrap__icon" />
              <select value={platform} onChange={event => setPlatform(event.target.value as CrmPlatform)}>
                {CRM_PLATFORMS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </div>
          </label>
          <label className="crm-field">
            <span>未写来源类型时默认为</span>
            <select value={sourceType} onChange={event => setSourceType(event.target.value as CrmSourceType)}>
              {CRM_SOURCE_TYPES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        </div>
        <label className="crm-field">
          <span>粘贴内容{fileName ? `（已读取 ${fileName}）` : ''}</span>
          <textarea
            className="crm-import-text"
            rows={10}
            value={text}
            onChange={event => setText(event.target.value)}
            placeholder={SAMPLE}
          />
        </label>
        <div className="crm-actions">
          <button type="button" className="crm-btn crm-btn--go" onClick={handleImport}><Upload size={14} />解析并导入</button>
          <button type="button" className="crm-btn" onClick={() => { setText(SAMPLE); setFileName('') }}>填入示例</button>
          <button type="button" className="crm-btn" onClick={() => fileRef.current?.click()}>选择文件</button>
          <input ref={fileRef} className="crm-file-input" type="file" accept=".csv,.tsv,.txt,.md,.json" onChange={event => void readFile(event)} aria-label="选择要导入的文件" />
        </div>
        <p className="crm-hint">
          数据只写入本机客户池，不会自动给客户发消息，也不会替你群加微信；导入后仍需人工确认再在平台内回复。
        </p>
      </section>

      <section className="crm-panel" aria-label="导入结果">
        <h2>导入结果</h2>
        {report ? (
          <div className="crm-report">
            <div className="crm-report__grid">
              <div><span>格式</span><strong>{FORMAT_LABELS[report.format] ?? report.format}</strong></div>
              <div><span>新增客户</span><strong>{report.added}</strong></div>
              <div><span>合并到原客户</span><strong>{report.merged}</strong></div>
              <div><span>跳过（无变化）</span><strong>{report.skipped}</strong></div>
              <div><span>自动打标签</span><strong>{report.autoTagged}</strong></div>
              <div><span>客户池总数</span><strong>{state.customers.length}</strong></div>
            </div>
            {report.warnings.length > 0 && (
              <div className="crm-warnings">
                <h3>注意事项（{report.warnings.length}）</h3>
                <ul>
                  {report.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}
                </ul>
              </div>
            )}
            <p className="crm-hint">可切换到「客户池」查看新增与合并后的档案、自动标签和画像。</p>
          </div>
        ) : (
          <p className="crm-empty">还没有导入记录。可以先点「填入示例」看看解析和合并效果。</p>
        )}
      </section>
    </div>
  )
}
