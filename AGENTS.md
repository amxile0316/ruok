# RUOK 安装与验收（Windows）

本仓库只维护 Windows x64 安装版，不提供 macOS 步骤。先完整读 README.md，再按本文执行。不要读取用户的密码、令牌或私钥；智能体登录与 API 密钥输入由用户自行完成。

## 首次构建

1. 安装 Node.js 24.15.0 或更新的 24.x（含 npm），重新开终端确认 `node --version`。
2. 安装依赖：

```sh
npm ci
npm --prefix vendor/openscreen ci --ignore-scripts
```

3. 生成桌面端资源：

```sh
node scripts/build-desktop-ui.mjs
npm start
```

4. 验证：`npm run typecheck`；依赖齐全后运行 `npm test`（个别桌面用例还需要 `unzip` 与 Chromium）。验收以实际打开的首页、通用剪辑、录屏运镜为准，不把构建通过当作功能验收。

## 出片环境

用户接通智能体后运行 `npm run doctor`，它检查 Python 3 + numpy、FFmpeg/ffprobe、Chromium 和智能体登录。缺项按 README 说明安装命令，保留用户输入，不擅自安装或改动系统环境。

OpenScreen 由用户从官方发布页安装，推荐 2.1.2。不要从第三方镜像下载，也不要代用户授权屏幕录制权限。

## 打包

```sh
npm run build
npm run build:installer
```

产物为 `RUOK-Setup-<version>-x64.exe`，未做代码签名。原生录制/合成组件需要 Visual Studio C++ 生成工具（MSVC x64 与 Windows SDK）。构建与安装细节见 BUILD-WINDOWS.md、WINDOWS-INSTALLER.md。

## 约束

- 不使用提权安装，不修改系统设置，不关闭系统安全保护，不覆盖用户工程或同名安装。
- 不下载来路不明的二进制，不从第三方镜像获取 OpenScreen、FFmpeg 或 Chromium。
- 更新通道已关闭（`upgrade.json` 的 `endpoint` 为空）。不要尝试从上游仓库读取更新清单、源码包或安装包；本仓库不合并上游演进。
- 默认工程目录是 `%USERPROFILE%\Videos\RUOK Projects`。测试或并行安装用独立的 `OPENTAKE_STANDARD_USER_DATA` 与 `LINK_READER_PROJECTS_DIR` 绝对路径。
- 任何失败都要保留工程和日志，说明下一步与影响范围，不能声称已完成。
- 许可为 AGPL-3.0-only；任何修改都要记录到 RUOK-PROVENANCE.md。