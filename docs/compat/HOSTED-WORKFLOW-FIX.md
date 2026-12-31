# 托管 Windows 工作流来源校验失败：根因证据与修复记录（t28）

日期：2027-01-01（Asia/Shanghai）。范围：只处理 t26 托管 native full 的残余 workflow 失败；修改限于 `backend/`、`tests/` 与本报告。**不修改合同/矩阵/路线/README/CHANGELOG/.github/scripts/ci 或其他 owner 报告；不宣称 GitHub 托管 native full 已通过，须等 t29 在推送后的真实 run 日志。**

## 0. 结论摘要

- t26 第二轮托管 run **53007443281 / job 164128569512** 的 9 个 `tests/workflow.test.js` 失败与浏览器 `extended/review/handoff` 三组失败，表现为 iCode 原生 discovery 看不到运行期由 Node 测试创建的 workflow 文件：`Discovery.skipped` 记录不可读候选 → `find()` 为空 → `backend/flows.py` 旧 `get_source()` 统一报通用“工作流已移动或更新，请重新读取源码。”。
- 已核对真实 iCode 0.43.0（开发机 uv 安装与 t26 干净 PyPI venv 同版本）源码：用户 workflow 读取调用 `secure_open_owner_verified_binary`；Windows 路径 `_verify_windows_owner_identity` 要求**文件 owner SID == 当前进程 token 的 TokenUser SID**。其 `_windows_owner_only_descriptor` 注释明确说明：elevated token 的默认文件 owner 可能是组（如 `BUILTIN\Administrators`），若用普通创建 API 写出，会被 iCode 自己的 owner==TokenUser 校验拒绝；iCode 自己的 owner-only 写入器会显式设置 `O:<TokenUser>` 与 owner-only DACL。
- 开发机进程非 elevated（TokenOwner=当前用户，Node `writeFileSync` 产物 owner 与 Python TokenUser 相同），同一 commit/同版本 PyPI iCode 在干净 venv 上 workflow 9/9 通过。托管 runner 是 Windows Server 2025 elevated 管理员上下文（t26 日志：安装路径 `C:\Users\runneradmin\...`、临时根 `D:\a\_temp\...`），Node 在 `D:\a\_temp\dsh-icode-test-*` 写出的用户 workflow/package 文件默认 owner 为管理员组，与 Python 进程 TokenUser 不一致 → 原生校验全部跳过这些用户来源。**这是 owner/SID 校验差异，不是 mtime 漂移、路径稳定性或测试断言错误。**
- 修复：测试 fixture 改用真实 iCode 自己的 `atomic_write_owner_only_bytes` 显式 TokenUser owner 写入所有 workflow/package 文件（只影响测试夹具，产品源码的 owner 校验一行未放宽、生产默认不变）；同时 `backend/flows.py` 在来源缺失且 discovery 有对应 skip 时展示具体 skip 原因，digest 过期仍保留原通用错误。新增 owner 根因回归测试。
- 开发机验证：受支持 Node v24.22.3 + t26 干净 PyPI iCode 0.43.0 venv，`tests/workflow-owner.test.js` 1/1、`tests/workflow.test.js` **9/9 exit0**；真实 Web 受影响三组 `extended/review/handoff` **3/3 PASS exit0**。**托管结果未验证，留 t29。**

## 1. 证据链

### 1.1 托管 run 53007443281 / job 164128569512 日志（只读）

通过已登录 `gh` 只读下载并转存本地分析（未打印/记录 token）：

```bash
gh api --allow-escape-sequences "repos/ShawnShuoZhang/dsh-icode/actions/jobs/164128569512/logs" > job.raw
```

