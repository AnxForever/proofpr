# ProofPR 评测与 P2/P3/P4 验证记录

> 日期：2026-12-17。工作目录：`D:/proofpr`。范围：P2 语义核查适配器与评测框架、P3 报告页/GitHub Action/外部 PR 试跑、P4 3 仓库本地试点与 v0.1.0 本地候选。
> **本文所有 synthetic 数字都是测试夹具结果，不是真实 hold-out 基准。** 真实 Precision/F1 评测需要先完成 P0 的 AIDev 抽样、PR-MCI 许可确认与人工标注；当前尚未完成。

## 1. 本轮实现（P2）

- `src/llm-verifier.ts`：`OpenAiCompatibleVerifier`，支持 OpenAI-compatible Chat Completions、JSON/围栏解析、zod 校验、`AbortController` 超时、API key 脱敏、环境变量工厂。
- `src/graph.ts`：接入真实 verifier；`ModelOutputError` 映射为 `invalid_model_output`；失败调用也计入调用次数与 token 预算，并写入 trace error。
- `src/cli.ts`：新增 `--with-model`（默认关闭，不配置时仍为离线确定性模式）。
- `src/eval.ts`、`src/eval-cli.ts`、`eval/fixtures/synthetic.jsonl`：离线 JSONL 评测框架、指标计算、合成夹具；`pnpm eval` 入口；`proofpr-eval` bin。
- 文档：`docs/DESIGN.md`、`README.md`、`docs/P0-PLAN.md` 与 `29-ProofPR-设计决策与面试掌握.md` 同步 P2 状态。

## 2. 自动化验证

执行时间：2026-12-17；环境：Windows、Node `v24.14.0`、pnpm `10.12.3`。

| 命令 | 结果 |
| --- | --- |
| `pnpm test` | **14 个测试文件 / 223 passed**，退出码 0 |
| `pnpm typecheck` | 退出码 0 |
| `pnpm build` | 退出码 0 |
| `node dist/cli.js --help` | 退出码 0 |
| `pnpm eval -- --cases eval/fixtures/synthetic.jsonl` | 退出码 0；见 §3 |
| `pnpm eval -- --cases eval/fixtures/synthetic.jsonl --with-model` | 退出码 0；见 §4 |
| `node dist/cli.js review --repo D:/yamlresume --base HEAD~1 --head HEAD --title "Fix local data restore lock check" --body "Fixes the database lock check in restore." --with-model --format json` | 退出码 0；见 §5 |

规模：`src/` 4,128 行（不含测试），`tests/` 4,010 行，14 个测试文件；1 个 package。核心 `src/` 在 3,500–4,500 行红线内。

## 3. 离线 synthetic 夹具评测（不是基准）

命令：`pnpm eval -- --cases eval/fixtures/synthetic.jsonl`（未配置语义模型，全部走确定性路径）。

| 指标 | 值 | 说明 |
| --- | ---: | --- |
| cases / expected / predicted | 8 / 8 / 8 | 全部 `source: "synthetic"` |
| statusAccuracy | 1.000（8/8） | 夹具期望状态全部匹配 |
| citationValidRate | 1.000（3/3） | 3 条 `supported` 均引用闭合 |
| insufficientRate | 0.625（5/8） | 无模型时语义类声明保持 `insufficient_evidence` |
| precision / recall / f1 | 0 / 0 / 0（tp=0 fp=0 fn=0） | 夹具没有 `contradicted` 期望标签，不能代表检测能力 |
| avgModelCalls | 0.00 | 离线确定性路径不调用模型 |

这组夹具只验证“管线 + 评测器 + 引用闭合”的离线行为；**不能**当作 PR-MCI 或 AIDev 的准确率结果。

## 4. 真实模型 on synthetic 夹具（适配器冒烟）

命令：`pnpm eval -- --cases eval/fixtures/synthetic.jsonl --with-model`。使用环境中的 `DEEPSEEK_API_KEY`，默认模型 `deepseek-chat`（不记录、不打印 key）。

| 指标 | 值 | 说明 |
| --- | ---: | --- |
| statusAccuracy | 0.500（4/8） | 4 条 semantic 声明与夹具的“P1 确定性期望”不一致 |
| citationValidRate | 1.000（7/7） | 模型返回的 `supported`/`contradicted` 引用均通过闭合校验 |
| avgModelCalls | 0.63 | 8 个 case 共 5 次模型调用 |
| avgTokensUsed | 603.9 | 8 个 case 合计约 4,831 tokens |

