# 运营数据落库方案

RUOK 的运营分析数据现在存在浏览器 localStorage 里，是一块坏地基。本文记录问题、方案与实施阶段，供后续迭代对照。

参考对象是开源项目 [mdldm-maitian](https://github.com/CzzzzzzJ/mdldm-maitian)（MIT）的多平台发布中控与数据监控实现；本文只借鉴其存储与调度思路，不引入它的浏览器接管方式，也不做自动发布。

## 现状问题（附代码位置）

| 问题 | 位置 | 后果 |
| --- | --- | --- |
| 写盘失败仍返回 `committed: true` | `src/operations/useOperations.ts` | 界面显示已录入，刷新即丢 |
| 数据按 origin 隔离 | `vite.config.ts`（开发 3118）、`desktop/service.mjs`（打包 3119，`strictPort: false`） | 端口漂移后用户看到「数据全没了」 |
| 整块覆盖写、单 key | `src/operations/storage.ts` | 无增量、无历史、无回滚 |
| 只有单快照 | `src/analytics/model.ts`（`metricsCapturedAt`） | 做不了趋势与同期对比 |
| 导入无去重键 | `src/analytics/AnalyticsPage.tsx` | 重复导入直接翻倍 |
| schema `.strict()` + `version: 1` | `src/operations/storage.ts` | 加字段必须同时写迁移，否则老库判为 invalid 并禁止提交 |
| 平台名空格不一致 | 外部数据常见 `B站`，本项目为 `B 站` | 字符串直接比对必然失败 |

## 决策

1. **运营数据落 `node:sqlite`**，放 `standardDataRoot()` 下（`%APPDATA%\RUOK`），不进工程目录，避免被存储清理带走。
2. **幂等键 `(day, platform, platform_work_id)`**：同一天同一平台同一作品重复采集只更新，不新增。
3. **第一阶段不接任何平台**：入口只有手动录入与 CSV 导入。采集器后加，但库与键先定好。
4. **平台名不做字符串猜测**：显式维护「平台 id ↔ 中文名」映射，导入时双向归一。
5. **缺失值一律 `null`**：入库前统一成 0 或整行跳过，禁止 `NaN` 进入指标计算。
6. **localStorage 保留为降级读**，以 sqlite 为准；`works` 迁完后 `drafts`/`profiles` 暂不迁（体积小、无时间序列需求）。

已实测：Electron 41.10.7 内嵌 Node 24.18.0，`node:sqlite` 可用（`DatabaseSync` 建表/写入/查询通过）。零新增 npm 依赖。

## 数据模型

```
metric_snapshots(day, platform, platform_work_id, work_id,
                 views, likes, comments, saves, shares,
                 extra_json, source, collected_at)
  PRIMARY KEY (day, platform, platform_work_id)

account_followers(day, platform, total, gain, loss, source, collected_at)
  PRIMARY KEY (day, platform)

collect_runs(id, platform, started_at, finished_at, status, error)
meta(key, value)          -- schema 版本
```

与现有前端字段的对应：`favorites` 对应 `Work.saves`；`Work` 需新增 `platformWorkId` 与 `extra`；`followers.total`（账号总量）与 `Work.follows`（该条作品涨粉）语义不同，不可混用。

## 实施阶段

**阶段 1a（服务端）**：`server/metrics/` 下建库、schema、迁移、导入器、API 与测试；`server/standard/api.ts` 挂 `/api/metrics/` 前缀。迁移用 `PRAGMA user_version` + 增量补列（比参考项目多一个显式版本号）。

**阶段 1b（前端）**：`WorkSchema` 升 `version: 2` 并写 1→2 内存迁移；`Work` 增字段；分析页优先读 API，失败回落 localStorage；CSV 导入改走服务端。

**阶段 2（试点采集）**：先做风险最低的 X 公开帖与 B站公开数据；用 playwright-core 的 `launchPersistentContext` 复用用户已登录会话（profile 放 `standardDataRoot()`），不落任何 cookie 到文件。失败保留上次成功数据。

**阶段 3（扩展）**：抖音、小红书、视频号、快手、知乎。小红书采用最保守策略：只读已渲染 DOM、不调它的接口、低频。

## 明确不做

- 外部 Chrome + 远程调试端口 + `chrome.tabs/debugger` 仿真层（那是为兼容浏览器插件，本项目无插件资产）
- 浏览器插件分发
- 自动点击发布、互动自动化（违背本项目「你自己发」的产品边界）
- 从用户机器上读取第三方插件的代码

## 风险

- 采集依赖平台页面结构，改版即失效；每平台必须有 fixture 测试与「整批拒收」策略，不写脏数据。
- 登录态过期是最常见故障，必须有「去登录」入口与状态提示，否则用户只会看到数据不再更新。
- `version: 2` 之后旧客户端打不开新数据；单机自用场景可接受，但迁移必须写，不能直接拒绝加载。