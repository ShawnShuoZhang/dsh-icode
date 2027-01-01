# Wave 2 后端 iCode 原语本地化（t50 / RM-F04-I18N-01 M3/M4/M5 后端部分）

日期：2027-01-01（Asia/Shanghai）。基线：`eb2ae794153cdd35d89c67b37d1ab5de28e2907f`（t48 完成后）。本轮仅修改/新增 `backend/`、`tests/i18n.test.js`、`tests/fixtures/compat.py` 与本报告；未改 `src/`、`locale/`、合同/矩阵/路线、README/CHANGELOG、其他 owner 报告、`.github` 或 scripts/ci。工作区同时存在 t49（dsh-specialist）未提交的前端/测试改动；t50 的本地提交只暂存上述 in-scope 路径，不混入 t49 字节，不推送。真实探针使用受支持 **Node 24.22.3**、干净 iCode **0.43.0** venv、受控 fixture（`%TEMP%/dsh-icode-test-*`）和真实 Chrome；未写用户真实配置/会话。

## 0. 结论与边界

- **M3（后端/原生资源本地化）**：t50 后端实现完成，**后端口径 pass 候选**。所有硬编码 `Localizer("zh-Hans")` 与绕过 locale 的 `format_message` 用户可见路径已消除；按当前请求 locale 使用真实 `Localizer("en")`/`Localizer("zh-Hans")` 渲染设置标签、草稿键位标签、原生手册、指南、伙伴用户可见回复。插件自有后端用户可见文案由 413 条精确中→英表 + 31 条动态模板覆盖；英文下已测命令/错误/man/guide/settings/draft/approval/export 无中文泄漏（原生指南专有别名例外见 §5）。中文路径保持原措辞。
- **M4（语言选择/同步，后端侧）**：`backend/info` 起每个 worker 请求按「显式请求 locale > 已持久化 `ui.locale` > 安全默认」选择；`/language` 所持久化的 `ui.locale='en'|'zh-Hans'` 下一次请求即驱动后端，无需重启。请求 locale 只影响本请求，不写配置、不改写 DSH 外壳。其它 DSH 发行 locale（ja/es/fr/de/ru/pt/未知）后端回落 **en**，不回落中文。真实前端 t49 已在 `src/worker.js`/`src/boot.js` 传输 locale；其实现与后端接口兼容（见 §3）。**完整 `/language` 面板/DSH Locale 同步与所有 M1/M2 UI 字典属 t49，不由本报告宣称完成。**
- **M5（验证与证据，后端部分）**：新增真实 `tests/i18n.test.js`（2 项，真实 worker/iCode，en/zh/不支持 locale/持久化/刷新重载/手册/指南/审批/问答/导出/伙伴）通过；相关既有真实回归 31/31、refinements 14/14 通过，真实 DSH Web 默认 zh `tests/web.js` exit 0。**未在 t49 仍改动的当前共享工作树上重跑真实 Web/Desktop 全量 en/zh 逐页 E2E、未跑 Node26/托管 CI/Release**；`DSH-OPS-11`、`IC-CMD-10` 及其他 matrix 状态不变，不宣称英文全 UI 已完成/已验收/可发布。

## 1. 真实 iCode 0.43 i18n 事实复核（只读 `python -B`）

- `SUPPORTED_LOCALES == ('en','zh-Hans')`；`Settings().locale == 'system'`；`normalize_locale('system')` 在本机干净 venv 为 `zh-Hans`；`en→en`、`zh-Hans→zh-Hans`、`ja→en`；原生指南索引 `locales == ('zh-Hans','en')`、**39 个叶子主题**，39 个英文正文全部可读；原生 `Localizer('en').render(MessageRef)` 输出英语源 fallback，`Localizer('zh-Hans')` 输出 MO 中文。
- 实测真实后端结果：默认本机 `backend/info.locale='zh-Hans'`、兼容消息中文；显式 `locale='en'` 得 `'en'`、`iCode 0.43.0 compatibility checks passed (304 checks)`；显式 ja/es/fr/de/ru/pt/未知均得 `'en'` 且英文消息。设置 `notifications.enabled` 标签 en=`Enable notifications`、zh=`启用通知`；原生 vim 键位标签 en=`Normal`、zh=`普通`；原生伙伴用户可见 persona/reply 随 Localizer en/zh；指南 en 39 条 locale en、zh-Hans 中文标题正文、ja→en。
- 真实 `/man`：28 条原生命令的 `MessageRef` 由当前 Localizer 渲染；en 28 条说明/正文均无中文，`workflow/help` 回退为 `Usage: /...` + `native command metadata`；zh-Hans 原生命令中文正文保留（如 `/new` 中文说明、`/workflow` 中文回退）。