逐条差异（2026-12-17 本次运行）：

- `syn-adds-tests-without-test`：期望 `insufficient_evidence`，模型返回 `contradicted`（引用有效）。
- `syn-adds-api-missing-symbol`：期望 `insufficient_evidence`，模型返回 `contradicted`（引用有效）。
- `syn-updates-docs-without-docs`：期望 `insufficient_evidence`，模型返回 `contradicted`（引用有效）。
- `syn-fixes-claim`：期望 `insufficient_evidence`，模型返回 `supported`（引用有效）。

结论：适配器、预算、引用闭合都工作；但 synthetic 夹具的期望标签不代表语义真值，模型也倾向于把“diff 里没看到证据”判成 `contradicted`。真实模型评测必须用独立人工标注的 hold-out，并冻结标签规则；当前不能用这组结果声称 Precision/F1。下一步需要在 P0 标注中明确“缺失证据”与“反证”的边界，并据此调整 prompt/评测。

## 5. 真实本地仓库 CLI 冒烟

对 `D:/yamlresume` 的最后两个提交（`HEAD~1..HEAD`，只读 git 命令）运行 `--with-model`：

| 字段 | 值 |
| --- | --- |
| exit code | 0 |
| claims | 2 条 `supported`、0 `contradicted`、0 `insufficient_evidence` |
| 引用 | `packages/resume-agent-api/src/local-data.ts` 的多行引用（行 333–356 等）；通过引用闭合校验 |
| budget | modelCalls `2/8`，tokens `3,548/30,000`，reflections `0/1` |
| trace errors | 0 |

这是端到端烟雾测试：证明了真实模型请求、响应 schema、引用校验、预算和报告生成能串起来；**一个提交样本不是效果评测**。

## 6. 多 agent 协作记录（本次实际执行）

- **协调者（主 agent）**：先冻结共享契约（`VerificationChangedFile` 增加 `addedLines/removedLines` 摘录，提交 `894da1d`）；创建 Orca Run `run_6e1c2885c480`；把两个独立任务交给隔离 worktree；合并 Worker 分支；补充 `graph.ts`/`cli.ts`/`eval-cli.ts`/`index.ts`/package 集成；运行全量验证。
- **Implementer A（Orca worker, `omp`）**：`src/llm-verifier.ts` + 26 个离线测试；提交 `c144d26`。
- **Implementer B（Orca worker, `omp`）**：`src/eval.ts` + `tests/eval.test.ts` + `eval/fixtures/synthetic.jsonl`；提交 `93a91d1`。
- **Reviewer（独立只读 reviewer）**：发现 1 个 HIGH（prompt delimiter breakout）、3 个 MEDIUM（失败调用丢 token、输出 schema 缺跨字段校验、`proofpr-eval` 未接入 bin）、2 个 LOW（原型链参数、空白 commitSha）。没有 blocker。
- **Reviewer 发现修复**：把 LLM 相关 HIGH/MEDIUM/LOW 发回原 Worker A（不是协调者直接改其文件），Worker A 提交 `f4ff0aa`（prompt 改为 JSON 序列化 + 随机 nonce 边界、`ModelOutputError.tokensUsed`、跨字段校验、空白 commitSha、网络错误脱敏 + 新增测试）；协调者修复 `graph.ts` 预算记账、CLI 原型链参数和 `proofpr-eval` bin，并补充测试。

Reviewer 提出的 6 项均已处理；最终 `pnpm test` 从 194 增至 223 passed。

## 7. 未完成与门槛

- **P0 数据**：AIDev 200–300 个 MIT/Apache PR manifest、PR-MCI 许可确认、3–5 位维护者访谈仍未完成。
- **真实 hold-out**：尚未运行；Precision ≥0.80、F1 ≥0.75、平均误报 ≤0.2 条/PR 仍未验证；不得写进简历或对外宣称。
- **P4**：本地 3 仓库试点、README 截图/90 秒演示与 `v0.1.0` 本地候选已完成；3–5 位外部维护者反馈、真实外部采用、GitHub 公开发布和 Action 远端运行尚未完成（见 §9）。
- **文档计数**：核心 `docs/` 现有 4 篇（DESIGN、DATA_CARD、P0-PLAN、EVALUATION），根目录另有 README。

