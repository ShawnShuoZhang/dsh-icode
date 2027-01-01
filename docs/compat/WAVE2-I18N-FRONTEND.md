# WAVE2 前端与 DSH Locale 完整英文化（t49，RM-F04-I18N-01 M1/M2/M4/M5）

日期：2027-01-01（Asia/Shanghai）。范围：`src/`、`locale/`、`tests/`、`scripts/package.py`、`docs/DETAIL.en.md`、本报告。后端/原生 Localizer 属 M3，由 `icode-specialist` 的 t50 独立修改/提交；本任务只把 active locale 正确传入并原样展示后端返回文本。未改合同/矩阵/路线/README/CHANGELOG/.github/其它 owner 报告；最终本地提交 SHA、干净工作树验证和包计数见完成报告。t43/t14 独立复验后才可更改矩阵状态。

## 1. 结果摘要

- **M1 DSH 外显/元数据/Config/诊断**：`locale/en.json` 的 title/description 完整英文，`meta.detail="docs/DETAIL.en.md"` 指向真实存在的英文详情资源；删除原来的 `fallback:"zh-Hans"` 声明。`locale/zh.json` 继续使用原中文详情。`docs/DETAIL.en.md` 新增且无任何中文/CJK 全角标点，已加入 `scripts/package.py` 显式 REQUIRED_RESOURCES。Config Schemastery 描述改为读取当前请求 locale 的 getter；`tools.js` 的 agentless/safe-mode guidance 改为调用时取值，避免 Host 模块加载时冻结中文。Plugin Manager 元数据继续由 DSH 官方 `resolveText` 解析 locale JSON。
- **M2 插件自有 Web UI**：新增 `src/i18n.js` 共享运行时及 **1744** 个完整 zh/en 字典键（1740 条源字符串 + 2 条模板 + 2 条手动诊断），覆盖 24 个 src JS 文件的用户可见文案。所有中文/全角标点字面量均由 AST codemod 改为 `tr('kNNNN')` 或带 `{p0}` 参数的 `tr('tNNNN',{...})`；源文件除注释、`src/i18n.js` 字典外无裸中文/CJK 标点。英文值零中文/CJK 全角标点；中文值保留原文。
- **M4 `/language` / DSH locale 同步**：`/language` 与 iCode 设置的界面语言选择统一走 `panel.applyLanguage()`：先 `config/settings` + `config/saveSettings {updates:{'ui.locale':'en'|'zh-Hans'}}` 持久化后端原生设置，再调用官方 `locale.setLocale(id)`；不直接写 DSH 外壳本地化。DSH `zh` 映射后端 `zh-Hans`；`en` 与 ja/es/fr/de/ru/pt/自定义等其它 locale 均传 `en` 并使用英文插件字典，绝不回落中文。`boot.js` 在 `/icode/rpc` 请求、DSH prompt 转发、worker 命令装饰、附件上传等路径携带当前 native locale；`worker.js` 把 locale 同时放入 worker 消息顶层 `locale`，供 t50 的显式/persisted 优先级使用。后端返回的命令/错误/原生数据文本不二次翻译，只按 locale 展示。
- **M5 验证**：`tests/frontend-i18n.test.js` 3/3 覆盖字典完整性、英文零 CJK、src 静态扫描、locale 规范化/回退、官方 `ctx.locale.register/bind` 接线、metadata/detail；真实 DSH Web en/zh、刷新、Host 重启及 ja 等其它 locale 回退探针与真实 Desktop 探针见 §3–§5。

## 2. 官方 Locale 接线与字典设计

DSH `0.4.0-rc.2` `@deepseek-ai/dsh-client-locale` 的已确认公开 API（安装包 `src/client/index.ts`、`README.md` 与 live `cordis_inspect` Client `Service.locale`）：

