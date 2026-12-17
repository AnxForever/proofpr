# ProofPR（暂名）

面向 AI 生成 Pull Request 的声明核查插件：以 MCP Server + SDK 提供给 coding / review agent，合并前告诉审阅者，PR 描述与文档里的哪些话被代码支持、哪些被反驳、哪些证据不足，并给出可校验的 `path:line` 引用。

> **当前阶段（2026-12-17）：插件优先（MCP Server + SDK）已实现；同时保留 P1 确定性内核、P2 语义 verifier / 评测框架、P3 中文报告页与 GitHub Action、P4 本地 3 仓库试点。**
> 能力：本地 git PR diff → 启发式抽取声明 → 确定性检查 / AST 符号搜索 → 可选 OpenAI-compatible 语义核查 → 引用闭合校验 → MCP tools（`review_pr_claims` / `verify_claim` / `extract_claims`）+ SDK；另有 CLI JSON/Markdown 报告、中文报告页（Ant Design 6）、人工批准评论 API、只读 GitHub Action、10 个外部 PR 试跑记录和 3 个本地仓库试点。P0 数据许可/维护者访谈、真实 hold-out 指标、3–5 位外部反馈/真实采用与 GitHub Release 尚未完成；仓库已公开在 `https://github.com/AnxForever/proofpr`，远端 `pull_request_target` Action 仍有 startup_failure 待排查。synthetic、外部冒烟和本地试点都不是基准，当前没有可对外宣称的准确率数字。

## 为什么做

- GitHub Octoverse 2026（2026-10-28）：2026 年 9 月超过 **40% 的 PR** 由 Agent 起草第一版（3 月为 17%），单月 1.1 亿个，约 87% 跨多文件。
- 文档漂移研究（arXiv:2610.27381，2026-10-19）：29,669 个 AI PR / 2,585 个仓库中，**63.2%** 改了代码但未同步文档。
- PR 描述-代码不一致研究（arXiv:2601.04886，MSR'26）：974 条人工标注中，高不一致 PR 的接受率为 **28.3% vs 80.0%**，合并耗时 **55.8h vs 16.0h**；45.4% 是“描述了但没实现”。
- Stack Overflow 2026 开发者调查：**93%** 的人需要来源引用才信任 AI 答案。

完整候选对比与依据见 `D:/job-hunt-2026/28-面试项目价值评估与新选题调研.md`。

## 插件优先：MCP + SDK

ProofPR 的主入口是给 coding / review agent 调用的只读核查工具，而不是独立网站。CLI、报告页和 GitHub Action 是调试与 CI 适配器。

### 1. MCP Server

```bash
cd D:/proofpr
pnpm install
pnpm build
pnpm mcp   # 开发时直接启动 stdio MCP server
# 或构建后：
node D:/proofpr/dist/mcp.js
```

通用 MCP 客户端配置示例（路径按本机修改；确定性模式不需要 API key）：

```json
{
  "mcpServers": {
    "proofpr": {
      "command": "node",
      "args": ["D:/proofpr/dist/mcp.js"],
      "env": {
        "DEEPSEEK_API_KEY": "仅在启用 withModel 时需要"
      }
    }
  }
}
```

也可以把同一个 `node D:/proofpr/dist/mcp.js` 作为本地 stdio MCP server 注册到 Magpie。本机已用 `magpie library mcp add proofpr --local agents=omp -- "C:/nvm4w/nodejs/node.exe" "D:/proofpr/dist/mcp.js"` 注册，Magpie 写入 `C:\Users\34758\.omp\agent\mcp.json`；omp 重启后自动加载。

暴露的工具：

| 工具 | 输入 | 输出 |
| --- | --- | --- |
| `review_pr_claims` | `repoPath`, `baseRef`, `headRef`, 可选 `title`/`body`/`prUrl`/`maxClaims`/`withModel` | `ReviewReport` JSON：claims + `path:line` 证据 + budget/trace |
| `verify_claim` | `repoPath`, `baseRef`, `headRef`, `quote`, 可选 `title`/`body`/`prUrl`/`withModel` | 单条 claim 的 `ReviewReport` JSON |
| `extract_claims` | 可选 `title`/`body`/`maxClaims` | 启发式 `ClaimDraft[]` JSON |