## 2. 实现

### 2.1 新增 `backend/i18n.py`（169 行）与 `backend/i18n_catalog.py`（475 行）

- `normalize_locale`：en/en-*→en；zh/zh-Hans/zh-CN→zh-Hans；`system` 调真实 native `normalize_locale('system')`；其余非空→**en**；空/非字符串无显式 locale。
- `explicit_locale` / `resolve_locale`：显式来源依次为 worker 消息顶层 `msg.locale`、`request.locale`、`args.locale`、`args.request.locale`、`args.payload.locale`；只有非空字符串生效。无显式时读取传入的 `persisted`（Backend 的 `self.settings.locale`）：`en/zh/zh-Hans/zh-CN` 按 native 规范化，`system` 走 native 系统解析，其它→en。无显式且无 persisted 时安全默认 `zh-Hans`（保留旧行为）。
- `set_dispatch_locale` 用 `ContextVar` 为每个 worker dispatch 定格 locale（并发/`to_thread` 继承）；`ensure_locale` 仅供 dispatch 之外直接 `Backend.command`；嵌套 `app.command`（如 `/reload`）保留当前 dispatch locale，不被 persisted 覆盖。修复了初版在 `reload_catalogs` 内重置 context 导致 en `/reload` 通知回中文的问题；重载设置后下一次 dispatch 仍读取最新 `self.settings.locale`。
- `localizer(locale)`：真实 `chrys.foundation.i18n.Localizer(locale)` 缓存（en/zh-Hans）；`native_render(locale, MessageRef)` 调 `Localizer.render`；`render` 保留兼容入口但动态按当前 locale，不再固定 zh-Hans。
- `translate(text, locale)`：仅翻译插件自有后端文案；en 先精确表再最长优先动态模板，zh-Hans 原样返回。**不递归翻译数据结构、用户会话标题/消息、模型输出、工具原始结果、外部插件数据或原生已本地化文本**。错误边界仅在异常消息命中我方文案/模板时翻译，保留动态 code/ID/原因（如 `iCode rejected this settings change · notifications.enabled (EXPECTED_BOOL)` 不吞诊断）。
- 目录：413 条 exact（命令 28 主/别名/扩展描述与 hint、操作通知与错误、配置/校验/流程/资源/会话/报告/附件/工作区/迁移/主题/指南边界错误、报告角色等）+31 条动态模板（兼容报告、配置拒绝前缀、发现模型/管理超时、DSH-only 提示、兼容 helper 动态错误等）。审计 backend 非 docstring 中文字面量：仅剩 compat 的 zh 分支源串（en 路径走独立英文构造器，见下）、compat 纯中文报告分支、`draft_keys.py` 引用标记正则 `〔引用 \d+〕`（内部语法常量，不作 UI 文案输出）；所有实际面向用户的插件自有文案均可英文化。

### 2.2 接入点

