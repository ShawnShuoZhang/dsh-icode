# 上游分叉基线（FORK）

本文记录 `dsh-icode` 从 GitCode 上游带到 GitHub 分叉仓库的基线事实、远端配置与后续同步策略。基线日期为 2026-12-31（Asia/Shanghai）。

本阶段只建立仓库基线并新增本文档；没有修改 `src/`、`backend/`、`scripts/`、`tests/`、`package.json`、`.github/` 等业务或工程配置，也没有发布 GitHub Release。

## 1. 上游来源与提交

| 项目 | 事实 |
| --- | --- |
| 上游仓库 | <https://gitcode.com/DawningW/dsh-icode> |
| 上游 Git 地址 | <https://gitcode.com/DawningW/dsh-icode.git> |
| 上游分支 | `main` |
| 上游 HEAD | `c1e56ad9e8a425064f017028a08cf1bb07862b06` |
| HEAD 提交 | `接入 DSH Desktop`，2026-12-31 14:55:07 +0800 |
| 历史深度 | 完整（`git rev-parse --is-shallow-repository` 为 `false`，非浅克隆） |
| 提交数量 | 2 |

完整历史由旧到新：

1. `cbad8a02b7ae950eff568e1c160a1c11a1a66427` — 2026-12-31 14:04:59 +0800 — `接入双后端`
2. `c1e56ad9e8a425064f017028a08cf1bb07862b06` — 2026-12-31 14:55:07 +0800 — `接入 DSH Desktop`

上游历史没有被改写、重排或压缩。首次推送时，fork 的 `main` 与上游 `main` 指向同一个提交对象；HEAD 树对象为 `d20f58fdcaa3d64d29e7da1cf3863e66e493b322`。

## 2. 分叉仓库

| 项目 | 事实 |
| --- | --- |
| GitHub 仓库 | <https://github.com/ShawnShuoZhang/dsh-icode> |
| HTTPS 克隆地址 | <https://github.com/ShawnShuoZhang/dsh-icode.git> |
| 仓库 ID | `1519424087` |
| 可见性 | public |
| 创建方式 | 2026-12-31T12:05:39Z 通过 GitHub REST API 在 `ShawnShuoZhang` 账户下创建（此前该仓库不存在），随后推送上游 `main` |
| 默认分支 | `main` |
| 首次推送后的 `main` | `c1e56ad9e8a425064f017028a08cf1bb07862b06` |

GitHub fork 关系以服务端返回为准：`GET /repos/ShawnShuoZhang/dsh-icode` 返回 `"fork": false`、`"parent": null`、`"source": null`。原因是上游托管在 GitCode，而 GitHub 只为托管在 GitHub 上的父仓库建立原生 fork 网络；`GET /repos/DawningW/dsh-icode` 返回 404，GitHub 仓库搜索也没有该上游。因此本仓库是 GitHub 上由 `ShawnShuoZhang` 拥有的独立仓库，通过完整拉取并推送上游历史作为手工分叉承载，不能声称具有 GitHub 原生 fork 的 `parent`。这一状态是服务端事实，不应被隐去。

仓库元数据（设置后经 API 读回）：

- 简介：`dsh-icode 兼容性分叉：以真实 iCode 与 DeepSeek Harness (DSH) 安装为基准，构建可验证的全能力兼容矩阵与发布工程`
- 主页：<https://gitcode.com/DawningW/dsh-icode>
- 主题：`dsh`、`icode`、`deepseek-harness`、`compatibility`、`fork`

## 3. 本地远端与传输

| 远端名 | 地址 | 用途 |
| --- | --- | --- |
| `origin` | <https://github.com/ShawnShuoZhang/dsh-icode.git> | fork：接收推送、作为后续 GitHub 侧工作基线 |
| `upstream` | <https://gitcode.com/DawningW/dsh-icode.git> | 上游只读参照：仅 fetch，不推送、不改写 |

本地 `main` 跟踪 `origin/main`；上游参照为 `upstream/main`。两个 URL 均为不含凭据的纯 HTTPS 地址。

传输诊断与处理（不含任何凭据值）：

- 环境未设置 `HTTP_PROXY`/`HTTPS_PROXY`，Git 起初也不走代理；TLS 证书本身正常。
- Windows 系统代理已启用并指向 `127.0.0.1:7890`；经该代理访问 GitHub 与 git-upload-pack 正常。直连 `github.com` 较慢且间歇超时，直连 `api.github.com` 可用。
- 认证使用操作系统已有的 GitHub 凭据存储；没有把任何 token、密码或凭据写入仓库工作树、提交或本文档。
- 仅在版本库本地 `.git/config` 设置了 `http.proxy` 与 `https.proxy` 指向该代理，便于后续 fetch/push；它是本机设置，不随提交分发。
- 根目录的 `.agent-teams/` 属团队运行状态，不是上游项目内容；仅在本机 `.git/info/exclude` 中忽略，未修改上游 `.gitignore`，也未提交该目录。

## 4. 首次推送验证

在空仓库上执行 `git push -u origin main`（经代理、非交互凭据）：