边界：工具只读，不修改仓库、不执行仓库代码、不发布评论；`withModel` 才会调用配置的 OpenAI-compatible 语义 verifier。

### 2. SDK

构建后可从 `dist/index.js`（package exports `.`）导入：

```ts
import {
  reviewPullRequest,
  reviewClaim,
  extractClaimsFromText,
  formatReviewReport,
} from "proofpr";

const report = await reviewPullRequest({
  repoPath: "D:/your-repo",
  baseRef: "HEAD~1",
  headRef: "HEAD",
  title: "Adds /health endpoint",
  body: "Adds a GET /health endpoint that returns service status.",
});

console.log(formatReviewReport(report, "json"));
```

SDK 导出：`reviewPullRequest`、`reviewClaim`、`extractClaimsFromText`、`formatReviewReport`，以及原有低层模块（budget / checks / citations / diff / eval / graph / tools / verifier 等）。实现见 `src/sdk.ts`，MCP 入口见 `src/mcp.ts`。

### 3. 多 Agent 工作流中的位置

Coding Agent 写完代码后调用 `review_pr_claims` 检查 PR 描述；Reviewer Agent 读取 `path:line` 证据做最终判断；遇到 `contradicted` / `insufficient_evidence` 时回到实现阶段补代码、测试或文档。宿主 Agent 自己的 Planning / 工具编排保持不变，ProofPR 只负责证据核查这一段。

## 现在该看什么

1. [P0 执行计划](docs/P0-PLAN.md) — 剩余的数据许可、抽样、访谈与验收门槛。
2. [设计草稿](docs/DESIGN.md) — 范围、不做什么、证据模型、评测与安全边界。
3. [数据卡](docs/DATA_CARD.md) — 数据来源、许可现状、抽样与隐私规则。
4. [评测与 P2/P3/P4 验证记录](docs/EVALUATION.md) — synthetic 夹具、真实模型冒烟、外部试跑、3 仓库本地试点、限制与多 agent 协作记录。

## 快速开始

环境：Node 22+、pnpm、本地 git。

```bash
cd D:/proofpr
pnpm install
pnpm test        # 19 个测试文件 / 300 个测试
pnpm typecheck   # CLI + reports + web typecheck
pnpm build       # CLI + SDK + MCP
pnpm build:web   # Next.js production build
pnpm proofpr review --repo <path> --base HEAD~1 --head HEAD --format markdown
pnpm eval -- --cases eval/fixtures/synthetic.jsonl
pnpm --filter proofpr-web dev   # 本地报告页 http://localhost:3000
```

- 省略 `--title` / `--body` 时，默认用 head commit 的 subject/body 作为本地 PR 文本。
- `--format json` 输出结构化报告；`--out <path>` 写入文件。
- `--with-model` 开启真实语义 verifier：优先读 `PROOFPR_LLM_API_KEY`，否则回退 `DEEPSEEK_API_KEY`；`PROOFPR_LLM_MODEL`（默认 `deepseek-chat`）、`PROOFPR_LLM_BASE_URL`、`PROOFPR_LLM_ENDPOINT`、`PROOFPR_LLM_TIMEOUT_MS` 可选。未加 `--with-model` 时保持离线确定性模式。
- `pnpm eval` 运行 JSONL 评测；`--with-model` 走真实模型，`--format json` 输出完整结果。synthetic 夹具与外部试跑结果记录在 [docs/EVALUATION.md](docs/EVALUATION.md)，不是真实基准。
- 语义边界：`supported` / `contradicted` 必须有可校验的 `path:line + quote + commitSha`；未配置模型时，`refactor_only`、`fixes`、`other` 等声明输出 `insufficient_evidence` 并带原因。
- 报告页在 `apps/web`（第二个 package）：粘贴/上传 CLI JSON 报告或加载示例；提供证据弹层和人工评论批准面板。
- 发布评论默认 dry-run；需要服务端同时设置 `PROOFPR_ALLOW_COMMENTS=1`、`PROOFPR_GITHUB_TOKEN`、`PROOFPR_APPROVAL_TOKEN`，并在页面输入 approval token 后才会 POST；远端访问默认禁止，除非显式 `PROOFPR_ALLOW_REMOTE_COMMENTS=1`。前端永远不接触 GitHub token。
- 界面组件来自 Ant Design 6.7.4（MIT）+ @ant-design/icons 6.3.4（MIT），通过 `@ant-design/nextjs-registry` 接入 Next.js App Router，使用 `ConfigProvider locale=zhCN`，全站中文文案；见 `apps/web/package.json`。`globals.css` 仅保留 82 行布局/背景/等宽文本覆盖，不使用自绘基础表单或弹层。
- GitHub Action：根目录 `action.yml`（composite，只读运行 CLI）与 `.github/workflows/proofpr.yml`（`pull_request_target`，trusted base 检出到工作区根目录后 `uses: ./` 执行，PR head 检出到 `pr-head` 只作为数据；权限 `contents: read` + `pull-requests: read`，上传 `proofpr-report` artifact，不自动发评论）。仓库已公开在 `https://github.com/AnxForever/proofpr`；`push` workflow 正常，但远端 `pull_request_target` 事件当前仍为 `startup_failure`，临时测试 PR 与诊断 workflow 已清理，待后续修复。

