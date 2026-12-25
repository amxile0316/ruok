# RUOK 分支来源与修改说明

- 上游仓库：https://github.com/saf1102/opentake-standard
- 上游版本：OpenTake Standard v1.1.3
- 上游标签：`desktop-v1.1.3-2026111001`
- 上游提交：`9af159999bca06c125f767aafd1006348d1d3091`（2026-11-09，README：下载链接换成 1.1.3）
- 版本线：RUOK 自 **2.0.0** 起使用独立版本号（`package.json`），上游基线固定为 OpenTake Standard 1.1.3。基线字符串只在 `src/settings/ruok-version.ts` 的 `UPSTREAM_BASELINE` 维护一次，关于页按 `package.json` 显示「RUOK 2.1.0（基于 OpenTake Standard 1.1.3）」。桌面端、安装包与启动上报均读 `package.json`，更新通道保持关闭。
- 本地目录：`ruok/`
- 本地分支：`ruok/main`（从 `main` 建立，保留完整 Git 历史）
- 改造日期：2026-11-17
- 许可：AGPL-3.0-only（见 `LICENSE`）。OpenTake 名称与 T 图标不随代码授权（见 `TRADEMARK.md`）。

## 1. 分支建立方式

```sh
git clone https://github.com/saf1102/opentake-standard.git ruok
cd ruok
git switch -c ruok/main
```

`origin` 仍指向上游仓库，便于后续查看/合并上游历史；本地迭代在 `ruok/main` 上进行。发布前建议把 `origin` 改名为 `upstream`，并添加自己的发布仓库为 `origin`。

## 2. 修改范围

所有被修改的源文件顶部均带有：

```text
Modified by the RUOK fork on 2026-11-17: ...
```

JSON、Markdown、二进制资源等无法安全插入注释的文件，以本文件作为 AGPL §5a 的修改记录。

### 2.1 应用标识与构建配置

- `package.json`：包名 `opentake-standard` → `ruok`，描述改为 RUOK。
- `desktop/distribution.cjs`：`APP_NAME` → `RUOK`，`APP_ID` → `top.ruok.app`，项目目录 → `RUOK Projects`。
- `desktop/platform.cjs`：用户数据目录 → `%APPDATA%/RUOK`（macOS 对应 Application Support/RUOK）。
- `desktop/policy.cjs`：随 `APP_NAME` 生效。
- `desktop/builder.config.cjs`：`appId`、`productName`、macOS `CFBundleDisplayName/CFBundleName`、图标路径。
- `desktop/installer.builder.config.cjs`：安装器 `productName`、`executableName`、`artifactName`、图标。
- `desktop/windows-version.json`：`repository` → `amxile0316/ruok`，保留 `upstreamRepository` / `upstreamCommit`。
- `desktop/release-contract.cjs`：`REPOSITORY` → `amxile0316/ruok`（发布与更新清单按此生成）。
- `index.html`、`src/workspace/WorkspaceNavigation.tsx`：页面/窗口标题 → RUOK。

### 2.2 品牌与视觉资产

- 品牌母版：`desktop/brand/ruok-master.png`（2026-12-17 替换）：用户提供的圆角 LOGO（1166×1190 原图）——黑色圆角方块 + 白色问号/人脸侧影；原图白底经边缘泛洪抠成透明，圆角外与四边留白透明，再由生成脚本统一加 14% 透明留白。此前 2026-11-17 的 RUOK-2 砂岩/赭石浮雕问号母版已被替换（Git 历史保留）。该素材的商标/版权归属由提供方确认；随仓库或安装包分发前请确认授权范围。
- 生成脚本：`scripts/generate-ruok-icons.mjs`，按需重跑即可更新全部尺寸。新母版去掉了旧素材专用的"极端红/黄像素回填青铜色"补丁，以免破坏赭红岩画纹样；超过母版边长的尺寸不再放大插值，直接沿用母版像素。
- Windows 图标：`public/ruok.ico`，含 16/24/32/48/64/128/256 七个尺寸；小尺寸直接由母版降采样并轻量锐化（16–32px σ0.8 / 64px σ0.6），未使用放大插值。
- macOS 图标：`public/ruok.icns`，含 icp4/icp5/icp6/ic07/ic08/ic09/ic10 及 @2x 变体；`desktop/build-app.mjs` 会复制到 `release/RUOK.icns`，`builder.config.cjs` 直接引用 `public/ruok.icns`。
- 界面 PNG：`public/ruok-icon-{16,24,32,48,64,128,256,512,1024}.png`；`public/ruok-mark.svg` 内嵌 256px PNG，供顶栏使用。
- 安装器素材：`desktop/installer-assets/sidebar.bmp` 由同一母版重出（104px 图标 + 铜绿底 + 青铜字），与新图标的赭石主体保持同一暖色系。2026-12-19：NSIS 侧边图固定 164×314 且不感知 DPI，改为按 2× 画布合成后用 lanczos3 下采样，底部英文小字由 8px 调至 10.5px、底色略提亮，以缓解高缩放屏上被系统位图放大后的锯齿和模糊。
- 关于页：`src/settings/edition.tsx` 增加 64px 品牌图标；窗口、托盘、关于面板继续引用 `ruok-icon-512.png`。
- 色彩关系：新母版主体为赭金（约 `#c98a45`），纹样为赭红（约 `#b1502f`）。UI 三色体系即由此而来：底色（深青墨 / 暖纸白）、文字（深色＝金字 / 浅色＝深墨）、强调（赭金 / 赭红），不再使用铜绿作为界面色；图标作为位图资产不参与主题换色。深色套的正文使用柔金 `#edd6a8`、次要文字 `#bb9a63`，方框与按钮改为带光感的金色描边，浅色套不跟随。
- 旧 T 素材清理：删除 `public/home/*-loop.mp4`、`*-poster.jpg` 共 22 个上游入口/模块动图，`WorkspaceHome` 改为品牌图标占位；`public/home/studio-faders.*` 重制为新品牌背景；删除 `public/opentake-*` 与 `public/brand/icon-*`。
- 旧品牌字形：移除 `workspace-brand-t` 内联 SVG 规则；全仓库搜索 `opentake` 仅剩来源说明、内部标识和兼容变量。
- 编辑器空态标识：`vendor/openscreen/src/components/ai-edition/EditorEmptyState.tsx` 原先直接引用上游 `public/openscreen/openscreen.png`（绿色快门圆形、黑色圆角底），空态 64×64、错误弹窗 36×36；现改为同目录的 `ruok-mark.svg`（与顶栏同一问号资产，由 `public/ruok-mark.svg` 复制），并删除上游图片，尺寸、布局与文案未改。`vendor/openscreen/electron/main.ts` 的默认托盘图标同步换成 `ruok-tray.png`（由 `public/ruok-icon-24.png` 复制），不再引用已删除的文件。
- 顶栏标识：`vendor/openscreen/src/components/ai-edition/v4/EditorTopBar.tsx` 删除对 `@/assets/openscreen-mark.png` 的 import 与装饰性 `img`（该图在 RUOK 下由 `isLinkReaderHost` 隐藏、从不渲染），源图 `vendor/openscreen/src/assets/openscreen-mark.png` 一并移除；重建后产物中既无该图片资源，也无任何引用。

### 2.2.1 主题配色

- `src/workspace/ruok-theme.css` 只保留三族令牌（底色 / 文字 / 强调），组件一律经 `--rk-*` 语义层取色：
  - 底色：`--ruok-patina-900/800/700/600/500`（深）与 `#f7f2e9 → #fffdf8`（浅纸）
  - 文字：`--ruok-ink`、`--ruok-ink-2`、`--ruok-muted`、`--ruok-faint`
  - 强调：`--ruok-accent`、`--ruok-accent-hi`、`--ruok-accent-deep`、`--ruok-accent-ink`
  - 轮廓/结构：原铜绿变量名保留给旧表引用，但值已改为中性石色，不再出现青色。
- 深色（原色）：赭金 `#d8a05e` 作为唯一强调，实心主按钮统一走 `--rk-solid-top/bottom`；浅色（暖雾）：赭红 `#a9552f`，与母版纹样同源。两套主题只在主题层换值，组件不写两套。
- 深色页面的体积光与背景问号受光保留：光束仍由 `.home > .login-backdrop-video::after/::before` 提供，仅把雾化层里的青色换成暖白，并把背景影片源调成同一暖色，避免画面出现第四种色相。
- 时间线、轨道、选中态、播放头、按钮、聚焦环、更新提醒均通过主题变量取色；布局结构未改。

### 2.3 界面与桌面文案

- `src/settings/edition.tsx`：关于页改为 RUOK，显示自研版本号并附上游基线；基线常量在 `src/settings/ruok-version.ts`。
- `src/pages/WorkspaceHome.tsx`、`src/pages/RecordingSetup.tsx`、`src/pages/OpenScreenWorkspace.tsx`、`src/settings/JianyingSettings.tsx`、`src/screen-motion/ScreenSetupGuide.tsx`、`src/studio/components/ConnectionSettings.tsx`、`src/workspace/QuickEdit.tsx`。
- `desktop/menu.cjs`、`desktop/recording-controls.cjs`、`desktop/recording.html`、`desktop/recording-ui.js`、`desktop/creation-tools.cjs`、`desktop/installer.nsh`。

### 2.4 上游更新与服务端通道

- `upgrade.json`：`endpoint` 置空，`mode=beta`，说明本分支未配置更新服务。
- `server/standard/upgrade.ts`：
  - 删除 `register.badesign.top:8433` 与作者 GitHub raw 兜底；
  - 删除 Pro 申请、登录、意向、退出、下载接口；
  - 仅保留本地客户端更新与偏好设置接口；
  - 空 endpoint 时直接返回 offline，不发起网络请求。
