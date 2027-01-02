# dsh-icode 隔离真实自动化测试与全维功能验收套件（`tests/qa/`）

本目录归档 `dsh-icode` 的隔离自动化测试、视觉与换肤统一审计以及真实生态插件验收脚本。

- **源码受 Git 管理，运行缓存与报告留本地**：脚本源码归档在 `tests/qa/`；可重建的重型运行工具链（`icode-venv/`、`dsh-cli/`、`playwright/`、`ecosystem*/`、`shims/`）与每次生成的截图/HTML 报告默认写入 `.local/test-env/`（已被 `.gitignore`、打包和精简市场发布包自动排除）。
- **精简发布包零膨胀**：`scripts/ci/release.mjs` 的 `prepareSlimDist` 仅打包运行态文件，自动排除 `tests/`，不影响 DSH 插件市场精简包体积。
- **零宿主污染**：隔离 `DSH_HOME`、`HOME`、`CHRYS_SESSION_ROOT_DIR` 与 `XDG_CONFIG_HOME`，绝不读写本机真实 `~/.dsh` 或 `~/.chrys`。
- **Worktree 缓存自动共享**：在关联 git worktree 中执行 `node tests/qa/run.mjs ...` 时，会自动复用主仓库已初始化的 `.local/test-env/` 缓存（亦可通过 `DSH_ICODE_QA_CACHE` 指定自定义缓存目录）。

历次版本验收结论记录在：[VERSION-LOG.md](./VERSION-LOG.md)。

---

## 1. 文件清单

| 文件 | 用途 |
| --- | --- |
| `run.mjs` | 统一测试与验收入口（`node tests/qa/run.mjs <cmd>`，`fish`/`bash`/`zsh` 通用，自动设置 `SHELL=/bin/bash` 保障 PTY 用例） |
| `setup.mjs` | 幂等工具链与真实生态插件安装 / 同步 / 自检（自动对齐 `package.json`、`prepare-native-hosted.ps1` 与 `backend/compat.py`，并在 `.local/test-env/` 生成 Linux 启动适配层与环境变量脚本） |
| `lib/ux-audit.mjs` | 可复用视觉美学、设计一致性与皮肤中心统一审计器（CSS 静态扫描、4 视口几何碰撞/截断/Buddy 遮挡、多皮肤表面/主色/对比度、中文冻结标题、Electron `no-drag`） |
| `test-new-arch-5pillar.mjs` | **v2 全新架构 15 项五维功能+设计+换肤验收（`P1-01 ~ P5-03`）**：同装五大真实生态插件（`dsh-better-sidebar`、`dsh-ops`、`@changfenhuang/dsh-genui`、`@nanmicoder/dsh-agent-teams`、`@linxin666/dsh-client-ui-skin-center` + 自定义暖陶土皮肤 `warm-amber-qa`），输出带截图的可视化 HTML / Markdown / JSON 报告 |
| `test-new-arch.mjs` | v2 零 iframe 架构 7 项快速真机验收（`NA-01 ~ NA-07`） |
| `test-package.mjs` | 真实发布包烟测：`npm run package` -> 独立解压 `dist/dsh-icode-<ver>.zip` -> `--install-web` -> 真实浏览器聊天与工具调用 -> `--remove-web`（同时兼容 v2 零依赖包、v2 原生包与经典包） |
| `test-acceptance.mjs` | 经典 iframe 架构 8 项真实生态功能验收（`FA-01 ~ FA-08`） |
| `test-user-journeys.mjs` | 经典 iframe 架构 9 项真实用户端到端旅程（`UJ-01 ~ UJ-09`） |
| `test-swarm.mjs` | 经典 iframe 架构 8 项 `@nanmicoder/dsh-agent-teams` 蜂群模式验收（`SW-01 ~ SW-08`） |
| `test-bridge.mjs` | 经典架构影子 Agent + 默认开放工具目录 + 错误透出 E2E |
| `test-live-llm.mjs` | 可选真实大模型端到端功能验收（配置 `.local/test-env/live-llm.json` 或 `DSH_ACCEPT_API_KEY`，参考 `live-llm.example.json`） |
| `sandbox.mjs` | 交互式隔离沙盒启动器（`--mode fixture|live`，状态与工作区在 `~/.cache/dsh-icode-sandbox/`） |
| `VERSION-LOG.md` | 历次版本测试与功能验收台账 |

---

## 2. 常用命令速查

```bash
# 环境同步与健康检查
node tests/qa/run.mjs doctor
node tests/qa/run.mjs sync [--force]

# v2 新架构标准版本验收
node tests/qa/run.mjs offline                             # 12 项离线静态/打包/精简发布门禁
node tests/qa/run.mjs unit                                # 全量 npm test（真实 iCode + DSH CLI + PTY）
node tests/qa/run.mjs unit tests/native-bridge.test.js    # 指定单个或多个测试文件
node tests/qa/run.mjs accept-new-arch                     # 五维 15 项真机功能 + 设计 + 多皮肤 + 蜂群验收
node tests/qa/run.mjs package                             # 发布包 ZIP 真机实装冒烟
node tests/qa/run.mjs all                                 # 一键全流程（自动识别 v2/经典流水线并生成报告）

# 指定其他 worktree / 分支目录测试
node tests/qa/run.mjs accept-new-arch --target /path/to/worktree

# 经典架构与专项测试
node tests/qa/run.mjs tui
node tests/qa/run.mjs browser [standard|all|ids...]
node tests/qa/run.mjs accept
node tests/qa/run.mjs journeys
node tests/qa/run.mjs swarm
node tests/qa/run.mjs accept-live

# 交互式手工实测隔离沙盒
node tests/qa/run.mjs sandbox --mode fixture --port 18765
node tests/qa/run.mjs sandbox --mode live --port 18766
node tests/qa/run.mjs sandbox --mode fixture --from-zip --port 18765
```

---

## 3. Linux 本地实测边界声明

- **已真实覆盖**：离线静态/清单/双重可重现打包/精简发布、全部非 Windows 单元测试与原生 iCode Python 后端测试、真实 `node-pty` 终端测试、真实 iCode TUI 基准、真实 DSH Web `0.4.0-rc.2` + Chromium + iCode `0.43.0` + 5 大共存生态插件全维验收、真实 ZIP 发布包安装/运行/卸载。
- **未覆盖（需 Windows x64 / GitHub Hosted Native CI）**：Windows Electron Desktop（`npm run test:desktop`）、Windows 专属启动器脚本（`start.cmd` / `start-desktop.cmd` / `tests/launcher.test.js` 平台放行路径）、Windows 文件沙盒拒绝与 8.3 短路径/junction 回归。