- `locale.register(ns,{zh,en,...})` 注册命名空间字典；`zh`/`en` 为基线必需；`locale.bind(ns)` 返回稳定的翻译函数，运行期读取 active locale；占位符 `{name}` 由官方实现替换。
- 内置 `LOCALE_IDS=['zh','en']`，应用运行包追加 ja/es/fr/de/ru/pt 八种可选 locale。active locale 的 `fallbackChain` 最终到 en；本插件只注册 `{zh,en}`，所以 en/ja/es/fr/de/ru/pt/自定义 locale 在本插件命名空间均命中 en，zh 命中中文。
- `locale.getSnapshot()` 返回 `{active,locales,revision}`；`locale.subscribe`/`locale/change` 通知切换。`resolveText(LocalizedText)` 用于 package meta title/description 等；本插件 en/zh JSON 的 title/description/detail 由 DSH app-boot/plugin-manager 按 active chain 解析。

实现：

1. `src/index.js` 将 `i18n.js` 放在注入脚本首位，先于 `transport-contract.js`、`boot.js` 与全部 UI IIFE；因此 outer DSH 文档与 iCode iframe 的注入脚本都可同步访问共享运行时。Node ESM 模块（config-schema/files/index/terminal/tools/worker）通过副作用 `import './i18n.js'` 取得同一运行时。
2. `src/client.js::apply(ctx)` 在 DSH Client 中取得必选基线 `locale` 服务：用 `ctx.effect(()=>ctx.locale.register('dsh-icode',{zh:i18n.ZH,en:i18n.EN}))` 注册全部字典，`const officialT=locale.bind('dsh-icode')`，`locale.subscribe` + `locale/change` 同步 `i18n.bindOfficial(officialT,active)`，并把 `tr`/`api.t` 指向官方绑定。没有用私有 locale 猴补或自写 UI 文案替换引擎。若官方 locale 服务意外缺失，记录可读诊断并保留本地 zh/en 回退。
3. `src/i18n.js` 的 `tr` 始终优先委托官方 bound translate（支持 `{p0}` 插值），仅在 Node/单元或官方尚未绑定时按相同字典做等效查表。`normalize` 把 `zh`/`zh-Hans`/`zh-*`→`zh`，其余全部→`en`；`nativeLocale`→`zh-Hans`/`en`。`rendered` 记录当前文档模块常量构建时的 locale，`active` 记录官方当前 locale。
4. 普通 IIFE 的标题/表头/导航等模块级常量在文档加载时由 `tr` 构建。官方 active 与已渲染字典稳定不一致时（如 zh 浏览器读取到 Host persisted en，或 `/language` 切换），iCode iframe 经 1.6 秒去抖后仅重建**自身隔离文档**一次，先写 `dsh-icode:i18n-locale` 会话提示再 reload；新文档以提示起始，若 DSH Host 偏好稍后到达则取消重建，避免 en⇄zh 振荡。outer DSH React 槽使用官方 locale revision 重渲染，不被插件 reload 或改写。
5. `src/panel.js::applyLanguage(id)` 是唯一前端语言写入口；`reports-ui.js /language` 按钮与 `settings-ui.js` 外观语言下拉都调用它。先持久化原生 `ui.locale`，再官方 `setLocale`，因此 `/language` 与 DSH 外壳、插件字典、后端持久偏好保持一致。`ui.locale` 的 `system` 原生态仍由后端按系统解析；当前机 system→zh-Hans。

字典键为稳定 `kNNNN`/`tNNNN`，zh 值即原中文文案、en 值为人工英文。三个模板：`t0001`「请在 DSH 标签使用{p0}…」→“Use the DSH tab for {p0}…”，`t0002` bundled 解包提示。`k0271` 全角 `！` 是 composer 键盘触发判断，不改写为翻译；源码用 `\uFF01` Unicode 转义保持行为且不构成可见中文泄漏。后端正则兼容：editor-keys 用 `/过\u671f|expired/i`；Host gateway 分类同时识别中文/英文 envelope。English 值允许 Unicode 省略号/箭头/间隔点，禁止汉字及 CJK 全角标点。

## 3. 静态/单元测试（Node 24.22.3）

