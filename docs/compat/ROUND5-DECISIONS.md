# Round5 裁决：F-04 英文 UI / i18n 合同边界（t46 / 合同 owner）

- 日期：2027-01-01（Asia/Shanghai）；执行：`compat-architect`（兼容性合同 owner）；任务：`t46`。
- 依据：`docs/compat/VERIFICATION-FINAL.md` F-04（:173-177、:184-188、:267、:317、:371）、`docs/compat/WAVE2-DSH.md` §5（:33-37）与 §11.5（:132-136）、`docs/compat/contract.md` §7 #26–#27、`docs/compat/matrix.json` 的 DSH-OPS-11 / IC-CMD-10 / DSH-INT-02 / IC-ENV-01、`docs/compat/roadmap.md` §2.2。
- 本裁决只做证据驱动澄清：**不改首要支持基线、不改 154 行/ID 顺序/计数/优先级/status，不把任何行改 verified；不改业务源码/测试/README/CI；不宣称整体通过或可发布。** 只修改 `contract.md`、`matrix.json`、`roadmap.md` 并新增本文件。
- 证据获取方式：对真实安装 iCode-TUI 0.43.0 的 `chrys` 包与 DSH Desktop 0.4.0-rc.2 的 `app.asar` 做只读检查；Python 使用 `python -B`（不写字节码、不改安装/配置/profile）；不运行产品写入、不改真实安装或用户 profile。插件源码/资源的汉字为**读取工作区**统计，未改工作区。

## 0. 结论摘要（原前提 → 只读查证 → 裁决）

| 项目 | 原措辞/前提 | 只读查证事实 | Round5 裁决 |
| --- | --- | --- | --- |
| F-04 问题 | t12 判 DSH-OPS-11、IC-CMD-10 **fail**：仅 en 元数据（title/description 英文、detail=中文 `docs/DETAIL.md`、fallback=zh-Hans）+显式 zh-Hans 回退；源码大量硬编码中文；原验收要求英文 DSH locale 下 iCode 界面/错误/对话框/帮助/设置/Plugin Manager 页面完整英文、无硬编码中文泄漏（`VERIFICATION-FINAL.md:173-177`） | t42 未实现英文全 UI（`WAVE2-DSH.md:135`）；当前 `locale/en.json` 仅 meta，`src/*.js` 去注释前粗略约 **13,398 个汉字**、无 UI 字典/`ctx.locale.register`；后端多处硬编码 `Localizer('zh-Hans')` 且 `commands.py` 用 `format_message` 绕过 locale | **F-04 仍为未关闭 FAIL/未 pass；不接受以 zh-Hans 回退作为完整英文 UI 完成**；按可达最小实现面继续由后续任务实现 |
| “iCode 0.43 是否仅中文/无完整英文资源” | 任务要求先只读查证；此前未证 | **否**：iCode 0.43 原生支持 `en` 与 `zh-Hans`（`SUPPORTED_LOCALES=('en','zh-Hans')`；`DEFAULT_LOCALE='system'`，`ui.locale` 持久化）；**2041 个 `msg(...)` 定义均带英语 `fallback`**；`zh-Hans` MO 为 **3376 条 / 295,589 字节**；guides 有 **en 39 篇 + zh-Hans 39 篇**（`_docs/index.yaml` 双语标签）；`Localizer('en').effective_locale='en'` 与 `Localizer('zh-Hans').effective_locale='zh-Hans'` 均无 warning，样例 `LANGUAGE_PICKER_TITLE` en=`Language`、zh-Hans 为中文，`_MAN_PAGE_TITLE` en=`Man Page`、zh-Hans 为中文 | **“iCode 仅中文/无完整英文资源”的预设不成立**；完整英文 UI 对插件自研 Web UI/后端仍是可达且应实现的兼容合同，不属于超出上游的自拟要求 |
| DSH 侧插件英文能力 | 原验收要求 DSH 英文 locale 下插件外显/Plugin Manager 英文 | DSH 0.4.0-rc.2 `@deepseek-ai/dsh-client-locale` 支持 **8 种发行 locale**（en、zh、ja、es、fr、de、ru、pt）及插件追加语言；插件可 `ctx.locale.register(ns, { zh, en, ... })`（**zh 与 en 为基线必需**）、`bind(ns)`/框架 `t`；`ctx.locale.resolveText(text)` 用于插件标题/描述等 `LocalizedText`（en fallback、按活动语言 fallback 链）；切换即时生效、`locale.preference` 持久化、`<html lang>` 更新、缺失 key 回退链后显示 key | 英文 UI 在 DSH 0.4.0-rc.2 架构上可达；插件应使用 `ctx.locale.register/bind/resolveText`（或等价）而非自造不可测方案 |

