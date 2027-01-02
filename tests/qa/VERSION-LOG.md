# dsh-icode 版本测试与功能验收台账

本文件记录每个版本的实际自动化测试与真实生态功能验收结果、发现的回归问题及本地报告目录（报告产物默认输出至 `.local/test-env/reports/`，不纳入 Git）。每次有新版本/新提交时按时间倒序追加。

## 汇总一览

| 日期 | 插件版本 | Git 提交 | DSH / iCode | offline | unit | accept / 新架构全维验收 | package | 总结论 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2027-01-02 | `0.3.3` (`v2`) | `8a18425` | `0.4.0-rc.2` / `0.43.0` | **PASS (12/12)** | **130/130 真实全过** (+2 Linux 门禁 + 2 Win 跳过) | **`accept-new-arch` 15/15 满绿 PASS（0 失败，0 `pageerror`）**：CSS 314 `--dsw-*`/0 违规、4 视口（含 820px Buddy 避让）零溢出碰撞、皮肤中心 `blue-fantasy`/`warm-amber-qa` 深浅换肤统一、Hero+顶栏胶囊同步、未绑定 DSH 态 10/10 面板全通（`DSH · 26 个工具` + `Hooks` + ZIP）、4 跳上下文交接、5 大生态含蜂群零脑裂全通 | **PASS**（v2 零 `node_modules` ZIP 实装烟测） | **全门禁、打包、功能、设计与换肤统一 100% 满绿放行** |
| 2027-01-02 | `0.3.3` (`t3/refactor-review-implementation`) | `9ad712a-dirty` | `0.4.0-rc.2` / `0.43.0` | FAIL (10/12：`static-repo`/`tests-ci` `cordis.patch.yml` `!!js`) | **150/150 真实全过**（含 `refactor-regressions` 21/21、`native-bridge` 10/10） | **`accept-new-arch` 13/15 PASS（0 `pageerror`）**：功能与蜂群全通；2 项失败在顶栏碰撞（`P1-02`）与未绑定 DSH 态开 `DSH 工具` 报红错（`P3-04`） | **PASS**（`v2-native` ZIP 344 条目烟测） | **重构功能与单测零回归；已回传 P0/P1 修复清单** |
| 2027-01-02 | `0.3.3` (`v2`) | `041d26c` | `0.4.0-rc.2` / `0.43.0` | **PASS (12/12)** | **130/130 真实全过** (+2 Linux 门禁 + 2 Win 跳过) | **`accept-new-arch` 13/15 PASS**：仅剩 2 处微瑕（`P3-04` DSH 态 `Hooks`、`P1-02` 820px Buddy 45px²） | **PASS**（v2 零 `node_modules` ZIP） | **已在 `8a18425` 闭环至 15/15 满绿** |
| 2027-01-02 | `0.3.3` (`v2`) | `9ad712a` | `0.4.0-rc.2` / `0.43.0` | FAIL (4/12) | 122/133（7 真实失败） | `accept-new-arch` 10/15 PASS（检出工作流报错 + 27 CSS / 22 换肤 / 23 布局缺陷） | FAIL（缺 `ws`） | **已在 `041d26c` 全面整改** |
| 2027-01-02 | `0.3.0` (`t3/fix-shadow-agent-tool-errors`) | `cab1280-dirty` | `0.4.0-rc.2` / `0.43.0` | 5/9 | 116/129 (`native-bridge` 7/7) | `NA-01~07` 7/7 PASS；`accept-new-arch` 10/15 PASS（功能 10/10 全通，设计/换肤检出 5 类缺陷） | FAIL | **新架构首轮功能验证通过** |
| 2027-01-02 | `0.3.2` (`t3/refactor-review-implementation` 经典架构) | `0d0f7d0` | `0.4.0-rc.2` / `0.43.0` | **PASS (9/9)** | **129/129 真实全过** | `FA-01~08` 8/8 PASS；`UJ-01~09` 9/9 PASS；`SW-01~08` 蜂群 7/8（iframe 无卡+影子脑裂） | **PASS** | **经典架构三大生态全绿；蜂群受限于 iframe** |
| 2027-01-02 | `0.3.0` | `cab1280` | `0.4.0-rc.2` / `0.43.0` | **PASS (9/9)** | FAIL (115/121) | `FA-01~08` 7/8（定位 `sidebarJoin` POSIX 路径问题）；`browser all` 20/23 | **PASS** | **已定位并修复** |
| 2027-01-02 | `0.3.0` | `be1e900` | `0.4.0-rc.2` / `0.43.0` | **PASS (9/9)** | FAIL (113/118) | — | — | **初始基线** |