- `desktop/mac-update-manifest.cjs`、`desktop/windows-update-manifest.cjs`：`product` → `ruok`，安装包名 → `RUOK-*`，endpoint 跟随 `REPOSITORY`。
- `desktop/build-app.mjs`、`desktop/client-update.cjs`：移除“必须官方作者仓库”校验，回执 repository 改为本分支常量。
- `src/standard/ClientUpdate.tsx`、`src/standard/WindowsUpdate.tsx`、`src/standard/update-shared.tsx`：移除作者 Releases 链接与“官方安装包”措辞。

### 2.5 Pro 入口与文案

- 删除：`src/standard/Upgrade.tsx`、`src/standard/ProStyleDialog.tsx`、`src/standard/modules.ts`。
- `src/App.tsx`：移除 `UpgradeDialog` 与 `/pro/:id` 路由。
- `src/workspace/style-library/StyleLibrary.tsx`、`style-library.ts`：移除 ProStyleDialog，不可用风格显示“未包含”。
- `src/general/GeneralEntrance.tsx`、`src/general/entrance-edition.tsx`：移除 `EntranceUpgrade`，不可用风格改为“本分支未包含”。
- `src/desktop/DesktopSession.tsx`：移除 `UpgradeButton`。
- `src/workspace/modules.ts`：删除 Pro 工作模块，空分组过滤。
- `src/workspace/WorkspaceHome.tsx`、`src/workspace/QuickEdit.tsx`：移除“升级到 Pro”和 `/pro/koubo`。

### 2.6 安装包、更新器与通知

- `desktop/installer.nsh`：安装向导与 `installation-result.txt` 改为 RUOK。
- `desktop/build-installer.mjs`、`desktop/build-mac-installer.mjs`：产物名与卷名改为 RUOK。
- `desktop/update-engine.cjs`、`desktop/update-worker.cjs`、`desktop/sign-local-app.cjs`：只接受 `RUOK.app` / `RUOK-*`。
- `desktop/install-payload.cjs`：关键文件 `RUOK.exe`。
- `desktop/sandbox-read-access.py`：包名校验 `ruok`。
- `desktop/prepare-runtimes.mjs`：构建标记文件名改为 `RUOK-*`。

### 2.7 许可与署名

- `LICENSE`：保留 AGPL-3.0 原文，未修改。
- `NOTICE`、`NOTICE.base`：顶部新增 RUOK 分支说明；以下上游版权、lemo-opuscar (MIT)、LemoLab 预览素材 (CC BY 4.0)、OpenScreen (MIT)、FFmpeg、HyperFrames、Electron 等署名全部保留。
- `TRADEMARK.md`：新增 RUOK 分支商标边界说明。
- `THIRD-PARTY-LICENSES.json`、`licenses/npm/**`：保留；发布新安装包前需重新生成并复核。
- `vendor/adu/`：新增第三方 vendor（adu-motion-video，MIT），作为可调用的 HTML 逐帧渲染后端；来源、提交与本地修改见第 6 节。
- `server/general/kit/styles/`：试点补入三个上游风格 `crayon-book`、`ukiyoe`、`papercut-red`（STYLE.md / DEMO.md 取自 lemo-opuscar，MIT，正文未改；text-presets.json 为 RUOK 新写），并同步 `src/standard/styles.json` 与 `category-styles.json`，可用风格从 11 个增至 14 个。
- `server/general/kit/styles/`（2026-11-22 批量补入）：把 lemo-opuscar 上游其余 86 种风格的 `STYLE.md` / `DEMO.md` 接入（取自提交 `f9e204293930952b61ba921cd8944d05f121beee`，MIT，正文未改，文件头已注明来源）；为每种风格新写 `text-presets.json`（从 STYLE.md 用色倾向 + 现有字体池生成，未做像素级渲染验证）。同步 `src/standard/styles.json`（白名单 14 → 100）、`src/standard/category-styles.json`（补齐 bucket 0–8 的入口类目映射）与 `src/workspace/style-library/style-library.json`（新增 43 条中文目录；其中 43 种风格的预览 mp4/jpg 尚未渲染，路径已预留，待后续批量出片）。`text-flash-cuts`、`comic-history`、`manga-panels` 三种需图像生成器才能出片，已在各自 STYLE.md 顶部标注；18 种依赖真实素材/数据的风格按上游 DIRECTOR.md 规定由 agent 从公开 fallback 来源获取。
- `README.md`：顶部改为 RUOK 构建说明，移除作者下载/统计链接；其余上游技术文档保留并加注适用性说明。

### 2.8 2.1.0 模块闭环

- 新增 `src/workspace/handoff.ts`：选题 → 文案发布 → 运营分析的一次性交接，保存发布平台清单与草稿校验。
- `src/topics/TopicsPage.tsx`：卡片与选题篮新增「去写稿」，写入标题、钩子、大纲、平台与角度。
- `src/publish/PublishPage.tsx`：读取交接草稿并显示来源，平台常量迁入 `handoff.ts`，结果区新增「记入运营分析」。
- `src/analytics/AnalyticsPage.tsx`：读取交接草稿，预填标题、平台、钩子与题材并显示来源。
- `src/topics/topics.css`、`src/publish/publish.css`、`src/analytics/analytics.css`：新增交接提示与写稿入口样式，沿用三套主题令牌。
- `server/handoff.test.ts`：交接纯函数的回归测试。
- `RELEASE-NOTES-2.1.0.md`：本版发布说明。

### 2.9 2.2.1 口播素材转写

- 新增 `server/talk-asr.ts`：复用安装包内 OpenScreen 附带的 whisper.cpp（`whisper-stt-server.exe`，引擎不新增体积），模型 `ggml-small-q8_0.bin`（264 MB）按需下载并校验 SHA-256，失败自动清掉半截文件；默认按 HuggingFace → hf-mirror 两个源依次尝试（国内直连 HF 会超时），可用 `RUOK_WHISPER_MODEL_URL` 整体替换。超过 120 秒的素材先用 ffmpeg 切块再转写，时间按块偏移拼回原时间轴。
- 新增 `server/talk-asr.test.ts`：引擎候选路径、模型目录解析、引擎分段转句子、切块计划的回归测试。
- `server/talk-place.ts`：`/api/talk/asr`（状态 / 下载模型 / 转写）并入口播路由。
- `src/talk/talk-api.ts`、`src/talk/TalkPage.tsx`：口播页新增「从素材转写逐字稿」、模型下载进度、缺引擎/缺模型时的明确提示；转写结果是 SRT，直接进原有拆句流程。
- 实测（本机 2.2.1 安装包的引擎）：Huihui 合成中文语音 7.7 秒 → 2 句 SRT，转写 8.9 秒；184.6 秒素材切两块 → 49 句，时间轴连续到 03:05。
- 模型改为随安装包内置（构建号 `2026121103` 起）：`WINDOWS-RUNTIME-LOCK.json` 的 `runtimeFiles` 增加 `asr/whisper-ggml/ggml-small-q8_0.bin`（pinned 提交 + SHA-256），`desktop/bundled-runtimes.cjs` 的 `RUNTIME_LAYOUT` 增加 `asr` 并要求它存在，安装后通过 `RUOK_WHISPER_MODEL` 指给服务端。服务端解析顺序为「内置 → 本机缓存」，内置存在时下载入口直接算就绪；保留下载路径是为了源码运行和模型被删后的兜底。安装包体积由约 625 MB 增至约 890 MB，换来装完即可离线转写。

### 2.10 YouTube 对标频道蒸馏与爆款榜原型（2026-12-19）

- 新增 `server/metrics/collectors/youtube-distill.ts`：走官方 YouTube Data API v3（复用 `youtube.ts` 的 Key 校验、频道解析与请求封装），`playlistItems`（每页 1 配额单位）+ `videos`（每批最多 50 个、1 配额单位）取频道最近公开作品（默认 30 条、5–50 可调、最多 5 个频道）；纯函数计算按时长四档（≤1 分钟 / 1–5 分钟 / 5–10 分钟 / >10 分钟）的播放中位数与最高播放、标题句式分布、标题高频词（英文去停用词、2 位以上数字、中文二字片段去虚词，出现 2 次以上才收）；跨频道爆款榜按播放量降序取前 10，附相对本频道播放中位数的倍数。API Key 拿不到字幕，因此不做「开头字幕」分析；不接任何第三方数据服务。
- 方法借鉴 `lonely-dance-lab/viral-topic-distill`（MIT）的「时长分档中位数 + 标题句式 + 爆款榜」思路，未复制其代码，也未引入其 Monid / popost 依赖。
- 修改 `server/metrics/collectors/youtube.ts`：导出 `youtubeCount` 与 `youtubeGetJson` 供蒸馏复用（行为不变）。
- 修改 `server/metrics-api.ts`：新增 `POST /api/metrics/youtube/distill`（body：`channels`、`limit`、`apiKey`），只读接口，不写运营库。
- 修改 `src/analytics/metrics-client.ts`、`src/analytics/AnalyticsPage.tsx`、`src/analytics/analytics.css`：分析页新增「YouTube 对标频道蒸馏」面板（与平台采集共用 API Key，输入频道、采样数量，展示频道卡片、分档表、句式/高频词 chips 与爆款榜表格）。
- 新增 `server/youtube-distill.test.ts`：ISO 时长解析、中位数、分档边界、频道引用解析、标题高频词、蒸馏纯计算、多频道（含单频道失败）与错误提示共 8 个离线用例，全部通过；`npm run typecheck` 通过；既有 metrics 相关 42 个服务端用例通过。

## 3. 验证记录