| 文件 | 修改 |
| --- | --- |
| `backend/main.py` | 顶部导入 i18n；预检失败早路径按传入消息 locale 显式重算 `compatibility.message`/错误（不导入 native）；dispatch 每次按 `msg.locale`/args/persisted 设 context，异常 end/reply 错误翻译；`Backend.command` ensure locale；嵌套 reload 保留 context；`backend/info` 返回 `locale`、按当前 locale 重算 compat message、翻译 view 恢复 warning；`permissionPresets/catalog` 名称/说明、DSH-only 拒绝文案本地化。 |
| `backend/compat.py` | `report_for(version,checks,locale=None)` 显式 en/zh 消息构造器（en 与 zh 分支自然句式，诊断检查名/数量/code 保留）；报告带 `messageLocale`；`localized_report(report,locale)` 仅按请求 locale 重算展示消息（早预检报告也可服务 en 请求，无状态写入）。`require` 仍 fail-closed；en/zh 均保留原始版本/失败检查。 |
| `backend/commands.py` | `catalog` 主命令、别名 `quit/cd/config/agent/details` 的描述/hint 与用户快捷提示 fallback 翻译（用户自定义 description 原样）；`manuals(locale)` 缓存按 locale 显式键，`MessageRef` 经 `i18n.native_render(ref,lang)`（不再 `format_message` 绕过 locale），`block.text`/options 本地化；`manuals` RPC 显式传当前 locale（修复首次调用后 cache 键为 None 导致 en/zh 串用）；`extra` 元数据随 locale；`/rename` `/permission` `/reload` `/retry` `/inject` `/steer` `/models` 通知随 locale；`commands/execute` 内部捕获的 `kind:error text` 翻译（原仅 boundary 不够）。 |
| `backend/configuration.py` | 删除顶部 `Localizer` 导入；`settings_info` 用 `i18n.localizer()` 渲染字段 label（`searchLabel` 仍 native 英文 fallback），设置保存/刷新/拒绝错误经 boundary。 |
| `backend/draft_keys.py` | 删除固定 `Localizer("zh-Hans")`；`DraftEditors.render = lambda status: i18n.native_render(status)` 每次按当前 locale 渲染键位 status 的 MessageRef。过期/按键错误经 boundary。 |
| `backend/support.py` | 指南 locale：显式 `req.locale` 先 normalize（不支持→en），否则当前后端 locale；`guide_library(locale)` 目标语言 `lang = locale if in index.locales else en(优先) else index.locales[0]`（不再不支持回中文）；任务文本/指南/Mermaid 边界错误用 `translate`。 |
| `backend/reports.py` | 模块顶部导入 i18n；`buddy()`/`interact_buddy()` 删除固定 `Localizer("zh-Hans")`，用动态 `i18n.render`（用户可见伙伴命令/card/persona/模型回答）；静音抚摸文案翻译；导出角色 `用户/助手/工具` 按 locale。**模型内部 `replies._PROMPT` persona 与 native Warning 仍保持标准 `format_message` 英语源**：它们是原生 buddy prompt 兼容基线（`tests/refinements.test.js` 28 species 对 native 逐字比较），不是用户可见 UI；用户可见的 `result.persona/replyUi/card/message` 已动态 localize。原生 prompt 保持字节一致、未改模型行为。 |
| `backend/engine.py` | 导入 i18n；approval frame 的插件自有前缀 `自动审核需要确认 · `、`iCode 自动审核中` 按当前 locale；后台 warning log 翻译；其它抛错经 boundary。审批语义（approve/超时/范围/remember）未变。 |
| `backend/journal.py` | 导入 i18n；中断工具结果消息 `iCode 已停止此工具调用` 按 locale（工具结果语义/停止行为未变）。 |
| `backend/management.py` | 导入 i18n；`error_text` KEEP 拒绝文案翻译，原始子进程错误/诊断保留；其它错误经 boundary。 |
| `backend/i18n.py`/`i18n_catalog.py` | 新增见 §2.1。 |

安全/审批/工具/数据语义未改：仅展示文案选择；英文错误仍可见并保留原始 code/ID；无自动审批、无放宽工具或尝试绕过诊断；请求 locale 不写设置/文件；持久化仍只由既有 `config/saveSettings` 完成。

## 3. 前后端 wire 接口（已通过消息告知 t49；其当前实现已对接）

1. **worker `call`/`open` 消息顶层可选 `locale`**：例如 `{kind:"call",method,args,id,locale:"en"}`。`Backend.dispatch` 读取 `msg.locale` 并设置本次请求上下文；`open` 同。
2. **请求负载内可选 `locale`**：`args.locale`、`args.request.locale` 或 `args.payload.locale`（`request` 解包后兼容旧形状）。`request.locale` 可显式覆盖顶层；不传则顶层生效。
3. **无显式时回退 persisted `ui.locale`**：Backend `self.settings.locale` 每次 dispatch 读取。真实测试用 `config/saveSettings` 写 `ui.locale='en'` 后无显式请求 `backend/info` 得 `en`、设置标签英文；写回 `zh-Hans` 后恢复中文。请求显式 `zh-Hans` 而 persisted en 时本次中文、下次仍 en（请求不持久化）。`/reload` 后仍保留当前 dispatch locale。
4. **响应信息**：`backend/info` 新增 `locale`（实际生效 `"en"`/`"zh-Hans"`）；`compatibility.message`、`warnings` 按该 locale。`backend/info` 的 preflight 失败早路径也接受顶层/args locale 并返回本地化 `compatibility.message`/错误，不导入 native、不写数据。
5. **映射与外壳**：DSH `en`→后端 en；DSH `zh`/`zh-Hans`/`zh-CN`→zh-Hans；ja/es/fr/de/ru/pt/插件追加未知→en（可解释为后端仅有 en/zh-Hans 两 catalog，不支持语言按 native/D1 回退英语，绝不回中文）；后端**不调用 DSH Locale API、不改 DSH 外壳语言**。`/language` 选择由 t49 前端持久化 `ui.locale` 并同步 DSH；默认 persisted `system` 用真实 native 系统解析（本机 zh-Hans），保留旧中文基线。
6. t49 当前并发实现：`src/worker.js` `call/open` 给每个 worker 消息附顶层 `locale`（`requestedLocale || i18n.native`）；`src/boot.js` `localeArgs`/`localeInit` 也给请求 `args` 附 `locale`；`src/index.js` 镜像 payload args locale。与后端上述优先级/载荷兼容。真实 `tests/i18n.test.js` 使用原始 worker 协议隔离前端 active 状态，分别验证顶层、args、persisted；默认 zh 真实 Web 也通过。