日志事实：
- `verify` 摘要 `passed 11, failed 2, warnings 0, skipped/blocked 0`；`npm-test tests 79, pass 70, fail 9, skipped 0`；`entry-tui PASS`；`entry-desktop PASS`；`entry-browser 20/23`，仅 extended/review/handoff FAIL。
- 9 个 workflow 失败全部从 `tests\workflow.test.js`（行 42/62/86/107/125/168/190/209/242）首步 RPC 返回 `Error: 工作流已移动或更新，请重新读取源码。`；调用栈是 Node `src/worker.js:100` 读取 Python 后端 `error` 行，不是 Node 断言异常。
- 浏览器 `extended` 在 `/workflow flow-demo` 阶段日志 `error workflow/inspect 工作流已移动或更新，请重新读取源码。`；`review`/`handoff` 同源（package/global workflow inspect）。随后 UI 等待超时是首个 RPC 失败的次生现象。
- t26 日志未包含底层 skipped 原因（旧后端把 `find()` 为空统一成通用错误），不能直接把日志当 owner 结论；需源码与模拟实验确认机制（下两节）。

### 1.2 真实 iCode 0.43.0 安装源码（uv 与干净 PyPI venv 相同版本）

路径 `.../Lib/site-packages/chrys/...`：

- `chrys/service/workflows/discovery.py::_discover_workflows`：对 builtin/global/workdir 每个候选 `read_source`；`OSError` 写入 `skipped.append(SkippedSource(str(candidate.location), str(problem), kind, candidate.workflow_id))`。`Discovery.find(workflow_id)` 只在成功 `sources` 中查。
- `read_source`→`read_entry_bytes`：用户文件（非 builtin）先 `os.lstat` 拒 link/非普通文件，再 `with secure_open_owner_verified_binary(path) as handle`；所有失败包装为 `WorkflowSourceError("unreadable", …, detail=_detail(exc))`，其 str 例如 `the workflow file could not be read: Secure file is not owned by the current Windows user.`。
- `read_source` 对 package 的 `_read_package`/`_hash_member` 每个被覆盖文件同样走 `secure_open_owner_verified_binary`；因此 package entry、`source/info.py`、`config.dat` 等全部需 owner 正确。workdir/global 的用户文件都走 owner 校验；builtin 直接 `path.read_bytes()`（系统安装来源不受 TokenUser 比对约束）。
- `chrys/foundation/platform/files.py::secure_open_owner_verified_binary` Windows 调用 `_windows_secure_open(..., verify_identity_only=True)`，最终 `verify_owner_identity_fd`→`_verify_windows_owner_identity`：`GetSecurityInfo(OWNER)` 得 `owner_sid`，`EqualSid(owner_sid, current_sid)` 否则 `SecureFileError("Secure file is not owned by the current Windows user.")`；`current_sid` 来自 `OpenProcessToken(GetCurrentProcess)` / `GetTokenInformation(TokenUser)`。identity-only 检查容忍旧 DACL，但仍严格 owner==TokenUser、no reparse/final path match。
- 同文件 `_windows_owner_only_descriptor` 注释（真实 0.43.0 原文要点）：显式 `O:` owner 是必要的；否则 “tokens whose default owner is a group (for example Administrators) would otherwise create files that our own owner==TokenUser verification immediately rejects.” iCode 自身写入用 `O:<sid>D:P(A;…;;;<sid>)` 显式 TokenUser owner，`create_owner_only_directory` 同样显式 owner。

### 1.3 开发机对照与 owner 模拟实验

- 开发机 PowerShell `WindowsIdentity`：`IsAdmin=False`、TokenOwner/文件 owner 为当前用户；Node 创建临时文件 `Get-Acl.Owner` 为当前用户，与 Python TokenUser 相同，故旧 Node `writeFileSync` 夹具在开发机可读、workflow 9/9 通过。
- 本机为非管理员不能把真实文件改 owner 为 Administrators（SetOwner 被拒），因此**不改任何真实 ACL**，用真实安装 iCode 进程做受控身份模拟：`tests/workflow-owner-probe.py` 先以未修改的原生 opener 读 fixture（成功），再仅在测试进程内临时替换 `_windows_current_user_sid` 返回的当前 SID 指针为 `S-1-5-32-544`（模拟 elevated 托管 token 的默认组 owner 视角），读同一文件，实际输出：