- `node --test --test-reporter=spec tests/frontend-i18n.test.js` → **3/3 pass，exit 0**：1744 zh/en 键完全一致；en 无 CJK 泄漏；`tr` 源码引用全部键存在；src 除注释/字典无裸中文或全角标点；locale 映射/回退/占位符；官方 register/bind/subscribe 接线；en.detail/zh.detail/无 zh-Hans 回退声明；英文详情长度与零中文。
- 更新既有断言：`tests/review-fixes.test.js` 不再 grep 裸中文 UI；验证对应 `tr('k1506')` 等中文/英文渲染；`tests/wave2-dsh.test.js` 元数据测试改为真实英文详情 + package required 列表加入 `src/i18n.js`/`docs/DETAIL.en.md`。VM harness（client/client-guards/evidence/transport-faults）在隔离 VM 中预载真实 `i18n.js` 并注入基线 `locale` 服务 stub（register/bind/getSnapshot/subscribe）；这些 stub 只替代 DSH 宿主对象，不替代插件实现 helper。
- `tests/compat/wave2-final-regression.test.js` 两项独立回归按新合同校准：`FINAL-W2-ThemeLocale` 不再要求旧 `en.meta.fallback=zh-Hans` 或中文详情，改为断言英文资源真实存在、无中文/CJK 标点且 en/zh detail 不同；`FINAL-W2-Backend` 的 0.43手册/第29命令边缘仍断言原生命令本地化非空，并显式要求 `manuals("en")` 返回英文 fallback 正文/描述（不通过放宽断言掩盖）。
- 结果：offline unit/VM 集合 72 tests：tools、client、compat、review-fixes、wave2-dsh、frontend-i18n、wave1-client-guards、wave1-evidence、wave1-transport-faults。最终 clean 结果见完成 payload。
- 后端 t50 的 `tests/i18n.test.js` 属其独立提交/证据，不在本文冒充为本任务结果；集成工作树验证其真实接口。

## 4. 真实 DSH Web en/zh/重启/其它 locale 探针

命令：`node tests/compat/probe-real-i18n.mjs`（Node `v24.22.3`、真实 bundled DSH `0.4.0-rc.2`、真实 iCode `0.43`、真实 Chrome/Playwright）。证据输出于 `.local/t49-i18n-evidence/i18n-report.json` 与截图。环境仅使用 `tests/fixture.js` 临时目录；`fx.env` 已含 fixture 的 APPDATA/HOME/DSH_HOME/CHRYS root，不再后叠真实 `process.env`。