## 4. 验证证据

环境：PATH 前置 `%LOCALAPPDATA%/Temp/t4/node2422/node-v24.22.3-win-x64`（`node --version v24.22.3`）；`DSH_ICODE_PYTHON=<clean t26 venv>/Scripts/python.exe`；`PLAYWRIGHT_MODULE=<desktop profile>/node_modules/playwright-core`、`CHROME_PATH=C:/Program Files/Google/Chrome/Application/chrome.exe`；清 `backend/__pycache__`、`tests/**/__pycache__`。

| 命令/探针 | 结果 | 覆盖 |
| --- | --- | --- |
| `node --test --test-reporter=spec tests/i18n.test.js` | **2/2 pass, exit 0** | 真实 worker/iCode 0.43；en/zh/7 个不支持 locale/default；settings label；持久化 en→zh（含 transient override）；guides en39/zh/ja→en，英文 39 正文 CJK 扫描仅原生专有别名；manual 28 条+extra en 无 CJK、zh 中文；commands/list+别名 en/zh；execute notices 与 `/copy bogus`、未知快捷提示错误 en/zh；vim label Normal/普通；config 拒绝 code en/zh、未知键 invalid/duplicate、guide id、task text empty/over-MiB、usage date 错误 en/zh；真实 write_file approval frame/respond/stale error、ask_user invalid answers en/zh 且合法回答完成、export roles、buddy hatch/pet quiet/native persona en/zh。 |
| `node --test --test-reporter=spec tests/i18n.test.js tests/configuration.test.js tests/activity.test.js tests/support.test.js tests/backend.test.js tests/wave2-icode.test.js` | **31/31 pass, exit 0** | 新 i18n 2 + 既有配置 45 字段/原生 Agent/MCP/manual/审批/原生问答/真实 iCode 等；默认中文断言（如 `/会话已重命名` 通知、`/查看命令手册`、`启用通知`、`回答不合法`、`审批已结束` 路径）不回归。 |
| `node --test --test-reporter=spec tests/refinements.test.js` | **14/14 pass, exit 0** | 真实 editor/管理/compat 探测/28 species native buddy prompt 逐字比较；更新 `tests/fixtures/compat.py` literal import 计数 264→261（移除 configuration/draft/reports 硬编码 Localizer 4 处 + commands `format_message` 1 处，新增 i18n adapter 两处真实 native imports `Localizer`/`normalize_locale`；净 −3；186 statements/268 names/4 helpers 基线未变）。 |
| `timeout 300 node tests/web.js` | **exit 0、Browser OK**（t50 后端完成节点与含 t49 并发前端改动的当前共享工作树各重跑一次均通过） | 真实 bundled DSH Web + Chrome + clean iCode：tabs、DSH+iCode chat、工具审批/拒绝、reload、原生 CLI import/continuation、workspace file tree/preview。默认 zh 真实链路未被后端改动破坏；两次 run 只验证默认 zh 与前后端默认集成，不声称验证 t49 最终英文 UI。 |
| `node scripts/ci/verify.mjs --suite offline --require-supported-node` | **exit 0，passed 8/failed 0/warnings 0**（共享工作树含 t49 并发文件时；静态 JS 115、Python 42，打包时 336 ZIP/335 tgz 两次摘要一致；17 tests-core、9 tests-ci） | 受支持 Node 24.22.3 下静态语法/打包可重现/既有 core+CI 自测；与真实 i18n 测试同环境。 |
| 静态/编译 | `node --check tests/i18n.test.js`；backend 改动文件 `ast.parse` 全通过；新增标准库+既有 native 依赖无新 npm 包 | 语法。 |

