# ProofPR 评测与 P2 验证记录

> 日期：2026-12-17。工作目录：`D:/proofpr`。范围：P2 语义核查适配器、评测框架与多 agent 协作结果。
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
- **P3/P4**：GitHub Action、Next.js 报告页、外部 PR 试跑、3 个仓库试点、公开 v0.1.0 尚未开始。
- **文档计数**：核心 `docs/` 现有 4 篇（DESIGN、DATA_CARD、P0-PLAN、EVALUATION），根目录另有 README。