**裁决一句话**：真实 iCode 0.43 原生是**双语（英语源 fallback + zh-Hans catalog）**的，DSH 0.4.0-rc.2 Locale 也为插件提供 zh/en 字典 API，因此“完整英文 UI”是**合理、可达、必须实现**的兼容合同；当前“仅 en 元数据 + 显式 zh-Hans 回退”只能是**诚实披露的临时受控边界/残余**，不能当作合同完成。DSH-OPS-11/IC-CMD-10 保持未 pass（matrix status 不预改），最小实现面与后续路线 `RM-F04-I18N-01` 见 §2–§3；IC-ENV-01 的文档/计数由 t44 单独刷新，不因本裁决关闭。

## 1. 原措辞（t12 验证时矩阵文本，t46 修改前）

- **DSH-OPS-11**（`P2, gap`）original target：
  > “iCode 可见 UI 文案/错误/对话框/帮助/设置接入中英字典与 DSH locale；英文 DSH locale 下 iCode 界面、错误、插件详情页可读完整，中文不回归；locale/en.json 增 meta.detail 指向英文详情或明确回退说明；DSH 外壳与 iCode 语言选择一致。”
  original acceptance：
  > “COMPAT-I18N-01：真实 Desktop/Web 切 en 与 zh，逐页检查 iCode 标题/按钮/错误/对话框/设置/帮助/Plugin Manager 详情页；新增文案覆盖静态检查（无裸硬编码中文遗漏或明确的 iCode 自有语言例外）；两语言完整且中文不回归；IC-CAP-26 截图。”
  original notes：
  > “P2-03 仍成立；不影响功能但影响英文生态；iCode 终端 locale 独立属设计边界，需在文档说明。”
- **IC-CMD-10**（`P2, partial`）original target：
  > “/language 打开语言面板并持久化 ui.locale；iCode 界面、错误、帮助与 DSH 外壳语言按选择切换并保持一致。”
  original acceptance：
  > “`node --test tests/activity.test.js tests/configuration.test.js` 面板/持久化断言通过；IC-CAP-26 的 E2E 切中文/英文后逐页检查 iCode 界面/错误/详情与 DSH 外壳一致且刷新后保持。”
  original notes：
  > “入口/持久化 A；视觉语言切换 D（并见 DSH-OPS-11）。”
- **DSH-INT-02**（`P2, partial`）原 target 的受控声明分支：“英文 locale 的插件详情有可读英文资源**或明确回退说明**”；t12 记其“en 元数据与回退声明合格部分”为**受控 pass**（`VERIFICATION-FINAL.md:317`），不重复夸大。**本裁决不改 DSH-INT-02 行**；其受控 pass 只覆盖 exports/meta/声明，不覆盖英文详情正文或英文全 UI，后者归 DSH-OPS-11/IC-CMD-10。
- **IC-ENV-01**（`P2, gap`）F-04 另列文档/计数过期（`VERIFICATION-FINAL.md:184-188`）：当前合同/用户文档仍停在 Round5 82/85 口径，实际最终 b196 已证 npm **104/104**、离线 **262 ZIP/261 tgz**、static-js 95 等；t44 负责刷新。**本裁决不改 IC-ENV-01 行、不代 t44 改 README/用户文档；它保持未关闭。**

## 2. 只读查证证据

### 2.1 真实 iCode-TUI 0.43.0 原生 i18n 能力（不是中文 only）

安装路径（只读，不写配置/不生成 pyc）：`%APPDATA%\uv\tools\icode-tui\Lib\site-packages\chrys`；解释器 Python 3.14.9（`python -B`）。