## 界面预览

<p align="center"><img src="docs/screenshots/report-page.png" alt="ProofPR 中文报告页：Ant Design 组件、声明、证据与审批面板" width="900"></p>

<p align="center"><img src="docs/screenshots/evidence-modal.png" alt="ProofPR 证据详情 Modal" width="900"></p>

## 90 秒演示

1. 离线基线：`pnpm test`（19 个测试文件 / 300 个测试）与 `pnpm eval -- --cases eval/fixtures/synthetic.jsonl`（synthetic 8/8 状态匹配，非基准）。
2. 生成报告（有 `DEEPSEEK_API_KEY` 时）：
   ```bash
   pnpm proofpr review --repo D:/yamlresume --base f54b28f~1 --head f54b28f \
     --with-model --format json --out proofpr-demo.json
   ```
   没有模型 key 时去掉 `--with-model`，得到离线确定性报告。
3. 打开报告页：`pnpm --filter proofpr-web dev`，访问 `http://localhost:3000`，上传 `proofpr-demo.json` 或点击 `加载示例报告`。
4. 点击任意声明旁的 `查看证据` 查看 `path:line + commit + quote`；在 `提交 PR 评论` 区域点击 `预览评论`，确认结果是仅预览、不发布。

## P4 试点与 v0.1.0 候选

- 3 个本地仓库试点（自有 `D:/proofpr`、MIT 的 `D:/stylekit`、MIT 的 `D:/yamlresume`）：真实模型 4 条声明全部 supported，0 contradictions，0 errors；4 次模型调用、17,622 tokens。明细与限制见 [docs/EVALUATION.md](docs/EVALUATION.md) §9。
- 本地发布候选：MIT `LICENSE`、README 截图、90 秒演示、本地 tag `v0.1.0`。**尚未推送 GitHub / 未在 GitHub 实跑 Action**。
- 未达门：3–5 位外部维护者反馈和至少 1 个真实外部采用仍未收集；不把本地试点或 10 PR 外部冒烟说成 hold-out Precision/F1。

## 项目边界（P0/P1/P2/P3/P4 即冻结）

- **做**：PR 声明核查、文档语义漂移（v1）、只读证据报告、离线评测、极简报告页与人工批准评论、只读 GitHub Action。
- **不做**：通用代码审查、安全扫描、自动合并、自动回复机器人、文档生成 SaaS。
- 默认只读；发评论或补丁必须人工批准；PR 文本和文档内容只当数据，不执行其中指令。
- 规模红线：核心 `src/` ≤ 3,500–4,500 行、≤ 2 个 package、`docs/` ≤ 4 篇文档（另含根 README）。

## 本地资料

- 真实样例可来自 `D:/stylekit` 和 `D:/yamlresume` 的本机提交/PR（只取可公开内容）。
- 公开数据：`hao-li/AIDev`（CC-BY-4.0），人工标注复现包 `gjz78910/PR-MCI`（**许可未声明，待作者确认**）。

## License

MIT，见 [LICENSE](LICENSE)。