| 步骤 | 结果 | 说明 |
|---|---|---|
| `npm ci` | 通过 | 588 packages；部分 install scripts 未批准，但 `node_modules/electron/dist/electron.exe` 已存在 |
| `npm --prefix vendor/openscreen ci` | 通过 | 安装 OpenScreen 前端依赖 |
| `npm run typecheck` | 通过 | `tsc -p tsconfig.json` 无输出 |
| `node scripts/build-desktop-ui.mjs` | 通过 | Vite 产出 `dist/`，含部分 chunk 体积/browserslist 警告 |
| `npm run build:native` | 失败 | `Error: 未找到带 MSVC x64 和 Windows SDK 的 Visual Studio C++ 工具链。` |
| `npm start` | 通过 | Electron 启动，主窗口标题为 `RUOK`；已截图核对顶栏问号图标、首页卡片与青铜/铜绿配色 |
| `public/ruok.ico` | 通过 | 解析到 16/24/32/48/64/128/256 共 7 个条目 |
| `public/ruok.icns` | 通过 | magic/length 校验通过，含 icp4/icp5/icp6/ic07-ic10 及 @2x |
| `npm test` | 未执行 | 见第 5 节，旧断言预计失败，不能声称通过 |

### 缺失依赖与补充方式

- Visual Studio C++ 生成工具（含 MSVC x64 与 Windows SDK）：安装 Visual Studio Build Tools，勾选“使用 C++ 的桌面开发”。
- Python 3 + FFmpeg + Chromium Headless Shell：完整安装包/出片流程需要，按 `WINDOWS-RUNTIME-NOTICES.md` 与 `resources/runtimes/manifest.json` 准备。
- macOS 构建：需要 macOS、Xcode Command Line Tools、`iconutil`、`hdiutil`；当前环境无法验证。

## 4. 已知遗留待办

1. ~~`public/opentake-*`、`public/brand/icon-*` 随包分发~~：已从工作树删除（Git 历史保留）。发布前仍需确认构建产物中无官方品牌图。
2. ~~占位图标替换~~：已完成。正式图标源 `desktop/brand/ruok-master.png`，输出 `public/ruok.ico`、`public/ruok.icns`、`public/ruok-icon-*.png`、`public/ruok-mark.svg`；重跑 `node scripts/generate-ruok-icons.mjs` 即可再生成。
3. ~~安装器侧边图~~：`desktop/installer-assets/sidebar.bmp` 已按新图标和配色重绘。
4. ~~首页旧 T 动图~~：已删除 22 个上游 `public/home/*-loop.mp4`/`*-poster.jpg`，首页改为问号图标占位；`studio-faders.*` 已重制。
5. 重新打包后需要重新生成并复核 `THIRD-PARTY-LICENSES.json`、`NOTICE`、`licenses/npm/**` 与安装包内 notices；图标本身已不依赖旧素材，但 notices 需随新包更新。
6. `package-lock.json` 顶层 name 已同步为 `ruok`；发布前仍需跑一次安装包签名/公证。
7. ~~测试与快照仍按旧名称断言~~：2026-12-10 复查，上述用例已不按旧名断言。桌面 19 个测试文件中 16 个在本机通过，3 个（creation-tools、recording-ui、service）因未安装 `node_modules` 未跑通；`scripts/prepare-source-release.test.mjs` 有 2 项需要本机 `unzip`。待 CI 全量跑通后再确认全绿。
8. ~~`.github/workflows/*.yml` 与 `scripts/prepare-*-release.mjs` / `publish-*.mjs` 仍指向作者仓库与旧产物名~~：2026-12-10 已改为本仓库与 RUOK 产物名，见第 7 节。
9. 自动更新源为空：需要自建 `upgrade.json` endpoint、签名、回执校验与发布流程后再启用。
10. 上游 Pro 模块只删除了入口，没有等价自研实现；需要时按模块补齐。
11. 内部 `opentake-*` 事件名、storage key、`OPENTAKE_*` 环境变量保留以降低兼容风险，未做全量重命名。
12. 官方截图 `screenshots/*.png` 仍是上游界面：README 已标注为基线截图，正式发布前需重新截图。
13. ~~上游文档 `AGENTS.md`、`WINDOWS-RELEASE.md`、`WINDOWS-INSTALLER.md`、`RELEASE-NOTES-*.md`、`DOWNLOAD-STATS.md`、`BUILD-MACOS.md` 仍保留旧名/作者下载说明~~：README 与 AGENTS.md 已改写为 Windows 独立仓库说明；其余文件已加注为上游基线历史资料，仅作来源追溯。

## 5. 许可与商标声明

RUOK 是 OpenTake Standard 的修改版本，按 AGPL-3.0-only 分发。原始代码版权归 OpenTake 贡献者；RUOK 的修改部分同样按 AGPL-3.0-only 提供。OpenTake 名称与 T 图标不包含在代码许可中；RUOK 不使用其作为产品标识，也不声称获得原作者背书。第三方组件继续遵循各自许可，完整署名见 `NOTICE`、`THIRD-PARTY-LICENSES.json` 和 `licenses/`。

## 6. Vendored 第三方代码：adu-motion-video

- 上游仓库：https://github.com/adunext/adu-motion-video
- 上游版本：`3.14.2-rc.1`
- 上游提交：`4ae737a04107083288c02eab5c0861834fcc0364`（2026-11-14，3.14.2-rc.1：通过 DevTools 协议把导出帧做成快速无损 PNG）
- 许可：MIT（见 `vendor/adu/LICENSE`，1088 字节，原文未改）
- 本地目录：`vendor/adu/`
- 接入日期：2026-11-21
- 用途：HTML → Chrome 逐帧 → FFmpeg 的动效模板渲染后端，由 `server/general/adu-runtime.ts` 暴露 `renderAduProject()` 调用；暂未接 UI，仅作为可调用后端。
- 拷贝范围：保留 `scripts/`、`template/`、`packs/`、`assets/fonts/`，以及 `references/`、`adapters/`、`adaptation-profiles/`、`agents/`、`third-party/` 等支撑目录和顶层 `LICENSE`/`package.json` 等文件；排除 `node_modules/`、`.git/`、`assets/demos/`、`assets/tutorials/`、`docs/`、`examples/`、`tests/`、`cover.png` 等非必需内容（vendored 副本约 33.4 MB）。adu 的裸依赖 `acorn`、`playwright-core` 由 `ruok/node_modules` 沿目录树向上解析，无需在 vendor 内单独安装。
- 复用 RUOK 运行时：`aduEnv()` 把 `CHROME`/`ADU_PLAYWRIGHT_MODULE`/`ADU_PYTHON` 指向 RUOK 解析到的工具，并把 RUOK 自带 ffmpeg 所在目录前置到 `PATH`，使 adu 的裸 `ffmpeg`/`ffprobe` 命中同一二进制。
- 打包分发：`desktop/builder.config.cjs` 在排除 `vendor/**` 之后重新包含 `vendor/adu/**`（`vendor/openscreen` 仍不进包，其产物已在 `dist/`）。已用 `npx electron-builder --win dir` 验证产物 `resources/app/vendor/adu` 含 885 个文件、33.4 MB，并从该产物目录实际渲染出片。
- 换行符与冻结包：adu 的 pack/template 清单按文件字节 SHA-256 校验。Windows 上 `core.autocrlf=true` 会把握手文件检出成 CRLF，导致 `macro-build` 报 `Frozen pack file changed or missing`。`.gitattributes` 已为 `vendor/adu/**` 设置 `-text`，保持上游原始字节；改动 vendor 后不要重新规范化这些文件。

### 6.1 本地修改（同步上游时需复核，详见 `vendor/adu/RUOK-PATCHES.md`）

1. `scripts/color_management.py`：FFmpeg 主版本闸由 `>= 9` 放宽到 `>= 8`（SDR 导出路径）；版本正则放宽为容忍 `n` 等非数字前缀（RUOK 自带构建报告 `ffmpeg version n8.1.3`）。HDR 输入导入仍需 FFmpeg 9+，RUOK 不使用。
2. `scripts/render_project.mjs`：H.264 编码器由硬编码 `libx264` 改为运行时探测——`libx264` 优先，缺失时回退 `libopenh264`（高码率），并支持 `ADU_VIDEO_ENCODER`/`ADU_VIDEO_ENCODER_OPTS` 覆盖。原因：RUOK 自带的是 LGPL FFmpeg，不含 GPL 的 libx264。
3. 运行时约定：每个 adu 工程目录写无 BOM 的 `output-signature.json`（`enabled:false`）关闭右上角角标；`server/general/adu-runtime.ts` 的 `disableSignature()` 统一写入。关闭官方角标后，`scripts/render_project.mjs` 另行调用 `disableSourceClocks()` 隐藏模板自带的右上角源 HUD 时码（保留品牌文本），该逻辑上游原本只随官方角标启用。

### 6.2 已知边界

- 仅支持 SDR 导出（Chrome sRGB 帧 → BT.709）；HDR 输入不支持。
- 编码器回退到 `libopenh264` 时质量略低于上游 `libx264 -crf 15`，码率固定 16 Mbps；如需更高质量可设置 `ADU_VIDEO_ENCODER=libx264`（需自带含 libx264 的 FFmpeg）。
- `vendor/adu/template` 是骨架工程，直接渲染需经 `--optional-data` 放过缺失的可选场景模块（`talkmap.js`/`face.js`/`subs.js`/`wall.js`，由 `pipeline.py build` 生成）；完整工程应由 `pipeline.py build` 从 packs 构建。

## 7. 2026-12-10 断链记录