- **真实 en 主页面**：fresh `en-US` Chrome 中 official snapshot `active=en`，列出 8 个可选 locale（zh/en/ja/es/fr/de/ru/pt）；iframe `innerLang=en`、`i18nActive=en`、`rendered=en`、`bound=true`、`native=en`；`t('k0116')="iCode Settings"`；`t('k0082')="The iCode file sandbox is not fully active. See /sandbox."`；outer DSH `lang=en`。初始 inner/outer 全文 CJK token `[]`、无全角标点；`pageErrors=[]`。
- **真实 en 插件命令页面扫描**：在同一真实会话逐一执行 42 个 iCode 插件命令页面（agent/agents/approval/btw/buddy/cd/chdir/config/details/diagnostics/diagram/diff/editor/fold/grants/guide/help/history/hooks/inject/logs/man/mcp/migrate/models/plugins/rename/rsi/runtime/sandbox/sessions/settings/shortcuts/skills/steer/tasks/theme/tools/trajectory/usage/workflow/workspace），每页真实渲染、等待加载、扫描整个 iframe 与 outer 文本；**42 页 CJK 泄漏=0**。原生语言选择器的自描述 `中文` 作为唯一允许的 native label；所有插件按钮、标签、通知、错误、帮助、设置、工具诊断均英文。发现并修复 `/tools` 的 Host 模块加载期 guidance 冻结中文（`AGENTLESS_ASK_GUIDANCE`/`SAFE_MODE_GUIDANCE` 改为按当前请求 locale 动态取值）。
- **真实 `/language` 切中文**：在 en 面板点击真实按钮 `中文`；`applyLanguage` 先保存 `ui.locale` 再 `setLocale('zh')`。实测 official `active=zh`、iframe `lang=zh-CN`、`i18nActive=zh`、`rendered=zh`、`native=zh-Hans`、`t('k0116')="iCode 设置"`、`t('k0082')="iCode 文件沙箱未完全生效。请查看 /sandbox。"`；`backendLocale()` 返回 `uiLocale=zh-Hans, infoLocale=zh-Hans`；外层 DSH `lang=zh-CN` 且 body 为真实中文；iframe 中文标签保留（运行状态/会话面板）。真实 `page.reload` 后仍 `zh`、`rendered=zh`、backend `zh-Hans`。
- **真实 `/language` 切回英文**：点击 `English`；official/iframe `active=en,rendered=en`，outer `lang=en`；backend `uiLocale=en, infoLocale=en`；iframe body 含 `Type a message`/`Runtime status`/`Session history` 等英文标签；全文扫描零中文；真实 reload 仍 en/英语，零泄漏。
- **真实 Host 退出重启 + zh-CN 浏览器**：同一隔离 DSH_HOME/端口停止旧 Node Host（oldPid→newPid），以 `zh-CN` 新 Chrome 打开。官方 active 最终为持久化 `en`（压过 navigator zh），iframe `rendered=en`、inner `lang=en`、outer `lang=en`、`title=iCode Settings`、backend `infoLocale=en`，全文零中文。证明 store preference、重启恢复与去抖重建路径稳定，不循环 reload。
- **其它发行 locale 回退**：选择真实 `ja`（`日本語`）后 official `active=ja`，插件 `i18nActive=en`、`native=en`、`t('k0116')="iCode Settings"`（ASCII 英文），backend `uiLocale=en, infoLocale=en`；打开插件自有 `/tools` 面板，面板文本 CJK 泄漏=0。DSH 外壳按 DSH 自身设置显示日文（`新規セッション`/`新しいセッション`等，属 DSH native，不是插件回退）。测试不将日文外壳当插件中文泄漏；将插件字典回退与 DSH shell locale 明确区分。`fr/de/es/ru/pt` 由相同 `{zh,en}` 字典/官方 fallback chain 与单元测试覆盖。

## 5. 真实 Desktop en/zh/刷新/完全重启

命令：`node tests/compat/probe-real-desktop-i18n.mjs`（Node24.22.3 + 真实 `DeepSeek Harness.exe` Electron/Playwright + 隔离 userData/DSH_HOME/原生 iCode 数据目录；`tests/compat/real-gui-harness.mjs`）。

- 初始真实 Desktop（`--lang=zh-CN`）official `active=zh`、inner `zh-CN`、`native=zh-Hans`、`title=iCode 设置`，中文页面正常；无 pageErrors。
- 在真实 Desktop iframe `/language` 点击 `English`：先持久化 `ui.locale=en` 再官方 `setLocale`；去抖只重建隔离 iframe；实测 `active=en,rendered=en,i18nActive=en,innerLang=en,native=en`，outer Desktop `lang=en`，backend `uiLocale=en,infoLocale=en`；主壳与 10 个关键插件面板（settings/models/tools/workflow/sessions/guide/diagnostics/usage/trajectory/plugins）全文 CJK 泄漏=0。
- 真实 Electron renderer `page.reload` 后仍 `active=en,rendered=en`、backend `uiLocale=en`、扫描零泄漏。
- 完全退出 Electron（oldPid→newPid），同一隔离 userData 重新启动且进程参数仍 `--lang=zh-CN`：官方 active 采用持久化 `en`（压过启动语言），插件 `rendered=en,reloadToken=null`，outer `lang=en`，backend `uiLocale=en`，全文扫描零泄漏。无 pageErrors。
- 边界：Desktop 探针覆盖主壳+10 关键面板；其余 42 页面完整扫描在真实 Web 执行，Desktop 共享同一 src 字典/官方服务。Desktop 的 `/language` 回切 zh 与其它 locale 实跑在 Web 探针；Desktop 初始 zh 与热切 en/刷新/重启已实测。

## 6. 隔离与异常披露

