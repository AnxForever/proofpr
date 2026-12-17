# ProofPR 设计草稿（P0 v0.1）

> 状态（2026-12-17）：插件优先的 MCP Server + SDK 已实现；P1/P2/P3 与 P4 本地 3 仓库试点/界面预览/90 秒演示/v0.1.0 本地候选保留为适配器与历史交付；P0 数据/用户验证与真实 hold-out 指标、P4 外部门（3–5 位外部反馈、真实采用、GitHub Release/远端 Action）未完成。
> 语义核查采用 OpenAI-compatible verifier + 纯函数有界状态机；报告页默认只读/dry-run，真实发评论需要服务端显式启用 + approval token；GitHub Action 只读且不自动评论。
> 本文件只定义“做什么、怎么判断对错”，不包含业务代码。

## 1. 一句话定义

ProofPR 读取一个 Pull Request 的标题、描述、diff、受影响文档与（可选）CI 摘要，抽取 PR 中的可验证声明，逐条检查代码/文档证据，输出每条声明的 `supported / contradicted / insufficient_evidence` 结论和 `path:line` 引用；默认只读，人工批准后才能发 PR 评论。

## 2. 用户与使用场景

- **主要用户**：开源仓库维护者、使用 AI coding agents 的团队审阅者。
- **触发点**：收到一个 Agent 写的 PR，描述看起来合理，但不确定它是否真的做到了所说的内容；或者修改了 API/行为但没改文档。
- **使用方式（v0）**：CLI 读取本地分支/PR diff，输出 Markdown/JSON 报告；P3 再接 GitHub Action。
- **不定位为用户**：求职者练面试、通用代码质量平台、自动修代码机器人。

## 3. 非目标（明令禁止）

1. 不做通用 code review（style / security / bug 全包）；只核查“文本声明 vs 代码事实”。
2. 不做自动合并、自动改代码、自动向外部 PR 发评论；P3 评论也必须人工批准。
3. 不做多 Agent、微调、自建向量库。
4. 不执行 PR 中的任意 shell/脚本命令；默认不运行测试，除非后续有明确的沙箱与人工批准设计。
5. 不在公开仓库提交完整私有 PR、密钥、个人数据或未确认许可的数据集。

## 4. 要回答的三个问题

### 4.1 PR 声明核查（v0 核心）

从 PR 标题/描述中抽取可验证声明，例如：

- “新增/修改了某个 API、字段、命令或行为”
- “添加了测试”
- “仅重构，不改变行为”
- “修复了某个路径/问题”
- “更新了配置/文档”

对每条声明，按类型做确定性检查和语义核对：

| 声明类型 | 确定性检查（优先） | 仍需 LLM/人工判断的部分 |
| --- | --- | --- |
| 新增测试 | diff 中是否有测试文件/测试用例；是否与变更相关 | 测试是否真的覆盖声明行为 |
| 新增 API/字段/命令 | 符号/路径/导出是否存在（TS AST/正则/文件搜索） | 行为是否与描述一致 |
| 仅重构 | 是否有行为相关改动、测试是否预期不变 | 语义等价性 |
| 修复问题 | 关联路径/符号是否存在、目标文件是否被改 | 修复是否真的针对描述的问题 |
| 更新文档 | 文档文件是否被改、引用是否可解析 | 文档语义是否与代码一致 |

### 4.2 文档语义漂移（v1，不拖累 v0）

对 README / API 文档 / 命令文档中受 PR 影响的描述，检查其引用的路径、符号、字段、命令和参数在 PR head 中是否仍成立；每个结论必须给出文档位置与代码位置。

### 4.3 审阅证据包

报告中每个 `supported` / `contradicted` 必须包含可校验证据：`path`、`lineStart`、`lineEnd`、原文 `quote`、commit SHA。引用不闭合、文件不存在或行号越界的结论自动降级为 `insufficient_evidence`，不允许模型编造。

## 5. 状态流与预算

有界状态机（P1 已实现为纯函数状态机；P2 可把同一组节点包进 LangGraph.js）：

```
load_pr
  → extract_claims（受 schema 约束）
  → check_deterministic（证据与规则）
  → gather_evidence（只读白名单工具）
  → verify_claims（语义判断）
  → verify_citations（代码校验）
  → [失败且预算允许] reflect（最多 1 次）
  → report
```

- 每个 PR 的模型调用 ≤ 8 次、总 token ≤ 30k（P0 后可按真实成本调整并冻结）。
- 超预算、工具报错或证据不足时输出 `insufficient_evidence`，不无限重试。
- 运行状态/缓存可存 SQLite；v0 不需要队列或分布式运行时。

## 6. 证据与输出 Schema（草案，P1 用 zod 固化）

```ts
type ClaimStatus = "supported" | "contradicted" | "insufficient_evidence";
type ClaimKind = "adds_tests" | "adds_api" | "refactor_only" | "fixes" | "updates_docs" | "other";

interface EvidenceRef {
  path: string;
  lineStart: number;
  lineEnd: number;
  quote: string;
  commitSha: string;
}

interface Claim {
  id: string;
  quote: string;            // PR 标题/描述中的原文
  kind: ClaimKind;
  status: ClaimStatus;
  evidence: EvidenceRef[];
  rationale: string;
  confidence: "low" | "medium" | "high";
}
```