- **发布身份收敛**：`desktop/release-contract.cjs` 新增 `PACKAGE_NAME`、`SOURCE_ZIP_NAME`、`SOURCE_ARCHIVE_PREFIX`、`RELEASE_TITLE`。`scripts/prepare-source-release.mjs`、`publish-source-release.mjs`、`prepare-desktop-release.mjs`、`repository-stats.mjs` 改为从该常量取值，不再硬编码上游仓库、上游包名、`OpenTake-Standard-source.zip` 与 `opentake-standard/` 归档前缀。
- **工作流**：`desktop-release.yml`、`mac-intel-release.yml`（后于第 8 节移除）、`repository-stats.yml` 的触发条件改为 `amxile0316/ruok`；源码包解压路径、草稿标题与 Intel 产物路径改为 RUOK。
- **版本字段**：`desktop/windows-version.json` 增加 `appVersion`；`upstreamVersion` 保持上游基线值 `1.1.3`（与 fork 提交 `9af1599` 的原始文件一致，`upstreamCommit 786d226` 是上游自己记录的字段，两者含义不同）；`desktop/windows-source.cjs` 与 `desktop-release.yml` 改用 `appVersion` 校验应用版本。
- **验证**：端到端生成 `RUOK-source.zip`（归档前缀 `ruok/`，更新地址指向本仓库）。scripts 测试 6 个文件全绿，`prepare-source-release` 2 项因本机缺 `unzip` 未执行；desktop 测试 16/19 文件通过，3 个失败均为缺 `node_modules`。
- **文档**：README 与 AGENTS.md 改写为 Windows x64 独立仓库说明；1.1.x 上游发布说明与交接文档加注为基线历史资料。SDK 构建、签名与更新服务不在本次范围内。`BUILD-MACOS.md` 后于第 8 节随 macOS 支持一并移除。
- **FFmpeg 运行时替换**：`WINDOWS-RUNTIME-LOCK.json` 原先锁定的 `ffmpeg-n8.1.3-36-ge22a4510c9` 发布已被上游删除（`FFmpeg-Builds/FFmpeg-Builds` 与 `BtbN/FFmpeg-Builds` 的 `autobuild-2026-11-19-12-39` 标签均返回 404），安装包无法按原锁构建。现改为 `ffmpeg-n8.1.2-34-g9b6c8969e0`（BtbN `autobuild-2026-07-31-14-10`，sha256 `c222a490…`，与 `vendor/openscreen-compositor/upstream.json` 使用的构建一致），并移除两条失效的源码归档条目（其对应的 `9b6c8969e0` 源码与 BtbN 配方归档已存在）。运行时仍为 LGPL 共享构建，许可与导出行为不变。

## 8. 2026-12-11 macOS 支持收口

本仓库只维护 Windows x64。CI 在 `macos-15` 与 `macos-15-intel` 上的作业长期失败，且没有可交付的 macOS 验收，因此移除 macOS 专属发布路径。

- **删除文件**：`.github/workflows/mac-intel-release.yml`、`scripts/prepare-mac-intel-release.mjs`、`scripts/publish-mac-intel-draft.mjs`、`scripts/mac-intel-release.test.mjs`、`BUILD-MACOS.md`。
- **`compatibility.yml`**：更名为 `Windows compatibility`，矩阵只保留 `windows-2025`，删除 `brew install ffmpeg`、macOS 候选回执、候选 DMG 构建与 DMG artifact 上传四个 macOS 步骤。其余检查（`typecheck`、`npm test`、`test:release`、UI 构建）不变。
- **`desktop-release.yml`**：构建矩阵删除 `macos-15`、`macos-15-intel` 两项，仅保留 `windows-2025`。
- **保留项（属共享代码，删除会牵连 Windows 链路，未改）**：`desktop/mac-update-manifest.cjs`（被 `server/standard/client-update.ts` 与 `scripts/prepare-desktop-release.mjs` 引用）、`desktop/build-mac-installer.mjs`（被 `desktop/build-installer.mjs` 动态引用）、`desktop/release-contract.cjs` 的 `macIntelTag`/`macSourceTag`、`public/ruok.icns` 与 `desktop/standard-entitlements.plist`（图标生成与本地签名检查共用）、`server/editor/jianying/portable/import-mac.js`（剪映草稿便携导入按平台选择）、`server/test-support/macos-1.1.0-encoding.json`（1.1.0 兼容性回归夹具）。
- **vendor 边界未动**：`vendor/openscreen` 与 `vendor/adu` 内的 macOS 源码属于上游整包，按 vendor 原样保留，不视为本仓库的 macOS 支持。

## 9. 2026-12-19 运营分析补强与选题依据

- **每日一键采集**：新增 `src/analytics/daily-collect.ts`（及 `daily-collect.test.ts`）。按平台记住上一次成功采集的目标（`localStorage` 键 `ruok.metrics.daily-collect.v1`，只存公开链接/UID，不存 Key），按平台顺序逐个调用现有 `/api/metrics/collect`，单个平台失败不阻塞其它平台；`AnalyticsPage.tsx` 的平台采集面板新增「每日一键采集」区块（列出每平台摘要、移除、逐平台进度与结果摘要），切换平台时带出已记住的目标，成功采集后自动记住。`analytics.css` 增加对应样式。
- **采集断档提醒**：`server/metrics-board.ts` 的 `BoardHealth` 增加 `lastDataDay`、`daysSinceLastData` 与 `platformFreshness`（按 `metric_snapshots.day` 而非 `collected_at` 计算，手动录入与 CSV 也算有数据；空库为 null）；`src/analytics/metrics-client.ts` 同步类型；`BoardPanel.tsx` 在数据健康面板顶部显示四种状态提醒（今天已有数据 / 今天还没采集 / 采集断档 N 天 / 还没有数据）与「去每日采集」入口，并列出各平台最近数据日；`metrics-board.test.ts` 增加断档用例并更新空库断言。
- **YouTube 蒸馏接入智能选题**：新增 `src/analytics/distill-store.ts`（`localStorage` 键 `ruok.metrics.youtube-distill.v1`，保存最近一次蒸馏结果及时间；测试见 `src/topics/topic-generator.test.ts`）。`AnalyticsPage.tsx` 蒸馏成功后自动保存，结果区新增「带去智能选题」按钮。`src/topics/topic-generator.ts` 增加 `TopicInsight`、`insightFromDistill()`（跨频道合并高频词、取有效中位数最高的时长档位、爆款榜前 10）与 `generateTopics(..., insight?)`：带入依据时每条选题按序轮流引用真实爆款数据、首条补时长档位、附高频词，生成 `evidence` 字段；不传依据时行为不变。`TopicsPage.tsx` 新增「对标依据（YouTube 蒸馏）」区块（摘要、带入开关、爆款前 3、可点击填入关键词的高频词、去重新蒸馏/刷新），选题卡展示「对标依据」，选题篮持久化 `evidence`，带入写稿时由 `handoff.ts` 的 `topicSource()` 追加「对标依据」段落。`topics.css` 增加对应样式。
- **验证**：`npm run typecheck` 通过；新增与相关测试 76 项通过（`metrics-board`、`metrics-api`、`metrics-collect`、`metrics-importer`、`handoff`、`youtube-distill`、`src/analytics/*`、`src/topics/*`）；`node scripts/build-desktop-ui.mjs` 构建通过。

### 9.1 2026-12-19 精进：采集闭环、断档口径、选题依据与模型生成

- **每日采集闭环**：`src/analytics/daily-collect.ts` 增加上次一键采集记录持久化（`localStorage` 键 `ruok.metrics.daily-collect-last.v1`，`loadDailyCollectLastRun`/`saveDailyCollectLastRun`/`mergeDailyOutcomes`/`describeStoredOutcome`/`describeDailyRun`，单平台结果可合并重试）。`AnalyticsPage.tsx` 的「每日一键采集」区块支持直接添加/编辑/保存每平台配置（不必先成功采一次）、展示上次采集时间与各平台结果、失败平台单独「重试」；采集成功后刷新作品与粉丝列表，区间增量在结果里提示。`BoardPanel.tsx` 新增 `dailyConfigs`/`dailyRunning`/`onQuickCollect` 属性，断档提醒处提供「立即补采」，补采完成后自动重新拉取看板并展示补采摘要。
- **断档增量口径修正**：`server/metrics/schema.ts` 升级到 `SCHEMA_VERSION = 2`，`metric_snapshots` 与 `account_followers` 新增 `span_days INTEGER` 列（老库迁移自动补列）；`server/metrics/importer.ts`、`followers.ts`、`collect.ts` 写入时按上次采集日期计算 `spanDays`（`spanDaysBetween`），跨天补采的差值在 `CollectedWork.note` 明确写「N 天的区间增量，不是当天新增」，粉丝涨粉同样记录跨度。`server/metrics-board.ts` 的 `BoardHealth` 增加 `intervalDays`（区间内包含跨天补采的日期与跨度），`BoardPanel.tsx` 趋势图对区间增量日期标 `△` 并在 tooltip 与数据健康区提示；`AnalyticsPage.tsx` 单条作品面板、采集结果和粉丝列表同步标注「区间增量」。`snapshot()`/`followersSeries()` 与 `metrics-client.ts` 类型同步。
- **选题依据更贴合**：`src/analytics/distill-store.ts` 改为保留最近 5 次蒸馏历史（`loadDistillHistory`，兼容旧单条格式，同一份结果不重复占位）；`TopicsPage.tsx` 支持在历史蒸馏间切换。`src/topics/topic-generator.ts` 的 `TopicInsight.viral` 增加 `videoId`/`url`，新增 `matchViralVideos()` 按当前关键词匹配排序爆款、`pickEvidence()` 返回依据文字与原视频链接，`generateTopics(..., options.focusVideoId)` 支持整批引用指定爆款；选题卡展示「看原视频」链接，爆款榜条目新增「用这条出同款选题」按钮；`SavedTopic`/`HandoffTopic`/`topicSource()` 同步 `evidenceUrl`（写稿素材追加「对标原视频」）。
- **接入模型生成选题**：新增 `server/topics-ai.ts`（`topicModelStatus()` 复用 RUOK 已有接入设置挑选已接通且选好模型的文字 API 连接；`generateTopicsWithAi()` 用 `runConnectionText` 发送含蒸馏摘要的提示词生成 10 条带依据选题，缺依据时用 `pickEvidence` 同口径补齐并挂原视频链接，输出严格校验、坏 JSON 给中文错误）与 `src/topics/topic-ai-client.ts`；`server/metrics-api.ts` 新增 `GET /api/metrics/topics/model` 与 `POST /api/metrics/topics/generate`。`TopicsPage.tsx` 新增「用模型生成 10 条」按钮与连接状态提示，未配置模型或调用失败时自动回落到本机规则生成并提示原因。新增 `server/topics-ai.test.ts` 与 `src/topics/topic-ai-client.test.ts`。
- **验证**：`npm run typecheck` 通过；相关测试覆盖区间增量采集与看板、每日采集上次记录/重试、蒸馏历史/关键词匹配/指定爆款/原视频链接、模型生成与兜底（共 80+ 项）通过；`node scripts/build-desktop-ui.mjs` 构建通过。

