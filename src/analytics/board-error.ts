/** 把看板接口返回的底层错误翻成用户能照着处理的中文说明，原始信息折叠保留。 */
export type BoardErrorCopy = {
  title: string
  message: string
  detail: string | null
}

export function explainBoardError(raw: string): BoardErrorCopy {
  const text = String(raw ?? '').trim()
  const lower = text.toLowerCase()
  if (/disk i\/o error|i\/o error|database is locked|sqlite_busy/.test(lower)) {
    return {
      title: '本机运营库暂时无法读取',
      message: '可能是数据文件被占用或当前账号没有读写权限。请确认 RUOK 的数据目录可写，再点重试。',
      detail: text || null,
    }
  }
  if (/failed to fetch|network|econnrefused|timeout|aborted/.test(lower)) {
    return {
      title: '连不上本机运营服务',
      message: '请确认 RUOK 本机服务已启动并且端口可以访问，然后重试。',
      detail: text || null,
    }
  }
  if (!text) {
    return {
      title: '运营看板暂时无法读取',
      message: '没有拿到看板数据，请稍后重试。',
      detail: null,
    }
  }
  return {
    title: '运营看板暂时无法读取',
    message: '读取数据时遇到问题，可以重试；如果仍然失败，请先到「分析与录入」手动录入或导入 CSV。',
    detail: text,
  }
}
