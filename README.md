# RUOK

RUOK 是本地视频工具：通用剪辑、录屏运镜与智能体出片。编辑不需要账号，工程与素材都留在本机。当前只维护 **Windows x64 安装版**，不提供 macOS 构建。

代码基线是 OpenTake Standard 1.1.3（AGPL-3.0-only）。本仓库是冻结基线后的独立演进，不再合并上游代码，也不连接上游更新服务或 Pro 服务。上游来源、逐项改动与许可说明见 [RUOK-PROVENANCE.md](RUOK-PROVENANCE.md)。

## 2.12.0 更新

- 对标蒸馏新增「标题句式库」：把爆款榜与频道作品的标题归纳成数字清单式、时间承诺式、反常识式、提问式、对比反差式、结果前置式六种句式，带条数与代表标题，每行可一键复制按该句式起的标题（拆解用，不逐字照抄）。
- 智能选题新增两个复刻角度：「跨界移植」（把别的赛道验证过的骨架搬过来）与「旧母题换壳」（跑过的选题换新案例、新切口再讲一次），标题、钩子、大纲、建议形式全套齐备。
- 选题篮新增「换壳」：对存过、跑过的旧选题给一份换壳清单——保留被验证过的标题句式与情绪落点，只换新切口、新案例、新形式，按存下的时间提示「够不够一批新观众」，清单一键复制。
- 每条选题新增「互动设计」：讨论缺口（故意留两成给评论区）、A / B 二选一提问、可直接复制的置顶评论，三项一起写进「复制脚本」。
- 文案发布新增「三成独家干货」检查（数据 / 案例 / 金句 / 实操至少命中两类）与「发布后首小时」四步动作：置顶补充、固定二选一、逐条回复反问、把高赞追问转成下一期选题。
- 保留 2.11.0 全部能力：钩子五心法、开头赛马 5 条、钩子自检 4 项、首帧大字。

## 2.11.0 更新

- 开场钩子按「黄金 3 秒钩子公式」的五条心法生成：零铺垫（第一句直接抛结论）、数字 + 痛点（具体数字召唤目标人）、好奇缺口（先给常识再反转）、双通道（文字 + 首帧大字）、开头赛马；规则生成按心法挑模板，模型提示词逐条要求。
- 每条选题新增「开头赛马」：同一条脚本自动给 5 条不同心法的备选开场，展开即可对比、写进「复制脚本」，供前 3 秒小流量测点击。
- 每条选题新增「钩子自检」：按不自我介绍、3 秒交代主题（45 字内）、自带悬念或利益、数字或点名痛点四项打分，不通过时给出具体改法。
- 选题卡新增「首帧大字」：把标题压到 12 字以内（标题带冒号时取冒号后的结论），配合钩子做画面 + 字幕双通道。
- 保留 2.10.0 全部能力：小红书首屏评论直连、B 站公开评论、多平台链接直连样本、评论区未解决问题闭环与规则 10 条。

## 2.10.0 更新

- 智能选题新增「小红书首屏评论」直连采集：贴 1–5 篇带 `xsec_token` 的完整笔记链接，复用已登录的持久化浏览器会话只读笔记页首屏已渲染的公开评论（不滚动加载更多、不调签名接口），每篇 5–50 条（默认 20）、按点赞排序；需先在运营分析点「登录小红书」扫码，首屏没有评论时会保留笔记样本并给出提示；评论同样自动识别为「评论区未解决问题」并可一键生成选题。
- 保留 2.9.0 全部能力：B 站公开评论直连、多平台链接直连样本（B 站 / X / 抖音 / 小红书）、有数据依据时规则选题 10 条。

## 2.9.0 更新

- 智能选题新增「多平台链接直连采集（B 站 / X / 抖音 / 小红书）」：在评论证据面板贴作品/帖子/笔记链接（可选 UID / 主页）即可把公开内容采成爆款样本证据并带入选题，不写运营库、不需要第三方数据服务；小红书需先在运营分析扫码登录，TikTok 暂无公开匿名接口仍走数据包导入。
- 智能选题新增「B 站公开评论」直连采集：贴 1–5 个作品链接 / BV 号 / av 号，走 B 站公开一级评论接口（优先 wbi 热度接口、失败回退旧接口），按点赞排序、过滤空内容，不需要登录或 API Key；评论同样自动识别为「评论区未解决问题」并可一键生成选题。
- 规则选题在有数据依据（对标蒸馏、评论证据、未解决问题等）时也生成 10 条，与模型生成口径一致；没有依据时保持 6 条。