## 8. P3：报告页、GitHub Action 与外部 PR 试跑（2026-12-17）

### 8.1 实现与验证

- `apps/web`（第二个 workspace package，`proofpr-web`）：Next.js 16.5.2 App Router 中文报告页，UI 使用 Ant Design 6.7.4（MIT：Layout/Card/Statistic/Tag/Modal/Descriptions/Progress/Collapse/Form/Input/Upload 等）+ @ant-design/icons 6.3.4（MIT），通过 `@ant-design/nextjs-registry` 接入 App Router，`ConfigProvider locale=zhCN`；粘贴/上传 CLI JSON 报告或加载示例；claim 列表、证据 Modal、汇总/预算/可折叠轨迹；人工评论批准面板（复选框 + repo/PR 校验 + 预览/批准并发布）。
- `apps/web/lib/comment-service.ts` + `app/api/comment/route.ts`：默认 preview/dry-run；真实 POST 需要服务端 `PROOFPR_ALLOW_COMMENTS=1` + `PROOFPR_GITHUB_TOKEN` + `PROOFPR_APPROVAL_TOKEN`，并在请求头提供匹配的 `x-proofpr-approval`；默认仅允许 loopback Host（除非 `PROOFPR_ALLOW_REMOTE_COMMENTS=1`）；同源 Origin、JSON Content-Type、256 KiB 请求体上限；作者限定的分页 idempotency marker；65,000 字符评论上限；超时覆盖响应体读取；生成评论对不可信文本做 HTML/Markdown 转义与代码块保护。
- `action.yml` + `.github/workflows/proofpr.yml`：composite 只读 Action；workflow 使用 `pull_request_target`，base 代码检出到工作区根目录后 `uses: ./` 执行，PR head checkout 到 `pr-head` 仅作为数据（`persist-credentials: false`、`allow-unsafe-pr-checkout: true`，base commit 从 PR head 本地 fetch），权限仅 `contents: read` + `pull-requests: read`，上传 `proofpr-report` artifact，不自动评论，第三方 actions 固定到 commit SHA。
- `src/claims.ts`：外部试跑暴露的 `adds_api` 误报修复——必须出现 add-like 动词（含 `write`/`编写`/`完善`），不再把“changes output schema”等变化句误判为 `adds_api`。

本机最终验证（2026-12-17）：

- `pnpm test`：**17 个测试文件 / 290 passed**。
- `pnpm typecheck`：CLI 根项目 + `proofpr-web` typecheck 均 exit 0。
- `pnpm build`：exit 0；`NEXT_TELEMETRY_DISABLED=1 pnpm build:web`：exit 0（routes `/` static、`/api/comment` dynamic）。
- 浏览器冒烟（无头 Chrome + local `next start`）：加载 sample、点击 Preview comment（真实调用 `/api/comment` 返回 dry-run preview）、打开证据 Modal 均成功；截图已提交到 `docs/screenshots/report-page.png` 与 `docs/screenshots/evidence-modal.png`。
- YAML 解析：`action.yml`、`.github/workflows/proofpr.yml` 通过 PyYAML 解析。
- 链路限制：本仓库没有 git remote，因此 GitHub Action 的远端运行尚未在 GitHub 上验证，只做了本地文件/配置测试与 YAML 解析。

### 8.2 10 个外部公开 PR 试跑

来源（全部公开、许可证 MIT/Apache-2.0；通过 `gh api` 获取元数据，PR 内容只在本地临时目录处理，不提交完整内容）：

| Repo / PR | License | Deterministic (total/supported/insufficient) | Model (total/supported/insufficient) | Model calls / tokens |
| --- | --- | --- | --- | --- |
| neondatabase/mcp-server-neon#550 | MIT | 1/0/1 | 1/1/0 | 1 / 3,317 |
| neondatabase/mcp-server-neon#549 | MIT | 2/1/1 | 2/2/0 | 1 / 3,012 |
| honojs/hono#5758 | MIT | 3/1/2 | 3/3/0 | 2 / 2,601 |
| honojs/hono#5757 | MIT | 2/0/2 | 2/2/0 | 2 / 5,475 |
| openai/openai-node#3315 | Apache-2.0 | 2/1/1 | 2/1/1 | 2 / 7,561 |
| openai/openai-node#3313 | Apache-2.0 | 1/1/0 | 1/1/0 | 0 / 0 |
| colinhacks/zod#6836 | MIT | 0/0/0 | 0/0/0 | 0 / 0 |
| colinhacks/zod#6832 | MIT | 1/1/0 | 1/1/0 | 0 / 0 |
| sindresorhus/ky#874 | MIT | 0/0/0 | 0/0/0 | 0 / 0 |
| sindresorhus/ky#757 | MIT | 2/0/2 | 2/1/1 | 3 / 7,450 |

