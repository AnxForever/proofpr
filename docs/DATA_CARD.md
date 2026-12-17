# ProofPR 数据卡（P0 草稿）

> 更新：2026-12-17。状态：P0 数据核查中；未下载完整数据集，未做效果评测。
> 原则：来源广泛但可追溯；许可不明不使用、不公开再分发；公开仓库只放有权使用的片段。

## 1. 已核验的数据源

| 来源 | 核验结果（2026-12-17） | 用途 | 许可/限制 |
| --- | --- | --- | --- |
| [hao-li/AIDev](https://huggingface.co/datasets/hao-li/AIDev) | v5（AIDev-7.6M，cutoff 2026-03-31）：7,685,281 PRs / 961,168 repos / 6 个 agent；`gated=false`；HF API `lastModified=2026-10-21`；`license=cc-by-4.0` | 抽 200–300 个 PR；按 agent、仓库许可、任务类型分层 | CC-BY-4.0；需标注来源；不批量存完整私有/受限内容 |
| [gjz78910/PR-MCI](https://github.com/gjz78910/PR-MCI) | 23,247 PR 分析复现包；README 说明 `data/` 有人工标注（600 validation + 432 taxonomy）；GitHub API `license=null`，README 未写许可 | 对齐标签、复现基线、误差分析 | **许可未声明**：先联系作者确认；未确认前只在本地研究使用，不打包、不公开再分发 |
| 自有仓库样例：`D:/stylekit`、`D:/yamlresume` | 本机 git 仓库可用；含真实提交历史与 PR 风格文本 | 端到端演示、对抗样例、真实 diff | 只取可公开内容；不提交私人数据/密钥 |
| 合成对抗样例 | 自建脚本生成（P1） | 提示注入、伪造引用、空 PR 等安全回归 | 标记 `synthetic`，不混入真实统计 |

### AIDev 关键表（HF 文件大小，2026-12-17 查询）

| 表 | 作用 | 大小 | 备注 |
| --- | --- | --- | --- |
| `pull_request` | AIDev-pop（>100 stars）PR 元数据/标题/描述 | 362.1 MB | P0 优先抽样来源 |
| `repository` | AIDev-pop 仓库元数据（含 license/stars/language） | 1.5 MB | 用于按 MIT/Apache-2.0 过滤 |
| `pr_commits` | PR 提交元数据 | 341.1 MB | 用于定位 commit/文件 |
| `pr_commit_details` | PR 提交文件级 patch | 12.4 GB | **不整表读入**；按需流式/列剪裁 |
| `all_pull_request` | 全量 PR | 6.7 GB | 不整表加载；需要时按列/流式读取 |
| `all_repository` | 全量仓库 | 58.5 MB | 可加载；用于全量过滤 |

AIDev v5 已知限制（来自数据集卡）：

- 截止 2026-03-31；覆盖 6 个编码 Agent（Codex、Copilot、Claude Code、Cursor、Jules、Devin）。
- `pull_request` / `repository` 是 **AIDev-pop（>100 stars 仓库）**，存在仓库选择偏差。
- `pr_commit_details.patch` 不含 GitHub API 未返回的大 patch；大改动可能需要另取。
- v4 的评论/评审/提交子表曾有每 PR 最多 30 条截断问题，v5 已修复；仍应按实际表核对。
- PR body 可能为空；本 P0 样本需要记录 `body_empty` 比例，不能把“没有声明”当成“没有不一致”。

## 2. 抽样计划（P0 目标）

**目标**：得到 200–300 个可复现的 PR 样本，优先 MIT/Apache-2.0 仓库，覆盖不同 Agent 与变更规模。

1. 下载/读取 `repository`（1.5 MB），过滤 `license IN ('MIT','Apache-2.0')` 且 `is_forked=false`，记录 `id/full_name/license/language/stars`。
2. 从 `pull_request` 抽样（按 repo_id 关联）：
   - 每层至少 20 条：6 个 agent；
   - 按变更文件数分层（需 `pr_commit_details` 或 `pr_commits` 统计；若 P0 成本过高，先按 PR body 长度/标题类型分层，并写明局限）；
   - 排除空 body 仅用于“无法核查”统计，不混入声明检测指标。
3. 保存 `sample_manifest.jsonl`：`pr_id, repo_url, repo_license, agent, number, html_url, title, body_sha256, base/head sha（若可得）, sampled_at, stratum, body_empty, changed_files_count`。
4. 不把完整 PR body/代码提交进公开仓库；保留本地或私有缓存，公开仓库只放 manifest 与自标注标签（许可允许时）。

**样本量理由**：P0 是可行性验证，不是最终评测；200–300 条足以暴露许可/字段缺失与分层问题。最终 hold-out 规模在 P1 重新冻结。

## 3. 标注与评测数据

- 若 PR-MCI 许可确认：用其 974 条标注（600 validation 对齐标签 + 432 taxonomy）做基线复现与误差分析；在公开文档中记录许可证与来源。
- 若不可用：按 P0 起草的标注指南，从 AIDev 样本中人工标注至少 200 条；两人独立标注 50 条计算一致性（Cohen's kappa），争议由第三人裁决。
- 文档漂移子集：先复现论文的 co-change 统计，再人工标注 150–200 个“语义上需要文档更新”的 PR；只把 co-change 当筛选代理，不当作语义真值。

## 4. 隐私、安全与合规

- 公开仓库不提交：真实私有 PR 全文、含 PII 的对话、密钥、`.env`、未确认许可的数据集。
- 存储前对 body/patch 做 secret/PII 扫描（至少检测常见 token 前缀、私钥头、邮箱/手机号）；发现即脱敏或丢弃。
- 遵守仓库许可证；AIDev 按 CC-BY-4.0 标注来源与版本（v5，截止日期）。
- 不尝试绕过 GitHub/HF 登录、权限或限流；数据只读访问。
- 任何外部发布（GitHub Action 评论等）必须人工批准；P0 不发布任何外部评论。
- P4 本地试点只读取 `D:/proofpr`、`D:/stylekit`、`D:/yamlresume` 的已提交 diff 与本地 git 元数据；原始报告输出留在 `D:/job-hunt-2026/tmp/p4-pilot/`，不把完整源码/PR 全文提交进仓库。

## 5. 当前缺口

- PR-MCI 许可尚未确认（需要向作者发 issue/邮件）。
- AIDev 约 362 MB 的 `pull_request` 尚未下载到本地；P0 脚本尚未实现抽样。
- 没有人类标注集、没有基线复现结果、没有用户访谈记录。
- 上述缺口未关闭前，不写效果数字、不宣称项目有效。
- P4 的 3 仓库本地试点（真实模型 4/4 supported）和 P3 外部 10 PR 试跑只是冒烟/试点，不是 hold-out 基准，不能计算 Precision/F1。
