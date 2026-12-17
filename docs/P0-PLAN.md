# ProofPR P0 执行计划（先验证，不写业务代码）

> 目标：用 3–5 天、每天 2–3 小时，回答“值不值得做、数据能不能合法用、问题是否真实存在”。
> 通过后才进入 P1；任何一项不通过，按本机文档 `D:/job-hunt-2026/28-面试项目价值评估与新选题调研.md` §5 切换备选，不回头硬做。

## 0. 今天就能开始的 30 分钟

- [ ] 在 `D:/proofpr` 确认本文件、`docs/DESIGN.md`、`docs/DATA_CARD.md` 已存在（已完成）。
- [ ] 运行 `python research/probe_sources.py`，确认 AIDev 许可/字段/数据服务可用（2026-12-17 已首次运行，结果见下）。
- [ ] 把 `docs/P0-PLAN.md` §4 的 PR-MCI 许可请求发出去（或先保存为草稿，今天内发）。
- [ ] 把 §3 的访谈邀请发给 3–5 位可能认识的开源维护者/使用 AI PR 的工程师。
- [ ] 在 `docs/DATA_CARD.md` 记录今天的核验结果；不要下载 6.7 GB/12.4 GB 的大表。

## 1. 五天的产出与分工

| 天 | 任务 | 产出（文件/结果） | 完成标准 |
| --- | --- | --- | --- |
| Day 1 | 数据许可与字段核验；发出 PR-MCI 许可请求；发访谈邀请 | `research/probe_sources.py` 运行记录；许可请求草稿/链接；访谈名单 | 知道哪些数据可用/不可用；至少发出 3 个访谈邀请 |
| Day 2 | AIDev 抽样脚本与 200–300 PR manifest | `data/sample_manifest.jsonl`（本地，不入库）；`research/sample_aidev.py`（P0 研究脚本） | 样本覆盖 6 agent、MIT/Apache-2.0、记录空 body 比例；脚本可重跑 |
| Day 3 | 复现 PR-MCI 启发式基线（若许可可用）；否则写自标注指南并标 20 条试标 | `research/baseline-pr-mci.md` 或 `docs/ANNOTATION-GUIDE.md` + 试标记录 | 能解释基线与论文差异；知道标注是否可行 |
| Day 4 | 3–5 位维护者/审阅者访谈（每人 20–30 分钟） | `research/interviews.md`（匿名摘要+原话） | 至少 3 位完成；记录“会看/愿意试用/最烦误报” |
| Day 5 | 汇总 P0 结论；更新 `docs/DESIGN.md`（v0.1）；写 1 页 demo 脚本；做通过/不通过决定 | `docs/P0-RESULT.md`；更新后的设计草稿 | 明确 PASS / FAIL；PASS 才进入 P1 |

## 2. P0 通过门槛（全部满足才进入 P1）

1. **数据合法**：至少 AIDev（CC-BY-4.0）+ 自标注路径可用；PR-MCI 要么许可确认，要么已放弃并改用自标注。不得把无许可数据打包进公开仓库。
2. **样本可复现**：200–300 个 PR 的 manifest 能从脚本重建；每个样本有 `sourceId/url/retrievedAt/license/commitSha（可得时）`。
3. **基线可解释**：复现论文启发式基线（Precision 0.742 / Recall 0.548 / F1 0.630）或写清为什么无法复现、我们的替代基线是什么。
4. **用户需求**：≥3 位受访者确认“最近被 PR 描述/文档误导过”或“愿意安装只读检查 Action 试用”；至少 1 位愿意看原型报告。
5. **范围可守住**：P1 只做 v0 声明核查，不把文档语义漂移/UI/多 Agent 塞进第一周。

**不通过时**：记录否证原话与数据，停止扩功能；按 28 号 §5 切换 C（前端 UI 质检）→ F（跨境合规）→ E（表格审计），或保留 Career Agent、不新增简历项目。

## 3. 维护者访谈脚本（20–30 分钟）

先说明：不是销售，是学生做开源工具前的需求验证；结果匿名；不会公开个人身份。

1. 你最近一次收到 AI Agent 写的 PR 是什么时候？描述和代码不一致的情况多吗？举一个例子。
2. 你会不会为了“只读、低误报、人工批准后才评论”的检查结果，给仓库装一个 GitHub Action？为什么？
3. 哪类误报最让你烦（例如：把正常重构标成问题、漏看测试、引用行号错）？你能接受每 PR 多少条误报？
4. 如果工具只能核查“PR 描述里的声明是否有代码证据”，不能覆盖风格/安全，你会用吗？
5. 文档漂移（README/API 文档与代码不一致）你更愿意让工具只提示，还是直接提草案补丁？
6. 还有什么场景比这个更值得做？如果这个工具不存在，你会用什么替代？

记录：`日期 / 角色（维护者/审阅者，匿名 ID）/ 原话摘要 / 是否愿意试用 / 最大顾虑`。不要记录真实姓名或私人联系方式到公开仓库。

## 4. PR-MCI 许可请求模板（发 issue 或邮件前先人工确认语气）

> Subject: Permission to use PR-MCI annotations for a small open-source benchmark
>
> Hi [author],
>
> I'm building a small open-source tool that checks whether AI-authored PR descriptions are supported by code evidence. I found your MSR'26 paper and the PR-MCI replication package. I couldn't find a license file in the repository, so I wanted to ask before using `data/` and the validation labels.
>
> Specifically, I'd like to (1) reproduce the heuristic baseline locally, and (2) use a small subset of the annotations to evaluate my tool. I would clearly cite the paper and repository, and if the annotations are not redistributable I'll only use them locally and publish aggregate numbers.
>
> Is that acceptable, or is there a preferred license/usage condition? Thank you!
> [name]

发送前确认作者联系方式；**等待回复期间只用 AIDev（CC-BY-4.0）做本地抽样和自标注，不下载/打包 PR-MCI 数据到公开目录。**

## 5. 本轮已核验（2026-12-17）

- `hao-li/AIDev`：`gated=false`、`license=cc-by-4.0`、v5 cutoff 2026-03-31；HF 数据集服务 `pull_request`/`repository` first-rows 可用。
- `gjz78910/PR-MCI`：GitHub API `license=null`，README 未声明许可；暂不使用其数据文件。
- 工作目录 `D:/proofpr` 已初始化，当前只有文档和 P0 研究脚本；无产品代码。
- 2026-12-17 后续：P1 确定性内核、P2 语义 verifier/评测框架、P3 报告页（`apps/web`）与 GitHub Action（`action.yml` + `.github/workflows/proofpr.yml`）已实现；P4 完成 3 个本地仓库试点、README 截图/90 秒演示、MIT LICENSE 与 `v0.1.0` 本地候选。`pnpm test` 290 passed、`pnpm eval` 8/8 状态匹配、`pnpm typecheck`、`pnpm build`、`pnpm build:web` 通过；详见 `docs/EVALUATION.md` §8–§9。P0 的数据许可与维护者访谈仍未完成，真实 hold-out 指标仍未验证；3–5 位外部反馈/真实采用与 GitHub 公开发布尚未完成，本仓库无 git remote，远端 CI 待推送后验证。