汇总（10 PR，20 次 CLI 运行，0 个错误）：

- Deterministic：14 claims = 5 supported / 0 contradicted / 9 insufficient；模型调用 0。
- 真实模型（`--with-model`，默认 `deepseek-chat`）：14 claims = 12 supported / 0 contradicted / 2 insufficient；11 次模型调用，29,416 tokens。
- 2 条模型 insufficient 均为 `citation_invalid`（`openai/openai-node#3315` claim-1、`sindresorhus/ky#757` claim-1），均被引用闭合校验降级；没有越权或报告崩溃。
- 第一次试跑（修复 heuristic 前）有 3 条 `adds_api` 误报（`mcp-server-neon#550` 2 条、`zod#6836` 1 条），修复后重跑从 17 claims 降为 14 claims。
- 限制：10 个普通 PR 不是人工标注 hold-out；没有期望标签，不能从这组数据计算 Precision/F1；`ky#874` 等因 PR 正文未命中启发式规则而得到 0 claims，这是召回缺口而非错误结论；真实模型只返回 2 条 insufficient，不做重复调参。

### 8.3 P3 多 agent 协作记录（默认工作流）

- **协议/契约冻结**：协调者先加 `pnpm-workspace.yaml`（提交 `aa3db4e`），再用 `git worktree add` 创建 `D:/proofpr-wt/p3-web` 与 `D:/proofpr-wt/p3-action`；没有启动 Orca 桌面进程。
- **Implementer workers（omp 原生 `implementer` 子代理）**：Web worker 实现 `apps/web/**` + web tests；Action worker 实现 `action.yml` + `.github/workflows/proofpr.yml` + action tests；两者独立 worktree、文件所有权不重叠；协调者复制集成并运行全量验证。
- **独立 Reviewer / Security（只读）**：发现 CSRF/直接请求风险、Host/Origin 校验、Markdown/HTML 注入与 marker spoofing、分页/幂等/超时/评论大小、fork checkout 失败、PR 代码执行风险、编码转义损坏代码、未认证发评论、私有仓 base fetch 等问题。
- **修复归属**：Web/Action 问题发回原 worker 在各自 worktree 修复，协调者只做集成与 Host-Origin 兼容修复；第二轮复查后继续修复认证 token、code span 转义、workflow checkout 和本地 base fetch。最终测试 290 passed；残留低风险：评论幂等跨进程并发窗口、GitHub App token 不支持 `/user`（fail-closed）、分页上限 1000 条、approval token 依赖 HTTPS 部署边界。
- **Orca/原生**：本次按用户要求改为 omp 原生多 agent + git worktree，无 Orca 运行时依赖；Magpie 继续管理 Skill/MCP。

## 9. P4：3 仓库本地试点与 v0.1.0 本地候选（2026-12-17）

### 9.1 范围与事实边界

- 本轮完成：3 个本地仓库试点、README 界面截图、90 秒演示、MIT `LICENSE`、评测记录、本地 `v0.1.0` 候选。
- **未完成**：3–5 位外部维护者反馈、至少 1 个真实外部采用、GitHub 公开仓库/Release、远端 GitHub Action 实跑。因此 P4 外部门未关闭，不宣称 P4 全部达标。
- 试点只取本地仓库已提交 diff；完整源码和 PR 全文不入库；原始试点输出保存在 `D:/job-hunt-2026/tmp/p4-pilot/`（本地不提交）。

### 9.2 试点仓库与结果

命令模板：

```bash
pnpm proofpr review --repo <repo> --base <base> --head <head> --with-model \
  --format json --out <report.json>
```