```json
{
  "platform": "win32",
  "accepted": true,
  "acceptedText": "hello\n",
  "mismatchError": "Secure file is not owned by the current Windows user.",
  "mismatchFind": false,
  "mismatchSkipped": [{"workflow_id": "flow-demo", "source_kind": "workdir", "reason": "the workflow file could not be read: Secure file is not owned by the current Windows user."}],
  "mismatchBuiltinStillReadable": true,
  "backendError": "工作流来源不可用，已被来源校验跳过：the workflow file could not be read: Secure file is not owned by the current Windows user.。请修正来源文件后重新读取源码。",
  "missingGeneric": "工作流已移动或更新，请重新读取源码。"
}
```

- 该实验证明：(a) owner 不匹配会在 discovery 阶段产生 `SkippedSource`，`find` 为空，旧 `get_source` 的上层通用错误正是此路径；(b) builtin 仍可读，与 t26 中 TUI/Desktop 多数功能正常、仅用户 workflow 文件失败的分布一致；(c) 新后端诊断可在下次托管 run 直接打印底层原因，即使仍有其它失败也能定位。
- 证据边界：t26 job 日志没有直接打印 `discovery.skipped` 的 owner 原文，且本机非管理员无法真实生成 Administrators-owned 文件；因此托管实际 owner 是由“真实 iCode 源码的明确注释/校验逻辑 + 同版本干净 venv 开发机全过 + 托管 elevated Windows 运行上下文 + 本地 SID 模拟”共同得出的高置信根因。t29 真实日志将是最终验证；新后端诊断提供可证伪路径。

## 2. 修复边界（不降低安全、不 mock、不放宽断言）

### 2.1 测试隔离 fixture 的真实环境适配

新增 `tests/workflow-owner.py`（仅测试夹具）与 `tests/workflow-fixture.js::writeOwnedWorkflow`：

- Node 测试进程（托管 runner 上 elevated）不再用 `writeFileSync` 直接写用户 workflow/package；helper 通过 `spawnSync` 调用测试运行所用的真实 `DSH_ICODE_PYTHON`（默认 `pythonPath()` 或 `fx.env.DSH_ICODE_PYTHON`），将文件字节从 stdin 传给一段只做 `from chrys.foundation.platform.files import atomic_write_owner_only_bytes; …` 的脚本，由**真实 iCode 0.43.0 自身 owner-only 原子写入器**写目标文件，显式设置 owner=该 Python 进程 TokenUser SID 的 owner-only DACL。目标路径可含空格/中文（Node `workflow.test.js` 的 `工作流 路径` 已实测）。
- 使用范围仅测试：
  - `tests/workflow.test.js`：原有 7 处 `writeFileSync` 对 `.chrys/workflows` 下 entry/config.dat/source info/改坏/改更/改 before 全部替换为 `writeOwnedWorkflow`；测试内容、断言、期望错误正则逐字未改。
  - `tests/workflow-fixture.js`：`addFlow` 单文件、`addPackage` entry+`source/info.py` 全部走 owner-correct writer（所有浏览器 extended/review/handoff 共用）。
  - `tests/web-handoff.js`：全局 `elsewhere.py` 改 owner-correct writer。
  - 产品后端/Node Host/真实 iCode 安装包均不调用该 helper；没有环境变量后门、没有生产路径 owner 改写、没有改 `secure_open_owner_verified_binary`/owner 校验/链接/路径/大小/包摘要规则，也没有 mock iCode；真实 Python 后端与真实 PyPI/安装 iCode 仍执行全部来源校验。
- 为什么安全：写入文件本来就是隔离测试 fixture 自己的输入；用 iCode 原生写入器让文件从一开始就满足其 owner-only 安全不变量（owner=TokenUser、protected DACL 仅 owner 可读写），而不是要求校验器接受外部 owner。文件内容与原测试相同，测试仍走真实 iCode discovery/secure open。普通用户/生产文件默认行为完全不变；非测试用 elevated 编辑器写出的外部 owner 文件仍会被 iCode 拒绝（符合其设计）。
- `tests/workflow-owner.test.js`（新增自动测试，位于 `tests/*.test.js`）：通过同一 helper 写 fixture，再让真实 iCode Python 执行 probe。断言：未修改 opener 接受 helper 文件并读回原文；Windows 下伪造当前 SID 为外部身份时被拒绝（`not owned by current Windows user`）、`Discovery.find=false`、skip 带 workflow_id/source_kind/reason、builtin 仍可读、后端错误展示 skip 原因、无 skip 仍通用。非 Windows 只断言正常接受（身份伪造仅 Windows）。

