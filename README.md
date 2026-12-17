# ProofPR（暂名）

面向 AI 生成 Pull Request 的“声明 → 代码证据 → 文档影响”核查 Agent：合并前告诉审阅者，PR 描述与文档里的哪些话被代码支持、哪些被反驳、哪些证据不足，并给出可校验的 `path:line` 引用。

> **当前阶段（2026-12-17）：P1 确定性内核已实现（离线）；P0 的数据许可/用户访谈与 P2 的真实模型语义核查未完成。**
> 当前能力：读取本地 git PR diff → 启发式抽取声明 → 确定性检查 → 只读工具取证 → 引用闭合校验 → CLI JSON/Markdown 报告。当前不调用模型、不执行仓库代码、不发 PR 评论，也没有效果数字。

## 为什么做

- GitHub Octoverse 2026（2026-10-28）：2026 年 9 月超过 **40% 的 PR** 由 Agent 起草第一版（3 月为 17%），单月 1.1 亿个，约 87% 跨多文件。
- 文档漂移研究（arXiv:2610.27381，2026-10-19）：29,669 个 AI PR / 2,585 个仓库中，**63.2%** 改了代码但未同步文档。
- PR 描述-代码不一致研究（arXiv:2601.04886，MSR'26）：974 条人工标注中，高不一致 PR 的接受率为 **28.3% vs 80.0%**，合并耗时 **55.8h vs 16.0h**；45.4% 是“描述了但没实现”。
- Stack Overflow 2026 开发者调查：**93%** 的人需要来源引用才信任 AI 答案。

完整候选对比与依据见 `D:/job-hunt-2026/28-面试项目价值评估与新选题调研.md`。

## 现在该看什么

1. [P0 执行计划](docs/P0-PLAN.md) — 今天开始做什么、找谁、什么算通过。
2. [设计草稿](docs/DESIGN.md) — 范围、不做什么、证据模型、评测与安全边界。
3. [数据卡](docs/DATA_CARD.md) — 数据来源、许可现状、抽样与隐私规则。

## 快速开始

环境：Node 22+、pnpm、本地 git。

```bash
cd D:/proofpr
pnpm install
pnpm test        # 11 个测试文件 / 154 个测试
pnpm typecheck
pnpm build
pnpm proofpr review --repo <path> --base HEAD~1 --head HEAD --format markdown
```

- 省略 `--title` / `--body` 时，默认用 head commit 的 subject/body 作为本地 PR 文本。
- `--format json` 输出结构化报告；`--out <path>` 写入文件。
- P1 语义边界：`supported` / `contradicted` 必须有可校验的 `path:line + quote + commitSha`；`refactor_only`、`fixes`、`other` 等需要语义判断的声明，在未配置模型时输出 `insufficient_evidence` 并带原因。

## 项目边界（P0/P1 即冻结）

- **做**：PR 声明核查、文档语义漂移（v1）、只读证据报告、离线评测。
- **不做**：通用代码审查、安全扫描、自动合并、自动回复机器人、文档生成 SaaS。
- 默认只读；发评论或补丁必须人工批准；PR 文本和文档内容只当数据，不执行其中指令。
- 规模红线：核心 `src/` ≤ 3,500–4,500 行、≤ 2 个 package、≤ 4 篇文档。

## 本地资料

- 真实样例可来自 `D:/stylekit` 和 `D:/yamlresume` 的本机提交/PR（只取可公开内容）。
- 公开数据：`hao-li/AIDev`（CC-BY-4.0），人工标注复现包 `gjz78910/PR-MCI`（**许可未声明，待作者确认**）。