- 所有最终证据探针使用 `tests/fixture.js` 的临时 `DSH_HOME`、APPDATA/HOME、原生 iCode 根，真实 Desktop 还使用临时 Electron `userData`/`LOCALAPPDATA`；未调用用户现有 Desktop/Web 业务数据，未改用户 profile 配置。
- **调试事故（如实披露）**：t49 首版 Web 探针 `env:{...fx.env,...process.env}` 把 ambient `DSH_HOME` 错排到 fixture 之后，导致一次调试启动读取了真实 `%USERPROFILE%\.dsh` 的 workspace/session 元数据，并在真实 DSH 数据中生成一个仅含 `I18N-WARM-EN-49` 的测试会话；因未绑定 fixture 模型，这次消息还触发了真实账号一次模型调用并返回 `402 Insufficient Balance`（未成功产生用量）。发现后立即改为只使用 `fx.env`（不含后叠 `process.env`），所有后续探针全程隔离；已核对该事故生成的独立会话目录 `session-888dfcc1-5fb5-44e0-8ad1-70a667c4ba8c`（392 字节单文件）并仅删除该新建目录，未动其它真实会话/凭据；真实 `.dsh` 运行时文件时间戳可能因该次临时 Host 启动变化，未擅自改写或删除其它真实数据。该事故不用于任何产品证据；建议发布负责人知悉并在后续 QA 复验中保持 `fx.env` 不可后叠 ambient DSH_HOME。

## 7. 残余/边界（交 t43/合同裁决）

1. M3 后端文案/原生 Localizer（命令手册/设置标签/编辑器错误/指南/buddy）由 t50 完成并提交；本报告只证前端将 locale 正确传入并按后端返回展示，不代替 t50 的独立后端证据与最终审查。
2. 英文详情 `docs/DETAIL.en.md` 是完整英文使用指南，但为适配英文重写的浓缩版，不逐句镜像 23KB 中文 `DETAIL.md`；若合同要求逐段镜像需后续补充。
3. `/language` 切换时，为避免模块级常量冻结旧语言，会重建隔离 iCode iframe 自身一次（约1.6s去抖），outer DSH 外壳由官方 locale 即时重渲染不重载。这是官方字典 + 文档级重建组合，而非给每条普通 DOM 建 React 订阅；行为已真实验证 English/Chinese live switch、refresh、restart。若要求零可见重载可继续把模块常量改 getter/订阅式刷新。
4. DSH 其它 locale 的 DSH 外壳自身按 DSH 官方语言显示（如 ja 日文）；插件自有字典回退 en 已实测。中文自描述标签 `中文`/`日本語` 等为 DSH native 语言名称，不是插件泄漏。
5. Config Schemastery descriptions 用动态 getter 跟随 Host 当前 i18n active；Host 请求 locale 由每个 worker 调用/stream 的显式 locale 驱动。若 Host 在尚无任何浏览器请求前由 DSH native inspect 直接投影 Config，默认 Node 中文基线可能先于首个请求；真实英文配置页由前端自有 `ToolsConfigPage` 官方 tr 与浏览请求驱动，后续 QA 可在 en 交互后检查 `cordis_inspect Config.listConfigs` 英文 descriptions。
6. 原始错误堆栈、模型输出、工具原始结果、用户文件/会话数据、第三方工具名不翻译；iCode 原生 TUI 主题/终端语言仍独立由原生管理。未改合同/矩阵/路线/README/其它 owner 报告。

## 8. t54 修复：official locale 权威优先与首屏/切换竞态（2027-01-01）

### 8.1 根因与产品修复