### 2.2 产品兼容层：可读的来源不可用诊断（不放宽）

`backend/flows.py` 新增 `source_unavailable_message(discovery, workflow)`；`get_source` 先保留 `discovery`，当 `find` 为空时：
- 若 `discovery.skipped` 有该 workflow_id 的条目：`工作流来源不可用，已被来源校验跳过：<去重原因>。请修正来源文件后重新读取源码。`
- 否则仍 `工作流已移动或更新，请重新读取源码。`（不存在/已删除等原语义）；`find` 成功但 digest 不一致仍原通用错误。不自动重试、不忽略 skipped、不接受所有者不符文件；只让下一次真实托管失败可直接读出 owner/来源原因。

未修改：`src/*`、`.github/*`、`scripts/ci/*`、contract/matrix/roadmap/README/CHANGELOG/其他报告；未改测试断言阈值；未新增跳过或 override；未删除 owner 校验。

## 3. 本轮改动文件（全部 in-scope）

- `backend/flows.py`：skip 原因诊断函数 + `get_source` 使用；无放宽。
- `tests/workflow-owner.py`（新）：仅测试的 iCode 原生 owner-only 写入调用脚本。
- `tests/workflow-fixture.js`：`writeOwnedWorkflow` + `addFlow`/`addPackage` 使用；内容/demo/包名不变。
- `tests/workflow.test.js`：7 处 workflow/package 文件写入改用 helper；保留 `example.md`（非 workflow 来源普通文件）原 `writeFileSync` 与全部断言。
- `tests/web-handoff.js`：全局 workflow 文件写入改用 helper；其余行为不变。
- `tests/workflow-owner-probe.py`（新）：只读根因/诊断模拟 probe。
- `tests/workflow-owner.test.js`（新）：自动回归 1 项。
- `docs/compat/HOSTED-WORKFLOW-FIX.md`（新）：本报告。

## 4. 开发机实际验证（Node v24.22.3，真实 iCode 0.43.0 PyPI clean venv）

环境：受支持官方临时 Node **v24.22.3**/npm11.19.1；`DSH_ICODE_PYTHON=C:\Users\Shawn\AppData\Local\Temp\t26-icode-clean-venv\Scripts\python.exe`（t26 从官方 PyPI `iCode-TUI==0.43.0` 新建的干净 Python3.14.9 venv）；真实 DSH/Chrome 同前；未设 unsupported override。

| 命令 | 退出 | 实际输出摘要 |
| --- | ---: | --- |
| `node --test --test-reporter=spec tests/workflow-owner.test.js`（默认系统 Node v24.12.0 + 本机 uv 安装 iCode 0.43.0） | **0** | `✔ …`；tests 1 / pass1 / fail0；probe accepted、mismatch skipped/backend error 断言全过（约3.2s） |
| `node --test --test-reporter=spec tests/workflow-owner.test.js`（受支持 Node v24.22.3 + clean venv） | **0** | `✔ …`；tests1 / pass1 / fail0（约2.7s） |
| `node --test --test-reporter=spec tests/workflow.test.js`（受支持 Node v24.22.3 + clean venv） | **0** | **tests 9 / pass 9 / fail 0 / skipped 0**：native workflow validation reports stages…；global workflow directory selection…；package inspection…；preview follows model…；workflow trust, stale preview…；native agent workflow asks approval…；workflow DSH tools opt-in…；review decisions/nested native sub-agent…；interactive workflow retry/builtin graph… 全 ✔；各约6–11s，exact exit0 |
| `node tests/run-web.js extended review handoff`（受支持 Node v24.22.3 + clean venv + 真实 DSH Web/Chrome 隔离 fixture） | **0** | `extended PASS 30s`（含 `Browser: workflow preview, input, native question, output, history and resume`、model/agent editors/MCP/native settings）；`review PASS 20s`（含 `Browser: interactive native workflow graph, Mermaid discovery, zoom and redraw`、automatic review …）；`handoff PASS 27s`（含 `Browser: global workflow uses its own directory and retains the original chat workspace`）；`Browser suites passed 3/3`，exit0 |

