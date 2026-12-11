# RUOK

RUOK 是本地视频工具：通用剪辑、录屏运镜与智能体出片。编辑不需要账号，工程与素材都留在本机。当前只维护 **Windows x64 安装版**，不提供 macOS 构建。

代码基线是 OpenTake Standard 1.1.3（AGPL-3.0-only）。本仓库是冻结基线后的独立演进，不再合并上游代码，也不连接上游更新服务或 Pro 服务。上游来源、逐项改动与许可说明见 [RUOK-PROVENANCE.md](RUOK-PROVENANCE.md)。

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

`npm run typecheck` 单独验证 TypeScript。`npm run build:native` 编译 Windows 原生录制/合成组件，缺少 MSVC 工具链时会明确报错。`npm test` 需要先装好依赖；个别桌面用例还需要 `unzip` 与 Chromium。

## 构建 Windows 安装包

```sh
npm run build
npm run build:installer
```

产物是 `RUOK-Setup-<version>-x64.exe`。默认不签名，首次运行会出现「Windows 已保护你的电脑」，点「更多信息 → 仍要运行」即可。构建细节见 [BUILD-WINDOWS.md](BUILD-WINDOWS.md) 与 [WINDOWS-INSTALLER.md](WINDOWS-INSTALLER.md)。

### 代码签名（Azure Trusted Signing）

签名链路已接好，配置齐全就自动签，缺任意一项都按未签名构建，不会让打包失败。需要七个值：

| 变量 | 放哪里 | 说明 |
| --- | --- | --- |
| `AZURE_TENANT_ID` | Actions Secret | Entra 租户 |
| `AZURE_CLIENT_ID` | Actions Secret | 服务主体应用 ID |
| `AZURE_CLIENT_SECRET` | Actions Secret | 服务主体密钥 |
| `RUOK_SIGN_ENDPOINT` | Actions Variable | 如 `https://eus.codesigning.azure.net/` |
| `RUOK_SIGN_ACCOUNT` | Actions Variable | Trusted Signing 账户名 |
| `RUOK_SIGN_PROFILE` | Actions Variable | 证书配置文件（Certificate Profile）名 |
| `RUOK_SIGN_PUBLISHER` | Actions Variable | 证书上的发布者名称，须完全一致 |

本地构建时把这七个设成环境变量即可，`npm run build:installer` 会走同一套判断。CI 在配置了 `RUOK_SIGN_PUBLISHER` 时会额外校验签名有效性，签名无效直接失败。

## 功能

| 能力 | 状态 |
| --- | --- |
| 通用剪辑：不用风格 / 上传视频 / 给文案 / 时间线 | 有 |
| 录屏运镜、时间线、成片导出 | 有，需另装 OpenScreen 2.1.2 或兼容版本 |
| 智能体接入：命令行账号登录与 API 密钥 | 有，支持 Codex、Kimi、MiniMax Code 等 |
| 口播剪辑 | 有：逐字稿拆句、删静音与口误、SRT/VTT/剪切清单导出 |
| 文案发布 | 有：本机智能体按平台生成，复制或导出 Markdown |
| 运营分析 | 有：手动录入或 CSV 导入，单条面板、对比、归因与建议 |
| 动效库、链接读取、智能选题 | 有 |
| 风格库 | 100 个目录可用，部分预览尚未渲染 |
| Claude Code | 默认关闭，可在设置中启用 |

本仓库不包含上游 Pro 的授权、入口与更新服务，也没有付费墙。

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