`D:/stylekit` 工作区存在未提交修改；试点只评估已提交范围 `460f1691~1..460f1691`，未包含脏工作区。`D:/yamlresume` 工作区干净；`D:/proofpr` 在试点时仅有未跟踪 `.spec-workflow/`（P4 文档/License/截图改动在试点之后提交）。`D:/stylekit` 与 `D:/yamlresume` 的 LICENSE 均为 MIT；`D:/proofpr` 在 P4 新增 MIT LICENSE。

| 仓库（自有/本地） | 试点范围 | 确定性 total / supported / insufficient | 真实模型 total / supported / insufficient | Model calls / tokens / reflections |
| --- | --- | --- | --- | --- |
| `D:/proofpr` | `71d1855~1..71d1855`（Mantine UI） | 2 / 1 / 1 | 2 / 2 / 0 | 2 / 11,077 / 1 |
| `D:/stylekit`（MIT） | `460f1691~1..460f1691`（SEO metadata） | 1 / 0 / 1 | 1 / 1 / 0 | 1 / 4,765 / 0 |
| `D:/yamlresume`（MIT） | `f54b28f~1..f54b28f`（local-data restore lock） | 1 / 0 / 1 | 1 / 1 / 0 | 1 / 1,780 / 0 |
| 合计 | 3 repos | 4 / 1 / 3 | 4 / 4 / 0 | 4 / 17,622 / 1 |

- 确定性模式均无模型调用；`fixes` / `other` 在离线模式因 `requires_semantic_review` 输出 insufficient，符合设计边界。
- 真实模型 4 条声明全部 supported，0 contradicted，0 insufficient，0 errors；未超出每次 8 calls / 30,000 tokens / 1 reflection 的预算。
- `D:/proofpr` 试点使用了按提交内容改写的 PR 文本：标题 `Add Mantine UI to the report page`，正文 `Add Mantine 9 Card, Badge, Modal, and Blockquote components... Update the report page styling and comment approval panel. Keep the dry-run comment behavior unchanged.`；直接使用默认 commit body（`Use/Replace/Keep`）会得到 `0 claims`（`no_claims_extracted`），因为未命中启发式动作词。这是已知召回限制：PR 文本需要明确动作词；P4 未修改 P1 启发式。
- 与 P3 的 10 个公开 PR 试跑（5 个外部 MIT/Apache-2.0 仓库）合计：外部试跑模型 14 claims = 12 supported / 2 insufficient / 0 contradicted；本轮 3 仓库试点 4 claims = 4 supported。两组均为冒烟/试点，**不是人工标注 hold-out，不能据此计算 Precision/F1**。
- 模型输出非确定性：同一 `D:/yamlresume` 范围在 README 90 秒演示命令复跑得到 1 insufficient（1 call / 1,647 tokens），与试点记录的 1 supported 不同；说明单次模型结果不能作为稳定基准。

### 9.3 交付物与本地发布候选

- README 新增界面预览（`docs/screenshots/report-page.png`、`docs/screenshots/evidence-modal.png`）、90 秒演示、P4 试点摘要和 MIT License 链接。
- 新增根目录 `LICENSE`（MIT，Copyright 2026 AnxForever）。
- 本地候选 tag：`v0.1.0`（仅本地；尚未推送 GitHub，等待 remote 配置与人工发布确认）。
- 前端后续按用户反馈从 Mantine 改为 Ant Design，并完成中文界面；§9 的试点数据仍对应当时 `71d1855` 的 Mantine 版本，属于历史记录。
- 90 秒演示命令写入 README；离线基线 `pnpm eval -- --cases eval/fixtures/synthetic.jsonl`：`statusAccuracy=1.000`、8/8 状态匹配、`citationValidRate=1.000`（3/3）、`avgFalsePositivesPerCase=0.000`、`avgModelCalls=0.00`（synthetic 夹具，不是基准）。

### 9.4 未关闭的 P4 门槛

- 3–5 位外部维护者/审阅者反馈：尚未收集；不得用内部 reviewer 结论冒充外部反馈。
- 至少 1 个真实外部采用/明确改进：P3 外部 PR 试跑已驱动 `adds_api` 误报修复（见 §8.2）；但“外部维护者采用本工具”尚无证据。
- GitHub 公开仓库 / Release / Action 远端运行：当前无 git remote，未发布、未实跑。

### 9.5 本轮验证（最终命令在同一次收口运行）