说明：开发机原本就能跑过旧 Node 写夹具（owner 本来匹配），所以 workflow 9/9 通过本身不区分旧/新；本轮新增的差异化证据是 `workflow-owner.test.js` probe 在真实 iCode 源码上证明 helper 产物接受、外部 owner 身份被拒、discovery skipped 与后端诊断映射。托管上 Node elevated 默认 owner 与 Python TokenUser 的差异由 helper 显式 owner 消除，待 t29 实测。

最终工作树离线复核（默认系统 Node v24.12.0 仅诊断）：`npm ci --ignore-scripts --no-audit --no-fund` exit0 `added 1 package`；`node scripts/ci/verify.mjs --suite offline` **exit0，passed 8 / failed 0 / warnings 1（仅 node-policy 对 Node24.12 的显式 WARN）/ skipped 0**：`static-js` 84、`static-python` 35、`package-build` 236 ZIP entries、`package-artifacts` 235 tgz members、两次构建 sha256 清单一致、`tests-core` 12、`tests-ci` 9。测试运行后已清理本地 `__pycache__` 生成物（不进入提交/包）。

## 5. 预期托管验证（t29 / release-ops，不由本任务执行）

本地 commit 后由 release-ops 推送并按 t26 路径手动派发：

```powershell
gh workflow run ci.yml --ref main -f native=true -f native_runner=hosted
# 等待并只读核对 run/job 日志：
gh run list --workflow ci.yml --limit 5
gh run view <run-id> --job <native-job-id> --log        # 或只读 actions/jobs/{id}/logs
```

预期（仍须真实日志确认，当前不宣称通过）：
- `npm-test`：原79项中 workflow9项应转绿；本轮新增 `workflow-owner.test.js` 使 Node 自动测试总数 **79→80**（workflow 文件仍9项），期望 `tests 80 / pass 80 / fail 0 / skipped 0`。
- `entry-browser`：extended/review/handoff 应因真实 workflow inspect 不再跳过而转绿，期望 **23/23**。
- 其它 t26 已绿项（offline4 job、entry-tui、entry-desktop、其余浏览器）应保持；`verify --suite full` 需 **exit0、passed13、failed0、skipped0** 才能关闭 native full/BASE-03/BASE-04。只有 t29 实际托管日志可作证据；若仍失败，新 `get_source` 文案会直接显示 skipped 具体原因供下一轮定位。

## 6. 残余风险与边界

1. 托管实际 owner 未被 t26 日志直接打印；若 t29 仍失败，先读新后端错误中的 `skipped` 原因（若显示 owner not current Windows user，说明 helper 未覆盖某条写入路径；若显示 link/not regular/other，另查夹具路径）。所有已知 workflow/package 写点已统一 helper，`tests/workflow.test.js` 中仅 `example.md`（非 workflow 来源）保留 Node 写。
2. helper 依赖测试运行的 `DSH_ICODE_PYTHON` 是真实 iCode 0.43.0（PyPI/安装）；若换版本，`atomic_write_owner_only_bytes` 仍由原生写入语义提供，需同版本升级回归。若 Python helper 失败，`writeOwnedWorkflow` 以文件路径+stderr 抛错，不静默退回 Node 普通写。
3. 托管 elevated runner 若 Node 进程与 Python 后端的 TokenUser 不同账户，helper 仍以实际后端 Python 的 TokenUser 显式写入，因此 owner 匹配 Python 校验身份；文件 owner-only DACL只授该 SID，Node 测试进程若不同 SID 可能不能读回自己的夹具（当前 runner 两者同账户；本地探针/测试已验证 Node 读回）。若未来 runner 拆分账户，需要调整测试读取权限，不能削弱原生 owner 校验。
4. 生产用户经 elevated 外部编辑器写出的 Administrators-owned workflow 仍会被 iCode 拒绝，这是上游安全设计；本轮不放宽，仅让 DSH 后端给出可操作诊断。若未来要产品层处理外部 owner，需单独安全设计（验证身份/显式用户授权），不属于 t28。
5. 开发机验证为 Node24.22.3 + 干净 PyPI venv 的 workflow9/9、owner1/1、受影响浏览器3组3/3及真实 probe；未在本地重跑全部 npm 80项/浏览器23/Desktop/full（避免把本地外推为托管）。t29 真实托管日志是最终依据。