### 9.2 2026-12-19 Qwen Code CLI 实机验证与千问 Token Plan 接入

- **本机验证**：安装 Qwen Code CLI 0.30.6（`D:\Users\KlockTX\npm-global\qwen.cmd`，已在用户 PATH）；把千问 AI 平台 Token Plan 密钥接入 Qwen Code 的 OpenAI 兼容 provider（`https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1`，默认模型 `qwen4-max`，envKey `QWENCLOUD_TOKEN_PLAN_API_KEY`）。真实对话 `qwen --approval-mode plan "Reply with OK only"` 返回 `OK`（退出码 0）。
- **ACP 实机验证**：通过 `server/general/acp.ts` 的 `startAcpAgent` 以 `qwen --acp` 跑真实对话，`model: 'default'` 时返回 `completed: "OK"`（实际模型 `qwen4-max(openai)`）。发现 Qwen Code ACP 会话返回的模型 ID 带 provider 后缀（`qwen4-max(openai)`），直接传 `qwen4-max` 会报「所选模型不在智能体可用模型列表中」，而括号又不被 RUOK 配置 schema 的 model 正则接受；因此 RUOK 的 `qwen.model` 保持 `default`，实际模型由 Qwen Code 自己设置里的 `qwen4-max` 决定。
- **代码标注**：`shared/agent-connections.ts` 中 `qwen` 的 `acpVerification` 改为 `local`，`acpNote` 改为「本机 ACP 与千问 Token Plan 对话已实机验证；真实出片待验收」，设置页不再显示「未实机验证」；`apiReason` 保持不变（API 密钥模式在 9.3 起适配）。本机 RUOK 配置的 `qwen.model` 设为 `default`；配置脚本 `configure-qwen-token-plan.ps1` 同步写入该值。
- **验证**：`npm run typecheck` 通过；`npm run test:release` 34 项通过；RUOK 重新检测接口返回 `connected=true`、`已接通`、`cliVersion=0.30.6`。

### 9.3 2026-12-19 RUOK 2.6.3：千问原生 API 接入、选题模型来源选择、蒸馏输入记忆

- **千问 AI 平台原生 API**：`shared/agent-connections.ts` 的 `qwen` 从 `pending` 改为 `chat`，默认接口地址指向 Token Plan 兼容地址 `https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1`，官方主机覆盖 Token Plan、按量付费区域与 DashScope；内置 `qwen4-max`（默认）、`qwen3.8-max`、`qwen3.8-flash`、`qwen3.7-plus`、`qwen3.7-max`、`qwen3.6-flash` 六个文本模型，移除 `apiReason`。Qwen Code 卡片「API 密钥」模式可用 Token Plan（`sk-sp-…`）或按量付费密钥做纯文字任务（含智能选题模型生成），命令行出片模式默认不变。`server/agent-connections.ts` 的 `modelFromConfig` 让 CLI 模式的 `default` 保持为 `default`（交给 ACP；避免把无后缀模型 id 传给 Qwen ACP 报错），API 模式才回落到声明默认模型；`ConnectionSettings.tsx` 的声明模型清单与手填模型输入只在 API 模式显示，并补千问接口地址说明；新增 `server/agent-qwen.test.ts`。
- **智能选题模型来源选择**：`server/topics-ai.ts` 新增 `topicModelCandidates()` 与 `topicModelStatus(preferredId)`，生成接口接受 `connectionId`；`GET /api/metrics/topics/model` 返回 `candidates`；`topic-ai-client.ts`、`TopicsPage.tsx` 在多家可用时显示「模型来源」下拉并记住本机选择（localStorage `ruok.topics.ai-connection.v1`），只有一家时自动沿用；补 `topics-ai.test.ts`。
- **YouTube 蒸馏输入记忆**：`distill-store.ts` 增加上次频道与采样数读写（存储键 `ruok.metrics.youtube-distill-last.v1`，采样数夹在 5–50，空频道不覆盖已有记录）；`AnalyticsPage.tsx` 打开时自动带出、蒸馏成功后保存；补 `topic-generator.test.ts`。
- **验证**：`npm run typecheck` 通过；`npm run test:release`（34 项）通过；相关单测（agent-qwen、agent-auth-probe、task24-light-agent、task24b、topics-ai、topic-generator）通过；`node scripts/build-desktop-ui.mjs` 构建通过。

## 10. 2026-12-20 AiToEarn 直连 MCP MVP（可选连接器）

- **接入思路（路径 A）**：不合并 AiToEarn 源码，由 RUOK 服务端按需直连 AiToEarn Streamable HTTP MCP；未配置时发布中心本地流程完全不变。支持本地自部署 `http://127.0.0.1:8080/api/unified/mcp`、AiToEarn 中国站/国际站与自定义端点（非本机地址强制 HTTPS）。
- **配置与密钥**：新增 `server/aitoearn-settings.ts`，配置存 `aitoearn-settings.json`（仅预设、端点），API Key 复用 Windows DPAPI 存储（`aitoearn-secrets/api-key.dpapi`），不写配置文件、不回传界面、错误信息自动脱敏；接口为 `GET/PUT /api/aitoearn/settings`。
- **MCP 客户端与能力发现**：新增 `server/aitoearn-mcp.ts`（`initialize` → `notifications/initialized` → `tools/list` / `tools/call`，兼容 JSON/SSE、`mcp-session-id`、camelCase 与 snake_case 工具名，中文错误映射），通过 `tools/list` 动态判断平台列表、账号列表、创建发布、立即发布、发布记录、作品与数据能力；解析 AiToEarn 的 YAML 工具返回及本地 v2.5 `resultRecords/queueRecords` 结构。
- **REST 辅助**：新增 `server/aitoearn-rest.ts`。本地 v2.5 MCP 没有账号列表与文件上传工具，因此用同一 API Key 调用 `GET /v2/channels/accounts` 补齐账号列表，并通过 `POST /assets/uploadSign` → PUT `uploadUrl` → `POST /assets/:id/confirm` 上传本地成片/封面换取 MCP 发布所需 URL。
- **发布与回写闭环**：新增 `server/aitoearn-api.ts`（`POST /test`、`GET /accounts`、`POST /publish`、`POST /publish/status`）并注册到 `server/standard/api.ts`。发布支持立即/定时与平台选项 JSON，状态变为 `Published` 后由前端自动调用 `confirmPublication` 写入 `platformWorkId`/`externalUrl`/`publicationSource: 'aitoearn'`，并为可采集平台把作品链接加入每日采集目标。`src/operations/model.ts` 新增 `recordAiToEarnSubmission` 与草稿 `aitoearn` 提交快照，`storage.ts` 同步严格 schema。
- **发布中心 UI**：新增 `src/publish/aitoearn-client.ts`、`src/publish/AiToEarnPanels.tsx`，`OperationsPanels.tsx` 接入连接配置/测试/能力与账号展示、草稿发布表单（需勾选显式确认）、发布流状态刷新与回写；`PublishPage.tsx` 与 `publish.css` 补充说明与样式。
- **验证**：`npm run typecheck` 通过；`server/aitoearn-api.test.ts`（设置/测试/账号/上传/发布/状态、参数校验、SSE 与 snake_case、YAML 解析）4 项通过；`src/operations/aitoearn.test.ts` 与 operations/analytics 相关测试 22 项通过；standard/metrics/publish API 相关测试 15 项通过；`node scripts/build-desktop-ui.mjs` 构建通过；生产预览页在浏览器实测显示「AiToEarn 直连（可选）」已配置并「连接成功，发现 35 个 MCP 工具」。本机自部署 AiToEarn 已验证可连通并读取 API Key（密钥已写入本机 DPAPI，不落明文）。

## 11. 2026-12-20 智能选题 MVP：导入数据包与 YouTube 评论证据

- **范围与来源**：参考开源项目 `lonely-dance-lab/viral-topic-distill` 的“爆款证据 / 评论需求 / 带依据选题 + 建议形式”方法做 MVP；未合并其源码，也不依赖 Monid 等付费数据 API。原有 YouTube 对标蒸馏、规则生成与模型生成流程保持兼容。
- **YouTube 高赞评论采集**：新增 `server/metrics/collectors/youtube-comments.ts` 与 `server/metrics-api.ts` 路由 `POST /api/metrics/youtube/comments`。复用 `youtube.ts` 的官方 Data API v3 封装、视频 ID 解析和 Key 解析；支持 1–5 个视频、每视频 5–50 条（默认 20），按点赞降序、跨视频按文字去重；单视频关闭评论/失败只记 warning，Key 无效/配额用完抛中文错误且不泄露 Key；只读公开一级评论，不存 Key、不写日志。`youtubeVideos` 补视频标题/频道/播放/点赞/评论数。
- **前端证据纯模块**：新增 `src/topics/topic-evidence.ts`（`EvidencePack` 类型、`parseEvidencePack()`、`packFromYouTubeComments()`、`insightFromEvidencePack()`、`mergeTopicInsights()`、`extractEvidenceKeywords()`）。支持导入 viral-topic-distill `insights.json`、通用证据 JSON、YouTube `commentThreads` 原始 JSON（可从 `cmt-<videoId>.json` 文件名补视频信息）、中英文字段 CSV/TSV、Markdown 笔记（选题/评论/爆款段落）；校验 2MB 上限并给出中文错误。新增 `src/topics/evidence-store.ts`（localStorage `ruok.topics.evidence.v1`，最多 5 份、配额不足递减保存）、`src/topics/topic-evidence-client.ts`。
- **选题生成扩展**：`src/topics/topic-generator.ts` 的 `TopicInsight` 增加可选 `comments` / `voiceGroups`，`Topic` 增加可选 `format`（建议内容形式），新增 `suggestedTopicFormat(platform, angle)`；`pickEvidence()` 在没有评论时优先引用高赞评论原话与点赞数，仅有分组时引用需求分组原话，原有蒸馏依据不变；`topicSource()` 带上「建议形式」。`server/topics-ai.ts` 的输入 schema 接受评论与分组、提示词加入高赞评论/需求分组并要求模型返回 `format`（缺失用平台/角度兜底）。
- **选题页 UI**：`src/topics/TopicsPage.tsx` 新增「评论证据 / 导入数据包」区块：YouTube 视频链接（1–5 个）、API Key（复用本机 `ruok.youtube.apiKey`，只随本次请求发送）、每视频评论数、抓取按钮；文件选择/粘贴导入；证据包历史切换、带入开关、删除、摘要/高频词/需求分组/高赞评论/原有选题展示、一键重算。支持与 YouTube 蒸馏同时勾选合并依据；规则与模型生成共用；选题卡与选题篮展示建议形式，`topics.css` 增加对应样式。
- **验证**：`npm run typecheck` 通过；`npm test` 完整套件通过；相关单测 `server/metrics/collectors/youtube-comments.test.ts`、`src/topics/topic-evidence.test.ts`、`src/topics/topic-generator.test.ts`、`server/topics-ai.test.ts`、`server/handoff.test.ts`、`server/metrics-api.test.ts` 共 41 项通过；`node scripts/build-desktop-ui.mjs` 构建通过。