- 智能选题补齐「评论区未解决问题 → 选题」闭环：自动识别评论里的提问/求助（中英文都支持、按原话去重、按点赞排序），在证据包里列为「评论区未解决问题」，点一条或点「一键全部出选题」直接生成最多 10 条回应这些问题的选题，标题回应提问、依据引用原话与点赞数，并挂回原视频。
- 未解决问题同步写入选题依据：模型生成 10 条带依据选题时会收到问题清单并被要求至少一半选题直接回应它们；规则生成的普通一批仍按对标爆款/高赞评论/需求分组引用依据，缺口选题则逐条引用对应提问。
- 运营分析的对标蒸馏新增 B 站 UP 主：贴空间链接或 UID（最多 5 个、每个 5–50 条最近公开作品），走 B 站公开接口不需要登录或 API Key；按同样的时长分档中位数、标题句式、标题高频词计算，并排出跨 UP 主爆款榜，结果与 YouTube 蒸馏共用本机历史，可直接带入智能选题；两个平台的蒸馏输入分开记住。
- 智能选题的「评论证据 / 导入数据包」新增 Reddit 公开采集：贴社区名（如 `r/LocalLLaMA`，取近一月热帖作爆款样本）或帖子链接（抓公开一级评论，最多 5 个目标），走 Reddit 公开 JSON，不需要登录或 API Key；评论同样自动识别为「评论区未解决问题」并可一键生成选题。
- 清理原生窗口标题栏里与页面顶栏重复的「RUOK + 版本号」，只保留应用内顶栏的品牌标识。
- 所有平台下拉框统一显示平台 LOGO：文案发布账号画像、客户池筛选、新增客户、客户详情、导入线索、看板筛选、作品录入、平台采集、每日采集与账号粉丝；支持鼠标与键盘操作，并适配三套主题。
- 完成 15 轮界面与交互优化：统一首页、选题、发布、客户运营、分析看板、阅读器、口播、风格库、动效、环境检查、剪辑台工程页与 404 页的页头、层次和空错状态。
- 原色、浅色、烟褐三套主题完成收口：系统设置、Agent 与模型面板、导出弹窗、首次启动选智能体、录屏指南、更新与部署弹窗、等待进度层等均完成主题适配，修复残留蓝绿/冷黑色块与低对比度控件。
- 首页左上角新增当前版本号显示（读取应用版本），后续更新可直接看到版本变化。
- 智能选题新增「评论证据 / 导入数据包」：可导入 viral-topic-distill 的 insights.json、原始评论 JSON、CSV/TSV 或 Markdown 笔记，本机保留最近 5 份，并与 YouTube 对标蒸馏依据合并带入选题。
- 新增 YouTube 公开高赞一级评论抓取（官方 Data API，1–5 个视频、每视频 5–50 条），按点赞排序、跨视频去重；可读公开评论，不抓楼中楼，API Key 只在本机复用且不写入证据包。
- 规则与模型选题都会引用高赞评论、评论需求分组作依据，并给出「建议形式」；选题卡、选题篮和写稿素材同步展示建议内容形式。
- 热点取词源替换为 10 个 AI 电影 / AI 漫剧技术与创作方向平台：国内娱乐资本论、智东西、量子位、新智元、雷峰网，海外 AWN 生成式AI、Cartoon Brew、No Film School、Variety AI、ComfyUI Blog。

## 下载安装（普通用户）