## 8. 后续修复（t35）：hosted workflow-owner 回归的临时路径规范化

日期：2027-01-01（Asia/Shanghai，t29 之后）。范围仅 `tests/` 与本报告；**不改 iCode/后端/`src` 安全校验，不放宽/删除负面断言**。本节覆盖前文 §5 对 `workflow-owner.test.js` 的旧预期（当时仅 1 项，现为 2 项）。

### 8.1 t29 事实与根因

- t29 两轮托管 run（`53015925353`/job `164156982460`、`53019108684`/job `164167609079`，head `904ae3e2`）确认：t28 主修复有效，原 `tests/workflow.test.js` 9 项与 `extended/review/handoff` 真实 Web workflow 组全过；npm 唯一失败是 t28 新增的 `tests/workflow-owner.test.js`，在两轮 runner 均于写入夹具时抛 `SecureFileError("Secure Windows file resolved outside its validated parents.")`。详情见 [NATIVE-CI-EVIDENCE.md](NATIVE-CI-EVIDENCE.md) §9，未改写该 owner 报告。
- 真实 iCode 0.43.0 `chrys/foundation/platform/files.py`：`atomic_write_owner_only_bytes` → `_create_windows_owner_only_temp` 在目标父目录以 `secure_open_owner_only(temp_path, write=True, create=True)` 创建临时文件；`_windows_secure_open` 在 `GetFinalPathNameByHandleW` 取得 `final_path` 后与 `_strip_windows_extended_prefix(ntpath.abspath(str(temp_path)))` 比较，且不解析输入中的 8.3 短名/联接别名；`normcase` 只忽略大小写，故 `~1`/junction 拼写与最终长路径不同即抛此错。`secure_open_owner_only` 先 `_validate_link_free_parent`，junction 父目录还会更早抛 `Secure file parent is a reparse point`。
- 既有主测试夹具 `tests/fixture.js` 用 `realpathSync.native(tmpdir())` 构造 `fx.cwd`，托管上得到 canonical 长路径，所以原 workflow 9 项/浏览器夹具写读通过。t28 新回归自身却直接 `mkdtempSync(join(tmpdir(), 'dsh-icode-owner-'))`，没有 canonicalize 根；托管 TMP/TEMP 的最终路径别名 → 原生校验确定性失败。不是 owner SID 问题复现，也不是 iCode 校验放宽理由；t28 owner-only 显式 TokenUser 写入保持不变。

### 8.2 本地可控复现（未改系统 ACL / 未改 iCode）

1. **8.3 短路径，精确复现 t29 错误**：本机 NTFS 对长临时目录 `...\Temp\t35-long-temporary-directory-name-for-8dot3` 提供真实短名 `...\Temp\T35-LO~1`（`GetShortPathNameW`）。将受支持 Node 子进程 `TMP=TEMP=C:\Users\Shawn\AppData\Local\Temp\T35-LO~1` 后运行修复前 `node --test tests/workflow-owner.test.js`：`node os.tmpdir()` 返回短路径；`writeOwnedWorkflow` 收到 `...\T35-LO~1\dsh-icode-owner-vUSZWp\sample\.chrys\workflows\flow-demo.py`；真实 iCode `secure_open_owner_only` 在 `_windows_secure_open` 抛 **`SecureFileError: Secure Windows file resolved outside its validated parents.`**，测试 exit1。与 t29 两轮日志同类同措辞。
2. **NTFS junction，父目录 reparse 变体**：Node `symlinkSync(real,alias,'junction')` 创建 `...\Temp\t35-tmp-real`←`...\Temp\t35-tmp-alias`；`TMP=TEMP=alias` 时修复前 owner 回归 exit1，实际 iCode `SecureFileError: Secure file parent is a reparse point: ...\t35-tmp-alias`。同样证明原始别名不能直接作为 native owner-only 写入输入；本机未改任何 ACL。