- `pnpm test`：17 个测试文件 / 290 passed。
- `pnpm eval -- --cases eval/fixtures/synthetic.jsonl`：exit 0；8/8 状态匹配。
- `pnpm typecheck`、`pnpm build`、`NEXT_TELEMETRY_DISABLED=1 pnpm build:web`：通过。
- 无头 Chrome：加载 sample、Preview dry-run、证据 Modal 均成功；截图见 `docs/screenshots/`。

## 10. 插件优先：MCP Server + SDK（2026-12-17）

### 10.1 实现

- `src/sdk.ts`：新增高层 SDK `reviewPullRequest`、`reviewClaim`、`extractClaimsFromText`、`formatReviewReport`；复用 `LocalGitBackend` / `ReadOnlyTools` / `runReview`，no-write、无评论；`withModel` 才读取 `PROOFPR_LLM_API_KEY` / `DEEPSEEK_API_KEY`。
- `src/mcp.ts`：官方 `@modelcontextprotocol/sdk@1.32.2` 的 `McpServer` + `StdioServerTransport`；注册只读工具 `review_pr_claims`、`verify_claim`、`extract_claims`，带 `readOnlyHint`、`destructiveHint: false`；参数用 zod 校验，错误作为 `isError` 工具结果返回；`package.json` 增加 `proofpr-mcp` bin、SDK `main/types/exports` 与 `pnpm mcp`。
- `src/index.ts`：导出 `./sdk.js`；构建产物 `dist/index.js`、`dist/index.d.ts`、`dist/mcp.js`。
- 工作流：README 改为插件优先；`C:\Users\34758\.omp\agent\AGENTS.md` 增加“插件优先与证据门（ProofPR）”，修正 Orca 残留为原生 omp + `write agent://<id>` / task；`verifier.md` 增加文档/PR 声明核查规则。
- `tests/sdk.test.ts`：5 个测试（reviewPullRequest、reviewClaim、extractClaimsFromText、错误边界、格式化）；`tests/mcp.test.ts`：5 个测试（InMemoryTransport 列出只读工具、extract、review、verify、安全错误返回）。

### 10.2 验证

- `pnpm test`：19 个测试文件 / **300 passed**。
- `pnpm typecheck`：根项目 + web 均 exit 0。
- `pnpm build`：exit 0；`dist/index.js` 的 4 个 SDK 导出均为 function。
- `pnpm eval -- --cases eval/fixtures/synthetic.jsonl`：exit 0，8/8 状态匹配，引用 3/3。
- 实际 stdio 冒烟（`@modelcontextprotocol/sdk` 的 `StdioClientTransport` 启动 `dist/mcp.js`）：`listTools` 返回 `extract_claims`、`review_pr_claims`、`verify_claim`；`extract_claims` 返回 2 条 JSON ClaimDraft，`isError=false`。
- Magpie 注册：`magpie library mcp add proofpr --local agents=omp -- "C:/nvm4w/nodejs/node.exe" "D:/proofpr/dist/mcp.js"` 返回 `✓ written into omp`；`C:\Users\34758\.omp\agent\mcp.json` 包含 `proofpr`（command/args/env 已核对）。
- omp 挂载实测：`o2ctl mcp mount proofpr ...` 后 `o2ctl mcp status proofpr` 显示 `connected`、3 个工具（`mcp__proofpr_extract_claims` / `mcp__proofpr_review_pr_claims` / `mcp__proofpr_verify_claim`）；实际调用 `review_pr_claims`（`D:/proofpr` 的 `5c3670f~1..5c3670f`）得到 summary `2 total / 1 supported / 1 insufficient`、预算 0 模型调用；`verify_claim`（quote `Updates README and design docs.`）得到 1 supported + `README.md:3` 证据。

### 10.3 限制与后续

- MCP 当前使用 `@modelcontextprotocol/sdk` 1.x 维护线（MCP 2025-11-25 规范）；升到 v2（`@modelcontextprotocol/server`）作为后续兼容性任务。
- MCP server 已在 Magpie 注册（`proofpr`，`--local`，agents=omp），并写入 `C:\Users\34758\.omp\agent\mcp.json`；当前 omp 会话已手动挂载验证 connected/3 tools，重启 omp 后会按 Magpie 配置自动加载。
- 外部反馈、真实采用与 GitHub Release 仍未完成；远端 Action `pull_request_target` 仍有 `startup_failure`（`push` 事件正常），临时验证 PR 和诊断 workflow 已关闭/清理。