到 [Releases](https://github.com/amxile0316/ruok/releases/latest) 下载 `RUOK-Setup-<version>-x64.exe` 双击安装。安装包未签名，若出现「Windows 已保护你的电脑」，点「更多信息 → 仍要运行」。升级与卸载都会保留工程和配置。

## 系统要求

- Windows 10 22H2 x64 或 Windows 11 x64
- 源码运行：Node.js 24.15.0 或更新的 24.x（含 npm）
- 出片与录制：Python 3 + numpy、FFmpeg / ffprobe、Playwright 锁定版本的 Chromium
- 打包原生录制/合成组件：Visual Studio C++ 生成工具（含 MSVC x64 与 Windows SDK）

## 从源码运行

```sh
npm ci
npm --prefix vendor/openscreen ci --ignore-scripts
node scripts/build-desktop-ui.mjs
npm start
```

`npm run typecheck` 单独验证 TypeScript。`npm run build:native` 编译 Windows 原生录制/合成组件，缺少 MSVC 工具链时会明确报错。`npm test` 需要先装好依赖与 Chromium；本地没有 `unzip` 时源码包用例会自动改用系统 `tar`。

## 构建 Windows 安装包

```sh
npm run build
npm run build:installer
```

产物是 `RUOK-Setup-<version>-x64.exe`。默认不签名，首次运行会出现「Windows 已保护你的电脑」，点「更多信息 → 仍要运行」即可。构建细节见 [BUILD-WINDOWS.md](BUILD-WINDOWS.md) 与 [WINDOWS-INSTALLER.md](WINDOWS-INSTALLER.md)。

签名链路保留但当前不启用：Azure Trusted Signing 的七个参数（3 个 Secret + 4 个 Variable）齐备时会自动签名，缺任意一项都按未签名构建，不影响打包。参数说明见 [RUOK-PROVENANCE.md](RUOK-PROVENANCE.md) 与工作流文件。

## 功能

| 能力 | 状态 |
| --- | --- |
| 通用剪辑：不用风格 / 上传视频 / 给文案 / 时间线 | 有 |
| 录屏运镜、时间线、成片导出 | 有，需另装 OpenScreen 2.1.2 或兼容版本 |
| 智能体接入：命令行账号登录与 API 密钥 | 有，支持 Codex、Kimi、MiniMax Code 等 |
| 口播剪辑 | 有：素材直接转写或导入 SRT、逐字稿拆句、删静音与口误、SRT/VTT/剪切清单导出、一键落轨成片 |
| 文案发布 | 有：本机智能体按平台生成，复制或导出 Markdown |
| 运营分析 | 有：手动录入或 CSV 导入，单条面板、对比、归因与建议 |
| 动效库、链接读取、智能选题 | 有 |
| 风格库 | 100 个目录可用，部分预览尚未渲染 |
| Claude Code | 默认关闭，可在设置中启用 |

本仓库不包含上游 Pro 的授权、入口与更新服务，也没有付费墙。

口播转写用的是安装包内已有的 whisper.cpp 引擎，语音模型（ggml-small-q8_0，约 264 MB）也随安装包一起装进来，所以装完就能离线转写，识别全在本机跑，素材不外发。安装包因此从约 625 MB 涨到约 890 MB。

## 界面预览

![RUOK 首页](screenshots/home.png)

![RUOK 通用剪辑](screenshots/general.png)

![RUOK 文案发布](screenshots/publish.png)

![RUOK 风格库](screenshots/styles.png)

截图来自 Windows x64 的 2.2.1 实机构建。录屏运镜需另装 OpenScreen，未在此展示。

## 智能体接入

设置 → 智能体接入，统一选择「命令行 · 账号登录」或「API 密钥」。Windows 上 API 密钥以当前用户的 DPAPI 加密保存，不写明文；地址与密钥只在启动本次智能体时传入，不改 `~/.codex`、`~/.claude`。第三方接口以亮紫提醒，测试通过后可使用。Codex API 必须兼容 OpenAI Responses，Claude Code API 必须兼容 Anthropic。

Claude Code 默认关闭，其 Windows 出片沙盒尚未适配，不计入可出片接入。真实接入结果以本机「测试连接」为准。

## 数据与隐私

默认不采集使用行为。仓库未配置更新源（`upgrade.json` 的 `endpoint` 为空），程序不会发起更新请求。工程保存在本机，Windows 默认目录为 `%USERPROFILE%\Videos\RUOK Projects`；卸载程序时不要删除工程目录。使用智能体或第三方接口时，任务内容会发送给你选择的提供方。

## 许可与署名

源码使用 AGPL-3.0-only，详见 [LICENSE](LICENSE)。OpenTake 名称与 T 图标的商标边界见 [TRADEMARK.md](TRADEMARK.md)，不随代码授权。第三方组件署名见 [NOTICE](NOTICE) 与 `THIRD-PARTY-LICENSES.json`。

仓库根目录还保留 1.1.0–1.1.3 的上游发布说明与交接文档，仅作来源追溯，不适用于 RUOK 的构建、更新与支持范围。

## English

RUOK is a local video editor for Windows x64: general editing, screen-recording motion and agent-assisted generation. It is an independent continuation frozen at OpenTake Standard 1.1.3 under AGPL-3.0-only, with no upstream updates and no Pro service. Build with Node.js 24.x (`npm ci`, `npm --prefix vendor/openscreen ci --ignore-scripts`, `node scripts/build-desktop-ui.mjs`) and start with `npm start`. Installers are unsigned. See [RUOK-PROVENANCE.md](RUOK-PROVENANCE.md) for the modification record.