## 12. 2026-12-21 评论区未解决问题 → 缺口选题（2.8.0）

- **未解决问题识别**：新增 `src/topics/topic-gaps.ts`（`isUnresolvedQuestion()`、`detectUnresolvedQuestions()`、`questionCore()`、`generateGapTopics()`）。识别中英文提问/求助（问号、中文疑问词、英文疑问开头），去掉符号后不足 4 个字符的跳过；按相似问句去重并保留点赞最高的一条，按点赞降序、无赞排后，默认最多 10 条。`questionCore()` 去掉「请问/大佬/求问」等客套前缀与结尾标点，供标题直接使用。不引入外部服务，也不复制第三方代码。
- **缺口选题生成**：`generateGapTopics()` 把未解决问题转成选题：标题按平台回应提问（小红书清单、抖音短句、视频号讲透、B 站答疑），hook 引用评论提问与点赞数（无赞不编数字），outline 给出可照做的回答结构，`format` 用平台/角度建议形式，`evidence` 写「评论区未解决：原话（赞数）」并在有来源视频时带 `evidenceUrl`；最多 10 条。
- **依据与模型链路**：`src/topics/topic-generator.ts` 的 `TopicInsight` 增加可选 `gaps`（`TopicInsightGap`）；`insightFromEvidencePack()` 自动从证据包评论识别未解决问题，`mergeTopicInsights()` 按问句去重并保留更高点赞。`server/topics-ai.ts` 的输入 schema 接受 `gaps`，提示词新增「评论区未解决的问题」清单并要求模型至少一半选题直接回应、在 `evidence` 引用原话。
- **选题页 UI**：`src/topics/TopicsPage.tsx` 在证据包详情中新增「评论区未解决问题」区块：展示问题与点赞数，点单条即按当前平台/角度生成选题，「一键全部出选题」按点赞顺序最多生成 10 条；`topics.css` 新增 `.topics-gaps`/`.topics-gap` 样式，沿用三套主题令牌。
- **B 站对标 UP 主蒸馏（多平台）**：新增 `server/metrics/collectors/bilibili-distill.ts`（`parseBilibiliDistillRefs()`、`distillBilibiliChannels()`），复用 `bilibili.ts` 的公开接口（wbi 签名空间作品列表、单作品 view、粉丝数），只读公开数据、不带登录态；`bilibili.ts` 的 `BilibiliWorkStat` 增加 `durationSec`（来自 view 的 `duration`）。蒸馏计算复用 `youtube-distill.ts` 的 `distillVideos()`/`bucketOf()`，爆款榜附相对本 UP 主播放中位数倍数；单个 UP 主失败只记警告，全部失败抛中文错误。`server/metrics-api.ts` 新增 `POST /api/metrics/bilibili/distill`；`youtube-distill.ts` 的 `DistillResult` 增加可选 `platform`（`youtube`/`bilibili`），`insightFromDistill()` 按平台输出「B 站 UP 主蒸馏」或「YouTube 对标蒸馏」来源文案。`distill-store.ts` 为 B 站新增独立的输入记忆 `ruok.metrics.bilibili-distill-last.v1`；`AnalyticsPage.tsx` 的对标蒸馏面板增加 YouTube / B 站平台切换与对应输入，结果卡片与爆款榜按平台显示 UID / 频道 ID；`topics/TopicsPage.tsx` 的对标依据标题与引导改为「频道 / UP 主蒸馏」。仍不支持的直接蒸馏：小红书、抖音、X、TikTok 无公开作品列表接口，继续通过数据包导入或运营采集覆盖。
- **Reddit 公开热帖 / 评论采集（多平台评论区需求）**：新增 `server/metrics/collectors/reddit-evidence.ts`（`parseRedditTargets()`、`fetchRedditEvidence()`），只走 Reddit 公开 JSON：社区名/链接取近一月热门帖子（`/r/<sub>/top.json?t=month`，5–25 条，默认 10）当爆款样本，帖子链接（`/r/<sub>/comments/<id>`、`redd.it/<id>`）取公开一级评论（5–50 条，默认 20，不抓楼中楼、过滤 `[deleted]`/`[removed]`）；最多 5 个目标，单目标失败只记警告（含 HTTP 403 限流提示），全部失败抛中文错误，不带登录态与凭据。`server/metrics-api.ts` 新增 `POST /api/metrics/reddit/evidence`；`src/topics/topic-evidence.ts` 的 `EvidenceSource` 增加 `reddit`，新增 `RedditEvidenceResult` 与 `packFromReddit()`（社区/帖子作 `platform: 'reddit'` 爆款样本，评论进 `EvidenceComment` 并自动参与未解决问题识别），`evidence-store.ts` 白名单接受 `reddit`；`src/topics/topic-evidence-client.ts` 新增 `fetchRedditEvidence()`；`TopicsPage.tsx` 在证据面板新增 Reddit 采集区块（目标、每社区热帖数、每帖评论数、抓取按钮与提示）。仍不支持直接采集：TikTok、X、小红书、抖音没有公开匿名接口，继续通过数据包导入或运营采集覆盖。
- **版本**：`package.json`、`desktop/windows-version.json`（`appVersion` 2.8.0、`windowsRevision` `ruok-2.8.0`、`windowsBuild` 2026122103）、`server/aitoearn-mcp.ts` 客户端版本同步升级。
- **验证**：`npm run typecheck` 通过；新增 `src/topics/topic-gaps.test.ts` 3 项、`server/bilibili-distill.test.ts` 3 项、`server/reddit-evidence.test.ts` 4 项，`server/topics-ai.test.ts` 新增 1 项 prompt 用例，`server/metrics-api.test.ts` 新增 B 站蒸馏与 Reddit 证据路由冒烟各 1 项，`src/topics/topic-generator.test.ts` 新增 B 站来源标签与 B 站输入记忆 2 项；`npm test` 主套件 620 项（611 通过、0 失败）、桌面套件 93 项（91 通过、0 失败）、OpenScreen Vitest 通过；`npm run lint:motion` 与 `node scripts/build-desktop-ui.mjs` 构建通过；浏览器实测（headless Chrome，烟褐主题，1280 宽）证据包含 4 条评论时展示 3 条未解决问题（非提问被过滤），单条点击生成 1 条、一键全部生成 3 条，依据引用原话与点赞数，无页面错误与横向溢出；运营分析页平台切换与 B 站输入渲染正常；选题页 Reddit 采集区块与模拟返回渲染正常。

## 13. 2026-12-22 多平台链接直连证据与规则 10 条（2.9.0）