报告事实：运行期间 t49 开始在共享工作区修改 `src/`/`tests/`；首次 `tests/i18n.test.js` 通过后，t49 `src/worker.js` 新逻辑将测试直接显式 `{locale:'en'}` 视为前端活动语言并给后续调用自动附顶层 locale，导致默认回退断言实际收到顶层 locale；t50 将后端回归改为原始 worker 协议（`worker.pending`/`worker.write`）分别验证顶层 `.locale`、`args.locale` 与无显式 persisted 回退，不依赖/不修改 t49 前端状态，最终 2/2 通过。`tests/refinements.test.js` 初跑发现 buddy 内部 prompt persona 改 native_render 与原 native `/buddy` 比较不符，已回退为原生 `format_message` 基线并重跑 14/14。

## 5. M3/M4/M5 追溯与残余（如实）

- **M3 pass 候选（后端）**：§2.2 逐文件+§4 真实 en/zh 输出证据；固定 Localizer/format_message 用户可见路径已消除；zh-Hans 实际中文手册/设置/键位/指南标题与既有中文测试保持。M3 中 `/language` 面板与原生 TUI 交接不属后端本报告。
- **M4 pass 候选（后端协议/持久化）**：§3 接口+真实 settings 持久化/transient/unsupported fallback；真实前端 t49 已传 locale 并与后端兼容。完整 M4 验收（Web/Desktop 切 en/zh 后 UI 与后端同步、刷新/重启保持、DSH 外壳不被改写、`/language` 可操作）依赖 t49 前端完成及 t43/t45 独立复验；本报告不代替。
- **M5 后端部分证据齐**：自动化真实 `tests/i18n.test.js` + 相关既有回归；非完整 M5：未执行 t49 最终字节的真实 Web/Desktop en/zh 逐页 E2E/截图、M1/M2 字典静态覆盖、Node26、完整 `verify full`/23 浏览器组/托管 CI/Release。本报告不关闭 F-04、不把 DSH-OPS-11/IC-CMD-10 改 pass/verified。
- **原生英文指南例外**：`agent_profile_reference` 的英文正文有一句 “Aliases such as `docs-v2`, `code.review` and `代码检查` are valid.”——`代码检查` 是上游英文指南列出的示例别名标识符（proper alias token），不是插件漏译或界面中文；其余 38 篇英文正文 CJK 扫描 0，中文指南标题/正文为真实中文资源。t50 不改上游指南文本；若严格零汉字门禁需 t43/t46 将该专有别名白名单化或记录上游边界。
- **原生 zh-Hans 指南/手册混排**：iCode 上游部分中文资源本身为英文/中文混排（如指南 zh 标题中文、个别技术词英文；原生 man 正文多数中文、代码/参数名英文），这是原生目录内容，插件不改写；en 指南/手册整体可读完整英文。
- **动态原生错误/原始诊断**：只翻译插件自有错误与模板；iCode 原生抛出的未知动态诊断、原始子进程/后端错误堆栈、第三方插件/工具描述、模型输出、用户文件/会话内容按合同边界不翻译（例如 fixture model 伙伴回答仍是中文测试数据，`hasCJK` 不应用于模型输出）；若真实 en 页面出现某条上游 dynamic validation 文本中文，需按具体 RPC/原文补映射，不能以 boundary 吞掉它。
- **兼容报告 zh 源串**：compat zh 分支保留中文源用于 zh-Hans 和既有 compat 测试；en 请求由显式英文 `_report_message` 重算（报告带 `messageLocale`，无状态写），不是把中文片段简单替换；`get_helper` 等动态兼容错误已有英语模板。内部引用标记正则不作 UI 文案，未入 catalog。
- **t49 并发改动**：报告/提交只含 t50 in-scope 路径；测试期间 t49 的 `src/`/`locale/`/`tests/` 改动未暂存。真实 Web 默认 zh 场景与后端真实 runtime 回归来自 t50 完成节点；t49 最终前端整合的 en/zh Web/Desktop 证据由 t49/t43 负责，二者不互相冒充。