1. **locale 定义与支持列表**：`chrys/foundation/i18n/locale.py` 定义 `ENGLISH_LOCALE='en'`、`SIMPLIFIED_CHINESE_LOCALE='zh-Hans'`、`SUPPORTED_LOCALES=('en','zh-Hans')`；`normalize_locale('system')` 按系统语言解析，不支持语言回落英语。`chrys/foundation/config/settings.py` 定义 `DEFAULT_LOCALE='system'`、`ui.locale` 持久化字段（choices 为 `system`、`en`、`zh-Hans`）。
2. **消息定义全部带英文 fallback**：`chrys/foundation/i18n/messages.py::msg()` 必须提供 `fallback`（英语源模板）；对 `chrys/**/*.py` 静态计数约 **2041 处** `msg("…", fallback=…)` 定义（例：`tui.language_picker.title` fallback=`Language`、`tui.commands.title.man_page` fallback=`Man Page`、`tui.binding.cancel` fallback=`Cancel` 等）。英语模式不是缺资源，而是以 fallback 为源。
3. **zh-Hans 翻译 catalog**：`chrys/foundation/i18n/_catalogs/zh-Hans/LC_MESSAGES/chrys.mo` 为 **295,589 字节**；用 gettext 只读载入得到 **3376 条 catalog entries**。`_catalogs/` 下**只有 `zh-Hans` 目录**，没有独立 `en` MO 目录——这正符合“英语为源 fallback、zh-Hans 为翻译”的实现；不能据此误判“iCode 只有中文”（独立 `en` 目录缺失不等于无英文能力）。
4. **Localizer 实际行为**：`chrys/foundation/i18n/localizer.py` 中 `_ENGLISH_BUNDLE.translations=None`，`render()` 在无翻译时调用 `format_message(reference)` 输出英文源模板；`zh-Hans` 加载 MO。只读 Python 实测：
   - `Localizer('en').effective_locale == 'en'`, `first_load_warning is None`；`Localizer('zh-Hans').effective_locale == 'zh-Hans'`, `first_load_warning is None`；
   - `Localizer('en').render(LANGUAGE_PICKER_TITLE.bind()) == 'Language'`，zh-Hans 为中文；`_LANGUAGE_ENGLISH` 两语言均为 `English`；`_MAN_PAGE_TITLE` en=`Man Page`、zh-Hans 为中文。
5. **指南双语**：`chrys/app/tui/screens/guides/_docs/` 下 `en/` 有 **39 个 Markdown**、`zh-Hans/` 有 **39 个 Markdown**；`_docs/index.yaml` 对同一 topic 给出 `zh-Hans` 与 `en` 标签（如 `快速开始`/`Quick Start`），locales 顺序 `[zh-Hans, en]`。TUI 的 guide reader 可按 locale 读取 39 篇英文或 39 篇中文。
6. **原生语言切换**：`chrys/app/tui/language.py` 定义 Language picker 选项（Follow System/English/简体中文）与 `Language` 标题；`chrys/app/tui/i18n.py` 提供本地化切换协调（`LocaleSwitchResult`、`render_text` 等）。原生 TUI 的 `/language`、设置、对话、错误等走这套 Localizer。
7. **结论**：真实 iCode 0.43 的原生 UI 是 **en + zh-Hans 双语可达**，英文为源 fallback、中文有 3376 条翻译；因此“完整英文 UI”兼容目标**不是超出上游能力的自拟要求**，插件自研 Web UI/后端只需把其自有文案与对原生的调用正确接入本地化，即属可达的兼容范围。原生 TUI 自身的语言能力不能被拿来冒充插件 Web UI 已英文（插件 UI 是插件作者自有字符串）；但它是可达性的正面证据。

### 2.2 真实 DSH Desktop 0.4.0-rc.2 的 Locale 服务与插件 API（只读）

以安装自带 Electron-as-Node 只读读取 `resources/app.asar`：运行包 `@deepseek-ai/dsh-desktop-runtime` 与内置 `@deepseek-ai/dsh` 均 **0.4.0-rc.2**；`@deepseek-ai/dsh-client-locale` 存在于 `dsh/node_modules/@deepseek-ai`，含 `README.md`、`lib`、`locale`、`src`。