- **多平台直连采集**：新增 `server/metrics/collectors/multi-evidence.ts`（`fetchMultiEvidence()`、`MULTI_EVIDENCE_PLATFORMS`），复用现有公开采集器，只产出选题证据样本、不写运营库：B 站走公开接口取作品与可选 UID 最近作品（含播放/点赞/评论/作者/发布时间）；X 走 syndication 公开接口取推文正文、点赞、回复与作者；抖音用本机 Chromium 渲染公开页截获作品数据；小红书沿用已登录持久化浏览器会话读单篇笔记（需先在运营分析扫码登录）。TikTok 无公开匿名接口，明确报中文错误并引导用数据包导入；单条失败只记 warnings，全部失败抛错。
- **路由与证据包**：`server/metrics-api.ts` 新增 `POST /api/metrics/evidence/collect`；`src/topics/topic-evidence.ts` 的 `EvidenceSource` 增加 `platform`，新增 `MultiPlatformEvidenceResult`、`MULTI_EVIDENCE_LABELS`、`packFromMultiPlatform()`（直连样本进 `EvidenceVideo`，来源写「直连采集 · 平台名」），`evidence-store.ts` 白名单接受 `platform`；`src/topics/topic-evidence-client.ts` 新增 `fetchMultiPlatformEvidence()`。
- **选题页 UI**：`TopicsPage.tsx` 在证据面板新增「多平台链接直连采集（B 站 / X / 抖音 / 小红书）」区块：品牌图标平台切换、链接输入、B 站 UID / 抖音主页可选字段、条数上限（小红书最多 5、其余最多 20）；沿用 `.topics-chips` / `.topics-chip` 与现有字段样式。
- **规则选题 10 条**：`src/topics/topic-generator.ts` 的 `generateTopics()` 在有数据依据（对标蒸馏、评论证据、未解决问题等）时生成 10 条，与模型口径一致；没有依据保持 6 条；钩子模板用尽时允许复用，避免不足 10 条。
- **B 站公开评论采集**：`bilibili.ts` 的 `BilibiliWorkStat` 增加 `aid`（来自 view）；新增 `server/metrics/collectors/bilibili-comments.ts`（`fetchBilibiliComments()`），先取作品 view，再优先用 wbi 签名的 `/x/v2/reply/wbi/main`（mode=3 热度）拿一级评论、失败回退旧 `/x/v2/reply`，合并置顶与普通评论、去重并过滤空内容，按点赞降序；最多 5 个作品 × 每作品 5–50 条（默认 20），单作品失败只记警告。`server/metrics-api.ts` 新增 `POST /api/metrics/bilibili/comments`；`src/topics/topic-evidence.ts` 新增 `BilibiliCommentsResult`、`packFromBilibiliComments()` 与来源 `bilibili-comments`（来源文案「B 站公开评论」），`evidence-store.ts` 白名单接受；`topic-evidence-client.ts` 新增 `fetchBilibiliCommentEvidence()`；`TopicsPage.tsx` 证据面板新增「B 站公开评论（公开接口）」区块（1–5 个作品链接/BV/av、每作品评论数 5–50、抓取按钮）。
- **版本**：`package.json`、`desktop/windows-version.json`（`appVersion` 2.9.0、`windowsRevision` `ruok-2.9.0`、`windowsBuild` 2026122201）、`server/aitoearn-mcp.ts` 客户端版本同步升级；`README.md` 2.9.0 更新说明同步。
- **验证**：`npm run typecheck` 通过；新增 `server/multi-evidence.test.ts` 4 项、`server/bilibili-comments.test.ts` 4 项，`server/metrics-api.test.ts` 新增多平台直连与 B 站评论路由冒烟各 1 项；`src/topics/topic-generator.test.ts` 随规则 10 条更新断言；`npm test` 主套件 630 项（621 通过、0 失败）、桌面套件 93 项（91 通过、0 失败）、OpenScreen Vitest 通过；`npm run lint:motion` 与 `node scripts/build-desktop-ui.mjs` 构建通过；浏览器实测选题页多平台直连区块切换平台、模拟返回并带入证据正常。

## 14. 2026-12-22 小红书首屏评论采集（2.10.0）

- **采集器**：`server/metrics/collectors/xhs.ts` 新增 `XhsCommentStat`、`xhsCommentsFromRaw()`，`XhsNoteStat` 增加可选 `comments`，`XhsBatchInput` 增加可选 `comments` / `commentsLimit`；兼容评论原始结构的 `comments.list` 或数组、`content` / `noteContent` 文本、`likeCount` / `likedCount` 数字或「1.2万」、秒/毫秒 `createTime`，过滤空内容与重复 id，按点赞降序、上限 50。`xhs-browser.ts` 的 `noteStat(ref, options)` 在要求评论时一并读取首屏评论，并在首屏为空时最多再等 2 次（每次 1 秒）；`xhs-worker.ts` 透传 `comments` / `commentsLimit`。
- **采集入口**：新增 `server/metrics/collectors/xhs-comments.ts`（`fetchXhsComments()`），复用 `parseXhsRefs()` 与 `runXhsBrowser()`，最多 5 篇笔记 × 每篇 5–50 条（默认 20）；单篇失败只记警告，全部失败抛中文错误，首屏没有评论时仍返回笔记样本并写提示；`server/metrics-api.ts` 新增 `POST /api/metrics/xiaohongshu/comments`。
- **证据包与 UI**：`src/topics/topic-evidence.ts` 的 `EvidenceSource` 增加 `xiaohongshu-comments`，新增 `XhsCommentsResult` 与 `packFromXhsComments()`（来源文案「小红书首屏评论」），`evidence-store.ts` 白名单接受；`topic-evidence-client.ts` 新增 `fetchXhsCommentEvidence()`；`TopicsPage.tsx` 证据面板新增「小红书首屏评论（需先登录小红书）」区块（1–5 篇带 `xsec_token` 链接、每篇 5–50 条、抓取按钮），说明只读首屏、不滚动、不调签名接口。
- **版本**：`package.json`、`desktop/windows-version.json`（`appVersion` 2.10.0、`windowsRevision` `ruok-2.10.0`、`windowsBuild` 2026122202）、`server/aitoearn-mcp.ts` 客户端版本同步升级；`README.md` 2.10.0 更新说明同步。
- **验证**：`npm run typecheck` 通过；新增 `server/xhs-comments.test.ts` 4 项、`server/metrics-api.test.ts` 新增小红书首屏评论路由冒烟 1 项；`npm test` 主套件 635 项（626 通过、0 失败）、桌面套件 93 项（91 通过、0 失败）、OpenScreen Vitest 通过；`npm run lint:motion` 与 `node scripts/build-desktop-ui.mjs` 构建通过；浏览器实测选题页小红书首屏评论区块模拟返回并带入未解决问题正常。

## 15. 2026-12-24 开场钩子按「黄金 3 秒钩子公式」生成（2.11.0）

- **心法与自检**：新增 `src/topics/hook-formulas.ts`，把五条心法（零铺垫、数字 + 痛点、好奇缺口、双通道、开头赛马）落成 `HOOK_FORMULAS` 常量，并提供 `checkHook()`（四项自检：不自我介绍、3 秒交代主题且 45 字内、自带悬念或利益、数字或点名痛点）、`hookCaption()`（首帧大字压到 12 字；标题带冒号时取冒号后的结论，避免把「做这个主题前先看这篇」这类引子截成大字）、`hookVariantLabel()`、`HOOK_RACE_SIZE = 5`；全部为纯函数，不联网、不调用模型。
- **规则生成**：`src/topics/topic-generator.ts` 的 `HOOK_PATTERNS` 改为「模板 + 心法标签」，每个角度从 4 条扩到 6 条并按「零铺垫 / 数字 + 痛点 / 好奇缺口」分档；`Topic` 新增可选 `hookVariants`（`HookVariant` 带 `formula`），每条选题从主钩子往后轮转凑满 5 条不同心法的备选开场，主钩子与批量去重逻辑不变。
- **模型生成**：`server/topics-ai.ts` 的提示词加入五条心法全文，要求 hook 45 字内、前 3 秒交代主题、`hookVariants` 再给 3–4 条不同心法备选；`itemSchema` 接受 `hookVariants`（数组或换行字符串），解析时裁剪、去重、去掉与主钩子重复的，最多留 5 条；`README.md` 2.11.0 更新说明同步，`package.json`、`desktop/windows-version.json`（`appVersion` 2.11.0、`windowsRevision` `ruok-2.11.0`、`windowsBuild` 2026122401）、`server/aitoearn-mcp.ts` 客户端版本升级。
- **界面**：`src/topics/TopicsPage.tsx` 选题卡新增 `HookMeta`（首帧大字 + 钩子自检 x/4 与待改项，`title` 给出改法）与 `HookRace`（默认收起的「开头赛马 N 条」，展开按心法标签列出备选开场）；`src/workspace/handoff.ts` 的 `topicSource()` 把备选开场写进「复制脚本」，序号接在主钩子之后；`src/topics/topics.css` 新增对应样式，沿用 `--tp-*` 与 `--ruok-*` 主题令牌，三套主题通用。
- **验证**：`npm run typecheck` 通过；新增 `src/topics/hook-formulas.test.ts` 6 项（心法字段、自检拦截自我介绍与超长开场、首帧大字截断与冒号取结论、赛马标签、四个平台 × 五个角度都产出 5 条不同心法赛马、规则钩子自检至少 3/4）；`server/topics-ai.test.ts` 新增开头赛马解析 1 项并补充五条心法进提示词的断言；`npm test` 主套件 642 项（633 通过、0 失败）、桌面套件 93 项（91 通过、0 失败，2 项 macOS 跳过）、OpenScreen Vitest 10 项通过；构建产物在三套主题（umbra / warm / original）下实测：6 张选题卡各自带首帧大字与「钩子自检 4/4 · 可以直接开拍」，展开「开头赛马 5 条」得到 5 个心法标签，无横向溢出，截图见 `ruok-ui-preview/20-topics-hook-formula-{umbra,warm,original}.png`。

## 16. 2026-12-24 爆款跨界拆解复刻与评论区引爆（2.12.0）