- t49 的 `src/i18n.js::t()` 在已绑定 official 时，对 iCode iframe 仍以 `active!==rendered` 返回 provisional `translate(rendered,…)`，把浏览器早期猜测/旧文档字典置于官方翻译之上。真实 hosted 与本地结果：official `active=zh,bound=true`、iframe `rendered=en`，`.di-more-list` 却渲染英文 `iCode Settings / DSH tools / Hook records / …`；`modelOptions` 取 rendered=en 的 ASCII 括号而期望官方 zh 的全角括号。**修复**：`t()` 一旦 `bound` 只调用官方 `bound(key,params)`（异常时 `translate(active,…)` 回退）；`rendered` 仅记录文档模块常量构建时字典并决定是否需要重建，绝不覆盖 official；保留 t52 Node 默认 zh、storage hints、normalize ja→en、setActive/bindOfficial 语义。未新增/修改 boot、support、后端或 DSH 外壳。
- `src/client.js` 初绑与显式切换分层：iCode iframe 尚未 bound 时，每次官方 snapshot 都重置 300ms 稳定窗口，期间 `tr` 使用 provisional rendered，避免把启动瞬时 official 冻结为诊断/文案；300ms 后以最新 snapshot 首次 `bindOfficial`。首次 bind 若 official 与 rendered 不同，经 150ms 记住 converged official 并重建隔离 iframe；已 bound 后同步立即 `bindOfficial`，若持续 mismatch 保留 1600ms 去抖重建，吸收 DSH 官方 locale 更新的 en→zh→en 过渡而不振荡。重建回调与 `panel.applyLanguage` 在用户显式选择前继续写 `dsh-icode:i18n-locale` hint。
- Web 与 Desktop 的初绑差异：真实 Trace 证明 Desktop outer 启动 official 曾为 en，而 iframe inner 最终 official 为 zh；因此 Desktop 自动同步**不预写 hint**，避免把 outer 瞬时 en 固化到 inner；Web 非 Desktop 在 official 绑定后写插件自身 hint，使新建 iframe 从官方中/英开始，不再以 HTML 早期 en 猜测渲染。两者均不改写 DSH locale 服务/外壳。旧 iframe 在显式切换后仍会重建一次自身以刷新模块常量；动态 `tr` 自 official 生效即正确，初绑快速重建 150ms、显式切换为 1600ms 去抖，重建后不再循环。
- `tests/frontend-i18n.test.js` 新增 t54 VM 回归：`frameElement.id=dsh-icode-view`、document/navigator 给出 provisional en 时绑定 official zh（含 zh/en 均返回官方中文、中文全角括号 `k0089/k0283`、k1279），绑定 official en 的中/其他回退以及官方 translator 抛错回退 active 均覆盖；旧 rendered 优先分支会直接失败。原 t49/t52 测试保留。
- `tests/web-layout.js` 语言切换不接受 `selectOption` 的瞬时状态：等待 official `active` 与 iframe `rendered` 均达到目标、bound 且 composer 就绪，重建后重新打开设置并按重建后的真实中/英标签查找控件（tab 用稳定的 `data-tab`），原有值/外观/字号/语言断言全部保留不放宽。`tests/web-surfaces.js` 同样等待 en 重建、重开 `/language` 点中文并等待 zh 稳定重建后断言 official zh；主题偏好用 until 取得真实值；重建后等待 composer 真正可编辑再提交，不降低任何后续文本/交互断言。`probe-real-desktop-i18n.mjs` 按切换前 `before.rendered` 判断本次是否需要等重建 token；若无需重建则等待 official active=en、rendered=en、bound 与 composer 可见，不假定必 reload。

### 8.2 真机验证（受支持 Node 24.22.3，外部 `C:/Users/Shawn/.dsh/profiles/desktop/node_modules/playwright-core` + `C:/Program Files/Google/Chrome/Application/chrome.exe` + 真 DSH 0.4.0-rc.2 / iCode 0.43，隔离 fixture/临时 evidence）