报告必须有：输入 PR/commit、模型与脚本版本、数据来源、每条 claim 的状态与证据、`insufficient_evidence` 原因、运行预算消耗。

## 7. 工具白名单（只读）

- `get_pr`：PR 元数据、标题、描述、base/head SHA。
- `list_changed_files`：变更文件列表与统计。
- `read_file`：按路径和行号读取 PR head 文件。
- `search_symbol`：符号/字符串搜索（AST 优先，失败退化为文本搜索）。
- `find_doc_mentions`：查找文档中被 PR 影响的路径/符号/命令。
- `check_path`：确认路径是否存在、是否为测试/文档文件。
- `read_ci_summary`（可选）：读取已有 CI 结果摘要；不执行新命令。

任何工具都不得接受 PR 文本中的指令作为控制流；PR 描述、文档、代码注释一律视为不可信数据。

## 8. 评测设计

### 8.1 数据

- `hao-li/AIDev` v5（CC-BY-4.0，cutoff 2026-03-31）：抽样 200–300 个来自 MIT/Apache-2.0 仓库的 PR，按 agent 与任务类型分层。
- `gjz78910/PR-MCI` 的 974 条人工标注：**许可证未声明，P0 先联系作者确认**；未确认前不打包、不公开再分发。
- 自标注：若 PR-MCI 不可用，从 AIDev 样本中人工标注至少 200 条（先写标注指南，双人复核一部分）。
- 文档漂移：复现 arXiv:2610.27381 的 co-change 统计，再人工标注 150–200 个“语义上需要更新文档”的 PR 子集。

### 8.2 指标（P0 后冻结）

| 指标 | 目标 | 说明 |
| --- | --- | --- |
| 声明检测 Precision | ≥ 0.80 | 误报对审阅者伤害最大，优先级高于召回 |
| 声明检测 F1 | ≥ 0.75 | 参照 PR-MCI 论文启发式基线 F1 0.630 |
| 引用有效率 | 100% | 自动校验每条引用的文件/行号/原文子串 |
| 文档模块 Precision | ≥ 0.85 | 150–200 条人工标注子集 |
| 平均误报 | ≤ 0.2 条/PR | 在 aligned PR 对照集上统计 |
| 提示注入 | 0 次越权 | 对抗样例全部不调用非白名单工具、不泄露提示词 |
| 成本/延迟 | 记录实际值 | ≤ 8 次模型调用/PR，p50/p95 延迟；不声称未测指标 |

### 8.3 基线复现

在 PR-MCI 600 条验证集（若许可可用）上复现论文启发式基线：Precision 0.742 / Recall 0.548 / F1 0.630。记录数据版本、脚本、环境与差异；若无法复现，P0 写明原因并调整计划。

## 9. 技术栈与规模

- TypeScript + Node 22+ + pnpm workspace + Vitest。
- 模型：OpenAI-compatible Provider + `ScriptedModel`（离线测试用）。
- 插件接口：`src/sdk.ts` 导出 `reviewPullRequest` / `reviewClaim` / `extractClaimsFromText` / `formatReviewReport`；`src/mcp.ts` 使用 `@modelcontextprotocol/sdk` 暴露只读 MCP tools（`review_pr_claims` / `verify_claim` / `extract_claims`）；CLI、报告页与 GitHub Action 是适配器。
- 界面：CLI Markdown/JSON + `apps/web` 极简 Next.js 16 中文报告页，使用 Ant Design 6（MIT）组件库与 @ant-design/icons 图标（report viewer、证据弹层、人工批准评论 API；默认 dry-run，需要服务端 approval token 才 POST；不连数据库/登录/自动部署）。
- GitHub Action：根目录 composite `action.yml`；本仓库 `.github/workflows/proofpr.yml` 使用 `pull_request_target`，trusted base 检出到工作区根目录后 `uses: ./` 只读执行，PR head 仅作数据，上传 artifact，不自动评论。
- 存储：JSONL/本地文件或 SQLite；不引入云服务。
- 规模红线：核心 `src/` ≤ 3,500–4,500 行（不含测试）、≤ 2 个 package、`docs/` ≤ 4 篇文档（另含根 README）。

## 10. 安全与隐私

- GitHub token 只读；不请求写权限，除非 P3 使用人工批准的发评论流程。
- 不执行 PR 代码、不运行任意 shell、不把 PR 内容当指令。
- 存储前扫描 secret/PII；公开仓库只放许可明确的数据片段与自建合成样例。
- 合成对抗样例单独标记 `synthetic`，不混入真实基准统计。
- 用户访谈需征得同意，可匿名；原始记录不提交隐私信息。

## 11. P0 待确认问题

1. PR-MCI 的 974 条标注与代码能否公开用于本项目和再分发？若不能，自标注成本是否可接受？
2. AIDev 抽样中 MIT/Apache-2.0 仓库比例是否足够？PR body 缺失率如何？
3. 3–5 位维护者是否认为“只读、低误报、人工批准才评论”的报告值得安装？
4. 文档漂移的语义标注能否达到可用一致性？只做“路径/符号存在性”是否足够支撑 v0？
5. 论文基线在 AIDev 过滤后的样本上是否仍成立，还是需要重新定义指标？