- **拆解与句式库**：新增 `src/topics/viral-remix.ts`——`REMIX_PARTS`（题、钩、构、情四件套）、`REMIX_STRATEGIES`（跨界移植、旧母题换壳、三成独家干货）、`titleFormula()` / `formulaBank()`（把标题归纳成数字清单式、时间承诺式、反常识式、提问式、对比反差式、结果前置式六种句式，给出条数与代表标题）、`titleFromFormula()`（从句式一步起出可改的标题，选题页句式库每行一键复制）、`reissuePlan()`（把存过的旧选题当母题，保留句式与情绪落点，给出新切口 / 新案例 / 新形式三处换法与按月计的「够不够新观众」，输出可复制清单）、`exclusiveValue()`（数据 / 案例 / 金句 / 实操四类命中，至少两类才算「三成干货」）。全部纯函数，不联网、不调用模型。
- **蒸馏与角度**：`insightFromDistill()` 输出的 `TopicInsight` 增加 `titleFormulas`（爆款榜 + 各频道最近作品标题合并统计）；`TOPIC_ANGLES` 新增「跨界移植」`cross-niche` 与「旧母题换壳」`reissue`，四个平台的标题模板、开场钩子（各 6 条带心法标签）、大纲、建议形式与角度词全部补齐；`server/topics-ai.ts` 的 `insightSchema` 与 `angleSchema` 同步放行新字段与新角度。
- **互动设计**：新增 `src/topics/engagement.ts`——`engagementPlan()`（按角度给讨论缺口 + A / B 二选一提问 + 置顶评论，`DISCUSSION_GAP_RATIO = 0.2`）、`seedComment()`（补充 / 彩蛋 / 反问 / 追问 / 参数 / 翻车点 / 新旧对比七种写法，按角度各取一种）、`firstHourActions()`（置顶补充、固定二选一、前 60 分钟接梗回复、当天把高赞追问转成选题）；`Topic` 增加可选 `engagement`，规则生成全部填充，模型生成优先用模型给的 `gap` / `poll`，置顶评论按同一套规则补齐。
- **模型提示词**：`server/topics-ai.ts` 新增四件套逐条规则、两条复刻打法、三成独家干货要求、句式库清单，以及 `gap` / `poll` 两个字段的输出要求；`itemSchema` 接受两字段，JSON 示例同步更新。
- **界面与交接**：选题页选题卡在「开头赛马」下新增「互动设计」三行（讨论缺口 / 二选一 / 置顶评论，置顶带复制按钮），对标面板新增「标题句式库」清单（每行可一键起标题），选题篮每条新增「换壳」按钮，展开为旧母题换壳清单（保留句式 + 三处换法 + 复制）；`src/workspace/handoff.ts` 的 `topicSource()` 把互动设计与置顶评论写进复制脚本；`src/publish/PublishPage.tsx` 结果区新增「三成独家干货」检查（x/4 类）与「发布后首小时」四步动作；`src/topics/topics.css`、`src/publish/publish.css` 补对应样式，沿用 `--tp-*` / `--ruok-*` / `--pub-*` 令牌，无裸时长动效。
- **验证**：`npm run typecheck` 与 `npm run lint:motion` 通过；新增 `src/topics/viral-remix.test.ts` 7 项、`src/topics/engagement.test.ts` 4 项；`server/topics-ai.test.ts` 补提示词与互动设计解析断言（9 项）、`server/handoff.test.ts` 补复制脚本断言（含置顶评论），选题相关测试全通过；构建产物在三套主题下实测：6 张选题卡各带讨论缺口、二选一与可复制的置顶评论，点击复制提示「已复制置顶评论」，角度里可选「跨界移植 / 旧母题换壳」，切到跨界移植后仍出 6 张且互动设计齐全，选题篮存一条后「换壳」展开三处换法并提示「已复制换壳清单」，无横向溢出，截图见 `ruok-ui-preview/21-topics-remix-engagement-{umbra,warm,original}.png`、`22-topics-cross-niche-{umbra,warm,original}.png`、`23-topics-seed-comment-{umbra,warm,original}.png` 与 `24-topics-reissue-basket-{umbra,warm,original}.png`。

## 17. 2026-12-25 出片审片补节奏与色彩标签机检（2.13.0）

- **借鉴来源**：`Leonxlnx/cinetic`（MIT，https://github.com/Leonxlnx/cinetic ）的 `skills/cinetic-studio/scripts/tempo.py` 的「先找出最弱的几秒再锁画面」思路。只借鉴方法，未复制其代码，也未引入其 Skia / opencv / uharfbuzz 依赖与 Remotion 组件库；本机渲染链路不变。
- **新增 `server/general/pace.ts`**：`parseFreeze()` 解析 ffmpeg `freezedetect` 输出（片尾没有 `freeze_end` 时按片长收尾，避免漏报拖尾静止）、`parseSceneCuts()` 解析 `select=gt(scene,0.1)` + `showinfo` 的画面变化秒数、`paceSummary()` / `paceChecksFrom()` 合成判定（静止 ≥1.2 秒记为弱段落，短片不误判）、`paceChecks()` 跑两次 ffmpeg 取原始数据、`colorTagCheck()` 检查 H.264 的 `pix_fmt` 与色彩空间（未标注按 bt709 处理，标成 bt2020 / ntsc 等判不通过并给出导出参数）。
- **接入审片**：`server/general/review.ts` 的 `probe()` 增加 `pix_fmt,color_space,color_transfer,color_primaries` 字段，`machineChecks()` 在黑场检查之后追加色彩标签与节奏两项机检；`reviewPrompt()` 第 4 条改为优先使用机检给出的静止段落与最长无变化间隔的精确秒数写 issues。画幅、时长、音轨、响度、黑场等原有机检不变。
- **验证**：`npm run typecheck` 通过；新增 `server/general/pace.test.ts` 7 项（freezedetect 解析含片尾收尾、场景切换解析、弱段落与最长间隔判定、长静止给秒数与改法、间隔大半停着才算没变化、短片不误判、色彩标签判定）；`npm test` 主套件 693 项（684 通过、0 失败、9 跳过）、桌面 93 项（91 通过、0 失败）、OpenScreen 10 项通过；真实视频实测（红场 2 秒静止 + testsrc2 运动 3 秒 + 蓝场 3 秒静止，bt709 标记）：检出静止段落 `0.0–2.0 秒（2.0 秒）`、`5.0–8.0 秒（3.0 秒）`，画面变化 2 次、最长间隔 3.0 秒，色彩标签 `yuv420p / bt709` 通过。
- **测试 glob 修正**：`package.json` 的 `test` 脚本由 `server/*.test.ts` 改为 `"server/**/*.test.ts"`。原 glob 不递归子目录，`server/general/` 下 3 个与 `server/metrics/collectors/` 下 1 个既有测试（共 28 项）长期不进主套件；预演单独跑这 4 个文件 28 项全通过、无缺依赖或过时断言，改 glob 后主套件由 664 项增至 692 项。新增的 `pace.test.ts` 因此可以放在 `server/general/` 与源码同目录。
- **审片机检全链路预演**：临时脚本用 ffmpeg 生成三段测试片，直接调 `machineChecks()`（不起智能体、不跑渲染），每次 0.8–1.6 秒产出 8 项。合格片（12 秒、4 段硬切、440Hz 音轨、bt709）全通过，最长间隔 3.0 秒；同一片按「要求 30 秒」审只挂时长一项；问题片（0–2.5 秒静止、2.5–5 秒运动、5–12 秒静止拖尾、静音音轨、标成 bt2020）同时报出静音、色彩空间、2 段静止（`0.0–2.5`、`5.0–12.0`）与 7 秒无变化；渐变运动片（12 秒全程在动、没有硬切）暴露下面的误报。
- **修正长间隔误报**：`select=gt(scene,0.1)` 只认硬切，匀速推近、渐变、文字动效这类连续运动会被算成 0 次变化，原实现因此把一条一直在动的片子判成「超过 4 秒没有变化」，并让智能体为不存在的静止去返工。现在 `paceSummary()` 多算 `gapStill`（最长间隔内真正静止的秒数），只有间隔里过半时间真的停着才判不通过，否则文案写「这一段画面一直在动，只是没有硬切」；`paceChecksFrom()` 文案里的 4 秒也改为按 `gapLimit` 输出。复测该渐变片由 1 项不通过变为 8 项全通过，问题片仍报满 4 项。

## 18. 2026-12-25 新增创意库（2.14.0）

- **来源与边界**：数据来自用户提供的一份公开流传「100 个起号创意」清单（飞书文档）。只抽取画面、为什么有效、适合赛道与风险四类事实并改写成短句，没有复制原文段落，也没有引入原文的图片与 PDF。无新增依赖、无网络请求，数据随包内置。
- **新增 `src/ideas/idea-library.ts`**：`CreativeIdea` 类型与 100 条数据（编号 1–100，十个方向各 10 条）；`IdeaCapability` 区分 `local`（能在 RUOK 里直接出片）与 `external`（要外部视频模型生成画面）；`risk` 只记录版权、商标、功效与肖像上的合规提醒；纯函数 `filterIdeas` / `countIdeas` / `groupIdeas` / `matchesIdeaSearch` 负责搜索与筛选，`ideaHook` / `ideaOutline` / `ideaScript` 生成开拍脚本，`basketTopicFromIdea` / `mergeBasketTopic` 负责并进选题篮。
- **分级依据**：RUOK 的出片是 HTML 逐帧渲染（文字、图形、动效、版式），写实奇观与角色表演渲染不出来，硬接只会做成图文卡配旁白。因此只有 8 条标 `local`（#18 余额与购物车、#79 诗词具象、#84 复利滚雪球、#85 信号翻山越岭、#87 内耗情绪、#88 机翼气流、#89 太阳熄灭 8 分钟、#90 大模型思考），其余 92 条明确标注要外部生成，避免审片与智能体为渲染不出来的画面返工。
- **新增 `src/ideas/IdeasPage.tsx` 与 `src/ideas/ideas.css`**：`/ideas` 路由、工作台「准备」组模块（图标 Clapperboard）。页面提供搜索、四档筛选（全部 / 能直接出片 / 要外部生成 / 有合规提示、计数跟随搜索词）、按十个方向分组的卡片、空状态，以及「复制开拍脚本」「存进选题篮」「用这条出片」（仅 `local`）。样式沿用原色、浅色、烟褐三套主题变量。
- **与智能选题打通**：选题篮共用 `localStorage` 键 `ruok-topic-basket`，字段与智能选题页的 `SavedTopic` 对齐，同标题不重复、最多 60 条；存进去的创意会出现在 `/topics` 的选题篮里，与规则选题、模型选题一起排期。
- **合规**：16 条带 `risk`（乐高等商标、超人与钢铁侠等版权角色、护肤与防晒功效宣称、真人老照片肖像授权、科普数据准确性、惊悚内容审核口径），页面卡片与开拍脚本都会带出，并在页尾说明「不是不能做，是发布前要改」。
- **验证**：`npm run typecheck` 通过；新增 `src/ideas/idea-library.test.ts` 8 项（编号连续不重复、十方向各 10 条、必填字段与合规条目、能力分级恰好 8 条、搜索多词同时命中、筛选与计数、转选题角度与钩子、选题篮去重与 60 条上限）通过；`npm test` 主套件 701 项（692 通过、0 失败、9 跳过）、桌面 93 项（91 通过、0 失败）、OpenScreen 10 项通过；`node scripts/build-desktop-ui.mjs` 生产构建通过。