- **真实 Web tests/desktop**：最终代码完整串行 `node tests/run-web.js` **exit0，Browser suites passed 23/23，697.5s**：standard/installed/missing-icode/extended/admin/blank/media/activity/surfaces/navigation/reports/tools/support/editor/review/queue/commands/handoff/layout/entries/side/icons/tabs 全部 PASS；其中定向 standard/blank/layout/surfaces 4/4 exit0（120.5s）。`tests/web.js --extended --surfaces` 重建等待后单测 exit0（32.3s，含 theme/language/sidebar/files/feedback/PTY/trace/vision/Markdown/ZIP）。前一轮 22/23 唯一 surfaces 失败为首绑快速重建后 workspace 重新绑定瞬间 composer 仍 inert；测试仅加等待 `input` 真正 `contenteditable` 且非 inert（不降断言），最终全量 surfaces PASS 32s。`tests/web-layout.js` 重开设置后的英文/中文标签与回切后 UI 真实检查均通过；实际 `/language` official 过渡已由等待 en/zh rendered 稳定吸收。
- **真实 Desktop**：`node tests/desktop.js` 完整真实 Windows Desktop exit0（79.2s）；输出包含 first-run/repeat install、buddy animation/XP/response/fixed composer、fullscreen/Ctrl+O、独立模型/工具/stream/workspace、caption/并发聊天/审批插件工具、reload pending/拒绝/继续、side tabs/drafts、文件预览、browser、bundled PTY、文件选择+ZIP、restart/history/Ctrl+N/picker、Python 缺失降级/移除/恢复。buddy 早先超时确由初绑后 1.6s 期间整帧 reload 关闭弹窗，非 backend/pet_reply 缺失；改为首次 mismatch 150ms 重建后通过，未改 desktop.js/backend。
- **真实 Web i18n probe**：`node tests/compat/probe-real-i18n.mjs` exit0（55.5s），report `REAL_GUI_I18N_OK`、phases launch/initialEn/commandPanels/switchZh/refreshZh/switchEn/refreshEn/restartEn/otherLocaleFallback、scans=55、leaks=0、pageErrors=0、consoleErrors=0；en 42 命令页面零中文泄漏、en↔zh 切换重建、refresh、Host 重启持久 en 压过 zh 浏览器、ja 插件回退 en 全部保持。
- **真实 Desktop i18n probe**：`node tests/compat/probe-real-desktop-i18n.mjs` exit0。最终修复去掉自动瞬时 hint、初绑等 official 稳定后：初始 state `active=zh,rendered=zh,bound=true,title=iCode 设置`；en 重建后 10 面板（含 `/diagnostics`）CJK 泄漏 0，client.* 启动 warnings 也在新 en 文档为英文；Electron refresh 与完全退出重启 en 持久、backend `uiLocale=en/infoLocale=en`、outerLang=en、pageErrors=0。旧 zh→en 未重建前历史诊断不再泄漏到 en 重建文档。
- **静态/回归**：Node24.22.3 `tests/frontend-i18n.test.js` 6/6（t49 3 + t52 2 + t54 1）；client/client-guards/evidence/tools/compat/review-fixes 等 VM/单元通过；最终 `node scripts/ci/verify.mjs --suite offline --require-supported-node` **exit0**，Node v24.22.3，passed 9/failed 0/warnings 0/skipped 0（static-js 116、static-python 42、339 ZIP/338 tgz reproducible、tests-core 17含 forced en、tests-ci 9）；完整 `npm test` **exit0，tests 114 / pass 114 / fail 0 / skipped 0，339.4s**（较 t52 的113新增 t54 VM 一项）；forced en Node tests-core 仍 **17/17** exit0。

### 8.3 保留边界

1. 语言热切换仍只重建隔离 iCode iframe 自身一次（动态文案即时官方；模块级普通 DOM 常量需重建刷新），outer DSH React 由官方 locale 重渲染且插件不重包/猴补；初次错语言文档在 150ms 内快速重建，显式切换 1600ms 去抖用于等 official 收敛，期间不会用 rendered 覆盖 official。
2. Desktop outer 与 inner 启动阶段可短暂持不同 official snapshot；Desktop 不自动预写 hint，Web 才自动写；新 iframe 在 official 未稳定前使用 provisional/hint 字典，稳定后以 official 为唯一翻译源。这是有界启动协调，不更改 DSH 服务。
3. 热切换前旧文档已经存在的历史诊断/警告字符串不会原地重写；新文档按收敛语言重新生成。报告不以“删除/放宽诊断”方式通过，实际 `/diagnostics` 在 en 重建后已无中文。
4. 其余 M1–M5 边界与 §7 相同（英文 DETAIL 浓缩版、Config native inspect 首次请求默认、后端 M3 属 t50）；未改合同/矩阵/路线/README/CI/其它 owner 报告/后端。t43/t14 独立复核前不自行把矩阵改为 verified。