`dsh-client-locale/README.md` 关键事实：
- 支持 8 种发行语言（English、Chinese、Japanese、Spanish、French、German、Russian、Brazilian Portuguese `pt`/`pt-PT`）及插件追加语言；UI 文案即时切换、`<html lang>` 更新、用户选择持久化为 `locale.preference`，浏览器无显式偏好时按 navigator 匹配并回落英语；
- **插件字典 API**：`ctx.locale.register(ns, { zh, en, ja })` 合并进 `LocaleNamespaceMap`，编译器检查每个 key，**要求同时提供 `zh` 与 `en` 基线**；消费者通过 `ctx.locale.bind(ns)` 或框架注入 `t` 翻译；字典在挂载后注册也会生效；
- **插件文本解析**：`ctx.locale.resolveText(text)` 解析插件安装后的 titles/descriptions 等 `LocalizedText`；字面量原样返回，翻译 map 使用小写语言 id、要求 `en` fallback、沿活动语言 fallback 链，不查询注册字典；
- 语言包：`ctx.locale.addLanguage({ id, label, fallback: 'en' })`，`fallback` 必须已注册且链终止于 `en`；缺失 key 查询沿 fallback 链、再 `common`、最后显示 key；卸载定义回到浏览器/默认语言。
- 与 iCode 既有前端的关系：目前插件仅在 `src/settings-ui.js`/`src/reports-ui.js` 用 `service('locale')` 读取/切换 DSH 外壳语言与终端语言，未注册任何插件命名空间字典、未 `bind`/`resolveText`。

### 2.3 当前插件实现事实（工作区只读；t12 F-04 + t42 复核）

1. **插件外显元数据**：`locale/en.json` = `{meta:{title:"iCode backend switcher", detail:"docs/DETAIL.md", language:"en", fallback:"zh-Hans", description:英文}}`；`locale/zh.json` = `{meta:{title:"iCode 后端切换", detail:"docs/DETAIL.md", language:"zh-Hans", description:中文}}`。`locale/` 下只有这两个 meta JSON，无 UI 字典；`en.meta.detail` 指向中文 `docs/DETAIL.md`；`fallback` 显式声明 `zh-Hans`。这使 Plugin Manager 英文页的标题/描述可读，但详情正文仍中文（t12 `DSH-INT-02` 只在“受控回退声明”范围 pass，不等同英文详情）。
2. **插件自有 Web UI 文案未本地化**：`src/*.js` 中无 `ctx.locale.register(`、`locale.bind(`、`resolveText(` 等 i18n 字典实现；源码汉字（含注释/字符串，`\u4e00-\u9fff` 原始计数）合计 **13,398** 个，分布例如 `views.js 1918`、`reports-ui.js 1973`、`client.js 1279`、`config-ui.js 1133`、`workflow-ui.js 1023`、`boot.js 973`、`management-ui.js 742`、`support-ui.js 581`、`settings-ui.js 541`、`trajectory-ui.js 474`、`composer.js 415`、`panel.js 362` 等（t12 F-04 去注释前粗计：boot.js 751、client.js 1279、views.js 1918、support-ui.js 581、management-ui.js 742、panel.js 362；本轮改动后计数略增，量级一致）。即大量用户可见标签、按钮、错误、对话框、设置、帮助、通知仍为硬编码中文；没有英文 UI 字典。
3. **后端本地化错误/缺口**：
   - `backend/configuration.py:102` `labels = Localizer("zh-Hans")`（设置项标签固定中文）；
   - `backend/draft_keys.py:125` `self.render = Localizer("zh-Hans").render`（编辑器按键/错误渲染固定中文）；
   - `backend/reports.py:187` `render = Localizer("zh-Hans").render`、`:319` `Localizer("zh-Hans").render(answer)`（伙伴回复固定中文）；
   - `backend/support.py:59` `guide_library(req.get("locale", "zh-Hans"))`（未传 locale 时默认中文；请求可切 guide 语言，但与 `ui.locale` 无统一）；
   - `backend/commands.py:102-112` `format_message(ref)` 直接输出英语源 fallback，**未按所选 locale 经 Localizer**；同时插件在 `manuals()`/命令描述中混入中文（`usage`、fallback 文案如“iCode 未提供更详细的命令手册正文…”），故 `/man` 正文本应随 locale 本地化却固定/混合；
   - 后端无读取 `ui.locale` 来构造 Localizer 的实现（`/language` 只持久化 `ui.locale`）；因此 en 下原生命令/错误/帮助输出仍中文或以英语源绕过翻译，与“完整英文 UI”不符。