### 8.3 修复边界

- `tests/workflow-fixture.js::writeOwnedWorkflow`：在调用真实 iCode 写入脚本前，只把**父目录** canonical 化：`join(realpathSync.native(dirname(resolve(path))), basename(path))`。不解析叶节点，故目标若是符号链接仍由 iCode no-follow 拒绝；只解析父级的 8.3/联接别名，使传给 `workflow-owner.py` / native writer 的路径与 `GetFinalPathNameByHandleW` 最终拼写一致（与 `tests/fixture.js` 的 `realpathSync.native(tmpdir())` 同一原则）。返回 canonical target，出错信息也显式 canonical path。iCode 安装包/`workflow-owner.py` 的 `atomic_write_owner_only_bytes` 调用原样，未 monkeypatch/绕过/吞错。
- `tests/workflow-owner.test.js`：第一项根目录改为 `mkdtempSync(join(realpathSync.native(tmpdir()), 'dsh-icode-owner-'))`，断言 helper 返回 canonical `path`；后续 Node 读回、probe 与全部“外部 SID 拒绝/discovery skipped/后端错误”负面断言保持不变。
- 第二项为新增 **Windows 路径变体回归**（`skip` 非 Windows）：在 canonical 临时根下构造 (A) 真实长目录并调用 `GetShortPathNameW` 得到 8.3 短名工作目录，(B) 真实 junction 父目录。每个变体先把别名路径**直接**交给真实 `workflow-owner.py`，断言原生 writer 仍拒绝（8.3：`Secure Windows file resolved outside its validated parents`；junction：`Secure file parent is a reparse point|resolved outside…`）；再经 `writeOwnedWorkflow(aliasPath,…)` 断言返回 canonical 长路径且真实 `workflow-owner-probe.py` 的未修改 owner opener 接受并读回原文。负面安全断言与正向夹具兼容同时覆盖，不把“拒绝”删掉。
- 测试计数：`tests/workflow-owner.test.js` 1→2 项；`tests/workflow.test.js` 仍 9 项、断言未改。未改 `tests/workflow-owner.py`/`workflow-owner-probe.py` 的校验模拟逻辑。

### 8.4 验证期间共享工作树并发修改说明（重要）

当前共享工作树含其他成员未提交的 `tests/fixture-model.js`、`tests/web.js`、`tests/web-navigation.js` 及新 `docs/compat/HOSTED-WEB-NAVIGATION-FIX.md`，不属于 t35 commit、未纳入本任务改动。验证中发现：在 t31 之后当前主线共享代码上，`tests/workflow.test.js` 的 nested native sub-agent 项因 `fixture-model.js` 对 user-role 子 Agent 提醒（`Reminder: subagents still running` / `Subagent reports.`）重复触发父动作导致 387 次模型调用死循环（本任务只观测，未提交该文件修改）；其他成员随后在同一共享工作树的 `tests/fixture-model.js` 加入 “只匹配 last assistant 之后当前 turn 的用户消息”修复。本报告下面 workflow 9/9 实测通过依赖该并发修复在场；captain 推送/t37 必须确保该 subsection 的共享修复一并进入最终 SHA，否则仅含 t35 三文件的 commit 上当前主线 fixture-model 仍会使 nested 项回归。此点不冒充 t35 自身修复，也不改其他 owner 文档。

### 8.5 开发机实测（t35 修改后，iCode 不改）