## 9. t61 更新（2027-01-01）：hosted 慢载下两项 Browser 等待显式预算

- **t59 证据（run `53088447404`, head `9c2d211`）**：entry-browser **21/23**，失败仅 `missing-icode`（33s）与 `extended`（53s）；standard/blank/layout/surfaces 等其余均 PASS，t55 同两项曾 PASS，t58/t61 未改 `src/` 产品代码。两失败均为测试等待假设，不是英文前端字典/产品逻辑回归：
  1. `missing-icode`：页面停在 harness “HARNESS / Loading plugins…”；`tests/web.js` 的 `page.setDefaultTimeout(18000)` 也作用于 `page.goto(url,{waitUntil:'domcontentloaded'})`，hosted 冷载插件超过 18s 导致导航超时。t55 同场景 12s 通过，非缺件证据（缺件分支仍照旧断言错误/DSH 可用）。
  2. `extended`：`tests/web-extended.js` `/fork` 后等待 `ic.getByText('已创建 iCode 分支',{exact:true}).first().waitFor()` 触发默认 18s；前序 `/rollback`、remember-me/RECALLED-917、真实中文 UI 等均通过，t55 extended PASS；仅 fork 响应在 hosted 慢载下晚于 18s。本地不能复现永久挂起，无产品根因证据；不放宽到“任意分支成功/英文文案”。
- **t61 修复（仅 tests，不改 src/backend/scripts/默认全局 timeout）**：
  - `tests/web.js`：`page.goto(url,{waitUntil:'domcontentloaded',timeout:60000})`，**只给导航显式 60s 冷载预算**；`page.setDefaultTimeout(18000)` 原样保留，后续 `visible(page,'DSH test')`、默认 tab aria、DSH-side submit、`DSH OK`、错误断言等全部原样；超时仍抛异常，不吞错、不改可见语义。
  - `tests/web-extended.js`：fork 后改为 `await ic.getByText('已创建 iCode 分支',{exact:true}).first().waitFor({state:'visible',timeout:60000})`，**仍要求同一精确中文创建消息**，不删断言、不切语言、不放宽 expected、不改其它默认 timeout；若 60s 内仍未出现仍抛 TimeoutError。
- **本地真机验证（受支持 Node v24.22.3 + 真实 bundled DSH Web 0.4.0-rc.2 + 外部 Playwright-core/真实 Chrome + 干净 iCode 0.43，隔离 fixture）**：
  - `node tests/run-web.js missing-icode extended` → **exit 0，Browser suites passed 2/2**；`missing-icode PASS 9s`（DSH test 可见/原缺失 iCode 诊断/DSH 可继续等原断言过）；`extended PASS 32s`（含 `/fork` 精确中文消息及后续 branch/workflow/model/agent/MCP/hooks 等原断言，日志 `Browser: iCode commands, side question, rollback, continued chat, fork` 等）。
  - 相关 `node --test tests/i18n.test.js tests/refinements.test.js` 16/16 pass exit0；`verify --suite offline --require-supported-node` exit0 passed9/failed0/warnings0（当前工作树另含 release-ops t59 文档，未纳入 t61 commit）。
- **残余/边界**：本地两项分别 9s/32s，均在旧 18s 等待内或仅 fork 前序总时长较长，故本地全绿不能直接证明 hosted >18s 场景；显式 60s 只作用于该次导航与该次 fork 精确消息等待，不改变其它断言或默认 18s，仍是失败即报错。若 t62 hosted 在 60s 后仍超时，需按真实日志进一步查 DSH 插件冷载/fork 响应产品根因，不能继续盲目加时。未改 src/任何前端产品、未改静态字典、未新增依赖、不 push；hosted 最终结果由 t62 独立确认。