- 退出码 `0`，耗时约 46 秒；
- 输出包含 `* [new branch] main -> main` 与 `branch 'main' set up to track 'origin/main'`；
- 推送后本地 `HEAD`、`origin/main`、上游 `upstream/main` 均为 `c1e56ad9e8a425064f017028a08cf1bb07862b06`；
- `git ls-remote upstream refs/heads/main` 与 `git ls-remote origin refs/heads/main` 均返回 `c1e56ad9e8a425064f017028a08cf1bb07862b06`；
- `git ls-remote --symref origin HEAD` 返回 `ref: refs/heads/main HEAD`，且 `HEAD` 为 `c1e56ad9e8a425064f017028a08cf1bb07862b06`；
- GitHub API `GET /repos/ShawnShuoZhang/dsh-icode/branches/main` 返回名称 `main`、提交 `c1e56ad9e8a425064f017028a08cf1bb07862b06`；
- GitHub API 返回该提交信息为上游的 `接入 DSH Desktop`，提交者为 `DawningW`，提交时间与上游一致。

因此首次推送是把上游 `main` 的原提交对象原样送达 fork，而非重新初始化、仅复制文件或改写历史。

## 5. 基线文档提交

首次推送验证后，为了让本阶段的工作区保持干净且把基线写入仓库，在 fork 的 `main` 之上仅新增 `docs/compat/FORK.md` 并推送到 `origin/main`。该文档提交不修改任何上游文件或业务代码，其父提交是上游 HEAD `c1e56ad9e8a425064f017028a08cf1bb07862b06`。因此：

- 上游 `main` 仍为 `c1e56ad9e8a425064f017028a08cf1bb07862b06`；
- fork `main` 是上游 HEAD 加上一个仅含本文件的文档提交；
- 当前 fork `main` 的精确 SHA 以 `git rev-parse HEAD`、`git ls-remote origin refs/heads/main` 或 GitHub API 返回为准。

## 6. 后续 upstream 同步策略

1. 把 `upstream` 视为只读的上游事实来源，始终不向 GitCode 推送，不执行会改动上游历史的操作。
2. 同步前先 `git fetch upstream --prune`，比较 `upstream/main`、`origin/main` 与本地 `main`，并保留 `git log --oneline` 证据。无新提交时不做无意义合并。
3. 若 fork `main` 仍只比上游多本文档这类 fork 自有提交，可将其 rebase 到新的 `upstream/main` 之上，再用 `git push --force-with-lease` 更新 `origin/main`。这只会重写 fork 自己的文档提交，不改变上游提交；如上游已收录同一文档造成冲突，则以新提交补齐差异而不是强行覆盖。
4. 一旦 `main` 开始承载团队的兼容性实现，不默认 rebase 或强推共享 `main`。若本地 `main` 是上游 `main` 的祖先，可 fast-forward 后正常推送；否则合并 `upstream/main`（或在同步分支上合并、经审查与回归测试后推送到 `origin/main`），保留上游历史与合并证据。
5. 无论采用哪种方式，都先运行相关回归测试，再推送 `origin`；严禁向 `upstream` 推送，也不把上游历史改写为团队提交。

## 7. GitHub 默认分支状态

- 创建时 GitHub API 返回 `default_branch: "main"`；首次推送前仓库为空，没有其它分支，也没有用无关历史初始化。
- 首次推送后 `refs/heads/main` 存在且指向 `c1e56ad9e8a425064f017028a08cf1bb07862b06`；GitHub API 与 `git ls-remote --symref origin HEAD` 均确认默认分支及 HEAD 为 `main`。
- 默认分支在检查时未被保护（`protected: false`），仓库为 public，团队可继续在其上迭代。
- 推送文档提交后，GitHub API 的 `default_branch` 仍为 `main`；`origin/main` 指向该文档提交，与本地 `main` 一致。

## 8. 复核命令

以下命令只读取本地或公开服务端事实，不需要也不应输出任何凭据：

```bash
git status --porcelain
git remote -v
git rev-parse HEAD
git ls-remote origin refs/heads/main
git ls-remote upstream refs/heads/main
curl -sS https://api.github.com/repos/ShawnShuoZhang/dsh-icode
curl -sS https://api.github.com/repos/ShawnShuoZhang/dsh-icode/branches/main
```

期望：工作区干净；`origin/main` 与本地 `main` 相同；上游 `main` 保持 `c1e56ad9e8a425064f017028a08cf1bb07862b06`；GitHub API 返回 `full_name: ShawnShuoZhang/dsh-icode`、`default_branch: main`、`fork: false`、`parent: null`、`source: null`，以及上述简介、主页与主题。

## 9. 原作者协作者权限

- 上游作者 DawningW 在本仓库对应的 GitHub 账户为 `DawningW`（GitHub user id `17512870`；通过 `/users/DawningW` 查询确认）。原项目属于该账户。
- 2026-12-31 由仓库所有者 `ShawnShuoZhang` 通过 GitHub REST API 向该账户发出协作者邀请（invitation id `355499643`），授予该个人仓库可授予的最高协作者角色 `write`（即 `push` 权限，可推送代码、管理拉取请求与议题等），邀请当前为待接受状态。邀请由系统用户名解析到 user id，未泄露或写入任何凭据。
- GitHub 对个人账户拥有的仓库只允许协作者角色 `read` / `write`；尝试授予 `admin` 或 `maintain` 均被服务端返回 422 `Cannot assign ... permission`。因此“全部仓库管理权”无法以 `ShawnShuoZhang/dsh-icode` 的协作者角色实现；若要给原作者 admin，需要把仓库转入原作者账户或具备管理角色的组织后再授予。当前未擅自转移仓库所有权，fork 地址与团队计划的 `origin` 保持不变。
- 验收方式：原作者接受邀请后，仓库所有者可在 GitHub 的 Collaborators 页面或 `GET /repos/ShawnShuoZhang/dsh-icode/collaborators/DawningW/permission` 确认权限为 `write`；若将来转移所有权或转入组织，应同步更新本文件与所有协作者说明。