4. **前端语言切换现状**：`src/settings-ui.js`/`src/reports-ui.js` 通过 DSH `service('locale').setLocale` 改 DSH 外壳语言（`reports-ui.js` 通知硬编码“已应用界面语言”），`support-ui.js` 的 guide 有独立 locale 选择；插件自有 UI 不随 `ctx.locale` 字典变化，iCode 原生 TUI 终端语言独立属原生设计边界；`/language` 面板可达并持久化 `ui.locale`，但未驱动插件文案与原生后端消息。
5. **t12/t42 结论**：`VERIFICATION-FINAL.md` F-04：DSH-OPS-11 fail、IC-CMD-10 fail；仅 en 元数据+显式 zh-Hans 回退；t42 `WAVE2-DSH.md:135` 明确“英文全 UI 本轮未实现（仍为 zh-Hans 大量硬编码；en 元数据+fallback 声明如实保留）……合同是否接受英文回退边界由 compat-architect/t14 决定，不默认标 pass”。当前 HEAD 未实现英文 UI，故 F-04 仍未关闭。

## 3. Round5 裁决（F-04）

### 3.1 裁决本体

1. **前提不成立**：只读证据证明真实 iCode 0.43 原生**不是仅中文**——它提供完整 `en`/`zh-Hans` i18n（英语源 fallback、2041 条消息定义、3376 条 zh-Hans MO、39+39 双语指南、Localizer 双语有效）；DSH 0.4.0-rc.2 Locale 也提供插件字典 `register(ns,{zh,en})`/`bind`/`resolveText`。因此不能援引“iCode 只有中文/无完整英文资源”来把 zh-Hans 回退定为合同终点。
2. **完整英文 UI 属可达且必须实现的兼容合同**：对插件自有 Web UI 文案及插件调用原生资源时的本地化，要求达到可读完整英文；这不是超出上游 iCode 能力的自拟要求，也不是降低核心/安全的负担。
3. **D1 回退不是完成**：当前“en 元数据 + 显式 `fallback=zh-Hans`”是临时、受控、诚实披露的残余/过渡行为；它可以在当前验证报告与用户文档/界面中明确说明“英文 DSH locale 下插件外显标题/描述英文，详情与 iCode 自有面板仍按 zh-Hans 回退”，但**不得写成完整英文 UI 已实现/已支持/已通过**。`zh-Hans` 回退不得被用来判 DSH-OPS-11 或 IC-CMD-10 pass；t12 F-04 fail 保持。
4. **最小必须实现面（M1–M5）**（后续 `RM-F04-I18N-01` 按此实现并由 QA 独立复验）：
   - **M1 DSH 外显入口/元数据/详情/配置/诊断**：`locale/en.json` 的 `meta.title`/`description` 英文且 `meta.detail` 指向**实际存在的英文详情资源**（如 `docs/DETAIL.en.md`，Plugin Manager en 页无中文正文）；切换入口/菜单/按钮/aria/tooltips 文案、Config schema 的描述与校验错误、启动/安全模式/能力探测/集成诊断（`reportCapability`/`integration`/notice/console/log 的用户可见摘要）在 DSH 英文 locale 下为英文、无中文泄漏；使用 DSH `resolveText` 或等效 metadata 机制。
   - **M2 插件自有 Web UI 全部用户可见文案**：`src/*-ui.js`、`client.js`、`boot.js`、`views.js`、`composer.js`、`panel.js`、`settings-ui.js`、`config-ui.js`、`management-ui.js`、`support-ui.js`、`reports-ui.js`、`trajectory-ui.js`、`workflow-ui.js`、`theme-ui.js`、`resources-ui.js`、`aside-ui.js` 等的标题、按钮、菜单、面板、对话框、设置、帮助/指南选择器、通知、错误、toast/notice 全部接入完整 zh/en 字典（DSH `ctx.locale.register(ns,{zh,en})` + `bind(ns)`/框架 `t`，或等价且可测的事件驱动翻译层）；按 DSH 活动 locale 选择，en 下无未本地化裸中文（注释、原生 key/数据名、第三方插件名/用户内容除外），zh-Hans 完整不回归。
   - **M3 后端/原生资源本地化**：不再硬编码 `Localizer('zh-Hans')`（`configuration.py:102`、`draft_keys.py:125`、`reports.py:187,319`）；`commands.py` 的 `/man` 等原生消息经与所选 locale 对应的 Localizer/en fallback+zh-Hans catalog 渲染（`format_message` 仅作为英语源 fallback 的 Locale 适配路径之一，不可绕过 locale）；`support.py` 指南按 locale 使用 en/zh-Hans 39 篇；`/language`、设置、错误、通知等输出随 locale；不得把插件自有中文说明混入英文 `/man` 正文。
   - **M4 语言选择/DSH 同步**：`/language` 面板与 `ui.locale` 持久化驱动插件 UI 与原生后端；与 DSH 活动 locale 一致且有明确映射（若 DSH 选择 zh-Hans→zh-Hans；en→en；DSH 其它发行 locale ja/es/fr/de/ru/pt 在插件无对应字典时按 DSH fallback 链回落 en，不回落中文、不改写 DSH 外壳语言）；刷新/重启后保持；DSH 外壳语言由 DSH 自身设置管理，插件不强行改写。
   - **M5 验证与证据**：静态扫描（用户可见字面量/字典键覆盖、en 路径无裸中文、en.meta.detail 资源存在且为英文）、单元测试（locale 选择/映射/持久化/后端 Localizer）、真实 Desktop/Web E2E（切 en 与 zh-Hans 逐页检查 M1/M2/M3/M4 列出的页面与错误/诊断；DSH 其它 locale fallback 至少一个样例；刷新保持；zh-Hans 不回归；无 pageErrors/无 DSH 外壳被改写），并保留日志/截图/版本/HEAD 绑定；由独立 QA 复验通过后，才可在 t14/最终矩阵更新中把 DSH-OPS-11/IC-CMD-10 判 pass/verified。