环境：真实 `DSH_ICODE_PYTHON` 指向 t26 干净 PyPI `iCode-TUI==0.43.0` venv（Python3.14.9）；默认系统 Node **v24.12.0**（仅诊断）与官方受支持临时 Node **v24.22.3**；未设 unsupported override；共享工作树含 §8.4 并发 fixture-model 修复。

| 命令/环境 | 退出 | 实际结果摘要 |
| --- | ---: | --- |
| 默认 Node v24.12.0 + clean py3.14 iCode venv：`node --test --test-reporter=spec tests/workflow-owner.test.js` | **0** | tests2/pass2/fail0/skipped0：①owner-correct+foreign owner 拒绝 2.85s；②8.3/junction 原始别名被原生拒绝+canonical helper accepted 8.16s |
| 默认 Node v24.12.0 + clean venv：`node --test --test-reporter=spec tests/workflow.test.js` | **0** | tests9/pass9/fail0/skipped0；各约 7.5–14.8s，nested native sub-agent 13.64s；全部原断言通过 |
| 受支持 Node v24.22.3 + clean venv：`node --test --test-reporter=spec tests/workflow-owner.test.js` | **0** | tests2/pass2/fail0/skipped0 |
| 受支持 Node v24.22.3 + clean venv：`node --test --test-reporter=spec tests/workflow.test.js` | **0** | tests9/pass9/fail0/skipped0；nested 12.5s 专项/normal suite 均过 |
| 受支持 Node + clean venv，**模拟 8.3 短 TMP/TEMP** `...\T35-LO~1`：owner test | **0** | 修复前同命令 exit1/精确 resolved outside；修复后 tests2/pass2/fail0，raw alias 拒绝断言仍过、canonical helper 与 probe 接受 |
| 同短路环境：`tests/workflow.test.js` | **0** | 9/9 pass；既有 `fx.cwd` canonical 夹具在新 helper 下亦正常 |
| 受支持 Node + clean venv，**模拟 junction TMP/TEMP** `t35-tmp-alias`：owner test | **0** | 修复前 exit1 parent reparse；修复后 tests2/pass2/fail0，raw junction 拒绝断言仍过、canonical helper/probe 接受 |

离线/静态：新增仅测试 JS 与既有报告追加；`node --check tests/workflow-fixture.js tests/workflow-owner.test.js` 通过。共享工作树（含 §8.4 其他成员改动/文档）运行 `node scripts/ci/verify.mjs --suite offline`：**exit0，passed 8 / failed 0 / warnings 1（node-policy 默认 Node24.12 诊断）/ skipped 0**；`static-js` 88、`static-python` 35、package-build **244 ZIP entries**、package-artifacts **243 tgz members**、reproducible sha 一致、`tests-core` 13、`tests-ci` 9。该计数含并发文件，不写成 t37 托管结果。**托管真实结果仍待 captain 推送最终 SHA 后 t37 重新 `workflow_dispatch native=true native_runner=hosted`；只有 t37 日志显示 npm 全过（预计当前总数 81、workflow-owner 2/2、workflow 9/9）、浏览器 23/23、TUI/Desktop PASS、offline 全过，才可关闭 native full/BASE-03/04。本报告不宣称 hosted native full 已通过。**

### 8.6 残余风险

1. 托管 TMP/TEMP 实际拼写仍未知是否 8.3、junction 或其他别名；canonical 父目录对这三种本机可模拟机制均有效，真实宿主验证仍靠 t37。若托管路径还含卷 GUID/重定向等其它最终路径差异，native 错误会保留原措辞，helper 以 `realpathSync.native` 取真实最终父路径应消除输出差异，但仍以日志为准。
2. 路径变体第二项只 Windows/NTFS 8.3 卷启用时运行；本机已确认 `T35-LO~1` 存在并测试；若未来 runner 关闭 8.3，GetShortPathName 返回同长路径会使该变体显式断言失败，提示改用 junction 变体或构造其他别名，不会静默跳过（Windows 上）。
3. `tests/fixture-model.js` 的并发修复不在 t35 commit；见 §8.4，最终推送需合并。