## 6. 提交范围

新增：`backend/i18n.py`、`backend/i18n_catalog.py`、`tests/i18n.test.js`、`docs/compat/WAVE2-I18N-BACKEND.md`。
修改：`backend/commands.py`、`backend/compat.py`、`backend/configuration.py`、`backend/draft_keys.py`、`backend/engine.py`、`backend/journal.py`、`backend/main.py`、`backend/management.py`、`backend/reports.py`、`backend/support.py`、`tests/fixtures/compat.py`。
基线父提交 `eb2ae794153cdd35d89c67b37d1ab5de28e2907f`；t50 本地提交（不推送）SHA 与任务回执见 captain 汇报/task output（提交后产生，无法在提交内自引用其哈希）。未改 t49 文件；未推送远端。

## 7. t58 更新：hosted 英文系统默认 locale 测试假设修复

日期：2027-01-01；t55 hosted run `53084461492`（代码 `c2da919`）npm 112/114 的唯一 i18n 失败为 `tests/i18n.test.js:53`：`defaultInfo.locale` 实际 `'en'`，旧断言硬期待 `'zh-Hans'`。产品行为正确：`backend/i18n.py::normalize_locale('system')` 调真实 native `normalize_locale('system')`；Windows 用 `GetUserDefaultLocaleName`，本地中文系统为 `zh-Hans`，GitHub hosted 英文 runner 为 `en`。**未改产品默认/降级**，只修测试并加双环境可验证探针：

- 新增 `tests/fixtures/i18n_defaults.py`（仅测试探针，无产品后门）：
  - `actual` 用真实 native `normalize_locale('system')` 输出本机实际解析（t58 本地实测 `zh-Hans`）；
  - `simulate` 在干净 Python 进程临时替换 native `_system_locale_name` 为 `en-US`/`zh-CN`/不可用，逐一断言 `backend.i18n.set_dispatch_locale(persisted='system')` 得 `en`/`zh-Hans`/`en`（source `ui.locale:system`）、`current_locale` 一致、`compat.report_for` `messageLocale` 与消息对应（en 为 `compatibility checks passed` 且无 CJK，zh 为 `兼容探测通过`）、显式 persisted en/zh-Hans/ja 仍为 en/zh-Hans/en；不改设置/文件。t58 本地实测输出 `native default en/zh simulated checks passed`。
- `tests/i18n.test.js` 第一项：先运行 `actual` 得 `nativeDefault`（只允许 `en` 或 `zh-Hans`），再运行 `simulate`；无显式 locale 的干净 `backend/info{}` 断言 `defaultInfo.locale === nativeDefault`，英文默认断言 compat 英文且零 CJK，中文默认断言中文；另取无显式 `config/settings` 断言默认设置标签与该语言一致（en `Enable notifications` 且全部 label/searchLabel 无 CJK；zh `启用通知` 且有中文标签）。保留全部显式 en/zh、ja/es/fr/de/ru/pt/xx 回退 en、persisted `ui.locale` en/zh（含 transient override）、guides/manuals/drafts/error/approval 等原断言，无跳过。本地中文默认与模拟 en/zh 均通过；hosted 英文系统将按同一 `actual` 结果断言 en，不再依赖宿主机 locale。
- 验证（受支持 Node v24.22.3 + 干净 iCode 0.43 venv）：本地 `i18n_defaults.py actual` → `zh-Hans`；`simulate` → checks passed；`node --test --test-reporter=spec tests/i18n.test.js tests/refinements.test.js` → **16/16 pass, exit 0**；`node scripts/ci/verify.mjs --suite offline --require-supported-node` → **exit 0，Node v24.22.3，summary `passed 9, failed 0, warnings 0, skipped/blocked 0`**（含本任务后端/测试改动；9 PASS 含 node-policy/static-manifest/static-js/static-python/package-build/package-artifacts/package-reproducible/tests-core/tests-ci；116 JS/43 Python、340 ZIP/339 tgz 两次摘要一致、tests-core17/tests-ci9）。
- hosted 验证边界：未在本地真正改变 Windows 用户默认 locale；英文分支由 native 源码 `GetUserDefaultLocaleName` + Python 临时替换 native OS 名称的 `simulate` 覆盖，中文实际分支由本机真实 `actual` 覆盖。最终托管 en 结果由 captain 随后派出的新 hosted run 独立确认。