5. **范围边界（避免过度承诺）**：本裁决要求覆盖的是**插件自有用户可见文案**与**插件对原生 iCode 本地化资源的正确调用**；iCode 原生 TUI 自身的界面语言由原生 Localizer 管理（其 en/zh-Hans 已可达，属上游能力，不要求插件重译原生 TUI）；外部模型输出、工具原始结果、用户文件/会话内容、第三方插件/工具名/描述、原始后端错误堆栈等数据内容不要求翻译；原生终端主题编辑器等 iCode 终端自有 locale 仍属原生设计边界；中文 zh-Hans 必须保持可用不回归。插件若选择不提供某些不常用页面英文，仍必须在英文 locale 下显示英文回退/禁用说明而非裸中文或静默消失；完整英文 UI 通过前不得称已完成。
6. **文档/界面明示义务**：在实现完成前，README/用户文档/界面必须明示当前 locale 行为（en meta title/description 英文；detail 与 iCode 自有面板按 zh-Hans 回退；哪些已英文化、哪些未英文化）及残余；本 t46 不改 README/用户文档（由 t44/后续实现任务负责），仅在合同/矩阵/路线记录此义务。**不得仅以一句“回退”宣称英文 UI 完成**。

### 3.2 为何没有降低核心功能 / 安全 / 审批 / 数据门槛

- 这是**文本本地化**裁决：不改任何核心能力（双后端切换、对话、会话生命周期、工作流、工具共享、审批/沙箱、模型/Agent、MCP/技能/Hook、附件、终端、存储/数据保护、安装/profile）的 target/acceptance/notes/状态；不关闭任何菜单/面板/诊断页来“避免翻译”；不因英文 UI 把工具默认白名单、安全模式、审批/guard/hook、数据隔离、沙箱或 `default-closed` 等行为放松或改写。
- 英文/中文选择只是显示语言；不引入自动批准、自动放宽工具/权限、隐藏错误或绕过安全诊断的路径；英文下错误/诊断必须仍可见、可读、含原始 code/建议（翻译不得吞掉诊断信息）。
- 回退路径是显式、受控且诚实披露的（`fallback=zh-Hans`、不冒充）；当前回退不会改变原生/知识数据，不强制改写 DSH 外壳语言，不阻断英文用户使用核心功能；实现英文后 zh-Hans 与所有业务/安全断言不得回归。
- 不提前把任何 status 改 verified；DSH-OPS-11/IC-CMD-10 仍保持原 status（gap/partial）并由独立 QA/最终门禁判定；未实现英文 UI 前 F-04 仍 fail/未关闭，不冒充全部门禁通过或可发布。

## 4. 矩阵变更台账（仅状态不变，改 DSH-OPS-11/IC-CMD-10 的 target/acceptance/notes）

| ID | 原 priority/status | 变更字段 | 修改前（摘要） | 修改后（Round5 F-04） | status 前后 |
| --- | --- | --- | --- | --- | --- |
| DSH-OPS-11 | P2 / gap | targetBehavior、acceptanceTest、notes | 要求英文 DSH locale 下 iCode 界面/错误/插件详情页可读完整、locale/en.json meta.detail“英文或明确回退说明”；验收切 en/zh 逐页检查 | 明确英文 UI 可达且必须实现；① DSH 外显入口/元数据/英文详情/Config/诊断英文完整；② 插件 Web UI 全部用户可见文案 zh/en 字典按 DSH locale；③ 后端原生 Localizer 按 locale，不硬编码 zh-Hans/绕过；验收列为静态+后端真实本地化+真实 Desktop/Web E2E（en/zh-Hans，其它 DSH locale fallback）；当前仅 en 元数据+回退未达验收（t12 fail）；实现后 QA 复验才可 pass | gap → gap（未改） |
| IC-CMD-10 | P2 / partial | targetBehavior、acceptanceTest、notes | /language 面板/持久化；iCode 界面/错误/帮助与 DSH 外壳语言按选择切换一致；E2E 逐页检查 | 明确 iCode 0.43 双语可达，/language 必须驱动插件 Web UI 文案切换 + 原生后端消息/man/guide/错误本地化 + 与 DSH locale 一致且不改写外壳、持久保持；仅持久化/元数据/回退不构成完成；验收含 COMPAT-I18N-01 与真实语言切换 E2E；当前仅 A/回退未达；保留 iCode 原生 TUI locale 独立边界 | partial → partial（未改） |

- `matrix.json` 总 items=**154**、ID 顺序/counts/priority/status/title/source/category/ownerRole 全部不变；仅上述 2 行 6 字段（targetBehavior/acceptanceTest/notes）变化（t46 前对照 HEAD `632da51` 的 matrix：其余 152 行未动）；`counts` 仍 `verified33/partial65/unverified7/gap49`，P0 26/P1 64/P2 64。**未把任何 status 改 verified。**
- **未修改的行**：DSH-INT-02（其受控回退 pass 仅覆盖 exports/meta/fallback 声明，不覆盖英文详情/全 UI；本裁决不放宽也不夸大它）；DSH-INT-36/38/37/DSH-OPS-09/10 等视觉/诊断/主题行不变；IC-ENV-01 仍 gap，由 t44 刷新文档/计数（不在本裁决放行）；其余所有行不变。
- `contract.md`：仅 §7 追加 #26–#27；`roadmap.md`：仅新增 §2.2（三条执行标注，含后续路线项 `RM-F04-I18N-01`）；其余合同/路线项与 154 行矩阵不变。

## 5. 残余、后续与禁止声明

### 5.1 当前残余（如实）

- **F-04 未关闭**：t12 判 DSH-OPS-11 fail、IC-CMD-10 fail；当前仅 en 元数据 title/description 英文 + `detail=docs/DETAIL.md`（中文）+ `fallback=zh-Hans`；`en.meta.detail` 未指英文详情；`src/*.js` 约 13,398 汉字硬编码、无 UI 字典/`ctx.locale.register`；后端 `Localizer('zh-Hans')` 硬编码与 `format_message` 绕过 locale；`/language` 只持久化 `ui.locale`。t42 明示未实现英文全 UI。
- **DSH-INT-02**：en/zh meta 与 fallback 声明可读，t12 受控 pass 只在这个范围成立；英文 Plugin Manager 详情正文与全 UI 不在其 pass 内，归 F-04。
- **IC-ENV-01**：文档/计数口径（Round5 82/85→最终 104 等）由 t44 刷新，仍 fail/未关闭；不因本裁决放行。
- **明确仍需真实证据/实现**：M1–M5 的静态+单元+真实 Desktop/Web E2E；DSH 其它发行 locale（ja/es/fr/de/ru/pt）无插件字典时的英文 fallback 样板；英文 `/man` 原生正文与中文说明混排修正；后端 `Localizer` 全量改为按 locale；zh-Hans 完整回归。完成前 DSH-OPS-11/IC-CMD-10 保持未 pass；若 t15 发布前未完成，F-04 继续阻塞最终发布门禁（BASE-09 不通过），不得发布/称完美兼容。

### 5.2 后续路线

- **新路线项 `RM-F04-I18N-01`（P2/F-04 后续；不改 154 行/status；owner `dsh-specialist` + `icode-specialist`，QA 独立复验；由 captain 在最终发布前派发）**：按 §3.1 M1–M5 实施并验收；依赖 t44 文档计数刷新与当前最终基线冻结；退出条件：M1–M5 全部通过、真实 Desktop/Web en/zh-Hans E2E 与静态/单元证据归档、zh-Hans 不回归、无核心/安全/审批/数据门槛降格、独立 QA 复验通过后，由 t14 更新 DSH-OPS-11/IC-CMD-10 至 verified（在此之前保持未通过）。详细见 `roadmap.md` §2.2。
- **文档义务**：t44/最终发布准备要把当前 locale 行为与残余写清（en meta title/description 英文、detail 与 iCode 自有面板按 zh-Hans 回退、尚未完整英文 UI）；不得把回退写成完成/已支持/已通过。本 t46 不改 README/用户文档，只记录合同义务。

### 5.3 禁止声明

- 禁止：“英文 UI 已完成/已支持/已验收通过”“zh-Hans 回退即等于英文兼容完成”“所有 P2 已关闭/所有 154 已 verified/完美兼容/可发布”“iCode 0.43 仅中文因此英文 UI 不可达”“本裁决把 DSH-OPS-11/IC-CMD-10 改 pass/verified”。
- 必须声明：真实 iCode 0.43 原生支持 en/zh-Hans（英语源 fallback+zh-Hans catalog），DSH 0.4.0-rc.2 Locale 支持插件 zh/en 字典；当前插件实现仍为 en 元数据+显式 zh-Hans 回退，F-04 fail 保持，后续 `RM-F04-I18N-01` 未完成前不得发布；IC-ENV-01 文档计数由 t44 另行刷新。

## 6. 本次复核命令（只读；不写产品/安装/profile）

```powershell
# 真实 iCode 0.43 i18n 只读探针（python -B；不写 pyc、不改配置）
$py = "$env:APPDATA\uv\tools\icode-tui\Scripts\python.exe"
& $py -B -c "from chrys.foundation.i18n import Localizer; print(Localizer('en').effective_locale, Localizer('zh-Hans').effective_locale)"
# 2041 msg defs / 3376 MO entries / guides 39+39：见 §2.1；MO 路径 %APPDATA%\uv\tools\icode-tui\Lib\site-packages\chrys\foundation\i18n\_catalogs\zh-Hans\LC_MESSAGES\chrys.mo
# 真实 DSH Locale README：用安装 Electron-as-Node 只读 app.asar 内 @deepseek-ai/dsh-client-locale/README.md（README.md:10,34-44,48-68）
# 插件资源/源码只读：
Get-Content locale\en.json -Raw
Get-Content locale\zh.json -Raw
Select-String -Path src\*.js -Pattern 'ctx\.locale\.(register|bind)|resolveText'   # 当前 0 命中
Select-String -Path backend\*.py -Pattern "Localizer\(.zh-Hans.\)"                  # configuration.py:102、draft_keys.py:125、reports.py:187,319
git show 632da51:docs/compat/matrix.json  # 对比仅 DSH-OPS-11/IC-CMD-10 target/acceptance/notes 变化、154/ID/counts/status 不变
```

## 7. 本次未改/不声称

- 只修改 `docs/compat/contract.md`、`docs/compat/matrix.json`、`docs/compat/roadmap.md` 并新增本文件；未改 README/用户文档/产品源码/测试/合同其他章节/路线其他项/CI/矩阵其他行；未提交未推送（由 captain 统一处理）。
- 未把 DSH-OPS-11、IC-CMD-10 或任何 154 行改 status/verified；未降低工具默认、审批、guard/hook、数据保护、沙箱、能力探测/降级等任何安全或核心门槛；未修改首要支持基线或版本边界。
- 未声称完整英文 UI 已实现、英文回退等于完成、F-04 已关闭、DSH-INT-02 扩大、IC-ENV-01 已关闭、全部门禁通过/可发布。
