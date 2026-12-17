"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import {
  Alert,
  Button,
  Card,
  Col,
  Collapse,
  Descriptions,
  Flex,
  List,
  Modal,
  Progress,
  Row,
  Space,
  Statistic,
  Tag,
  Typography,
} from "antd";
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseCircleOutlined,
  CopyOutlined,
  DashboardOutlined,
  ExclamationCircleOutlined,
  EyeOutlined,
  FileTextOutlined,
  UnorderedListOutlined,
} from "@ant-design/icons";
import type {
  Claim,
  ClaimStatus,
  EvidenceRef,
  ReviewReport,
} from "../lib/report-schema";

const STATUS_META: Record<
  ClaimStatus,
  { label: string; color: string; icon: ReactNode }
> = {
  supported: {
    label: "证据支持",
    color: "green",
    icon: <CheckCircleOutlined />,
  },
  contradicted: {
    label: "证据反驳",
    color: "red",
    icon: <CloseCircleOutlined />,
  },
  insufficient_evidence: {
    label: "证据不足",
    color: "gold",
    icon: <ExclamationCircleOutlined />,
  },
};

const KIND_LABELS: Record<string, string> = {
  adds_api: "新增 API",
  adds_tests: "新增测试",
  fixes: "修复问题",
  updates_docs: "更新文档",
  refactor_only: "仅重构",
  other: "其他",
};

const CONFIDENCE_LABELS: Record<string, string> = {
  high: "高",
  medium: "中",
  low: "低",
};

const EVENT_TYPE_LABELS: Record<string, string> = {
  node: "节点",
  tool: "工具",
  model: "模型",
  warning: "警告",
  error: "错误",
};

function evidenceLocation(evidence: EvidenceRef): string {
  return evidence.lineEnd > evidence.lineStart
    ? `${evidence.path}:${evidence.lineStart}-${evidence.lineEnd}`
    : `${evidence.path}:${evidence.lineStart}`;
}

function percent(value: number, max: number): number {
  if (max <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (value / max) * 100));
}

function EvidenceModal({
  evidence,
  onClose,
}: {
  evidence: EvidenceRef | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copyQuote() {
    if (!evidence) {
      return;
    }
    try {
      await navigator.clipboard.writeText(evidence.quote);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Modal
      open={evidence !== null}
      onCancel={onClose}
      footer={null}
      width={760}
      centered
      title={
        <Space>
          <FileTextOutlined />
          证据详情
        </Space>
      }
    >
      {evidence ? (
        <Flex vertical gap="middle">
          <Descriptions
            column={1}
            size="small"
            bordered
            items={[
              {
                key: "location",
                label: "证据位置",
                children: (
                  <Typography.Text code>{evidenceLocation(evidence)}</Typography.Text>
                ),
              },
              {
                key: "commit",
                label: "提交",
                children: (
                  <Typography.Text code style={{ wordBreak: "break-all" }}>
                    {evidence.commitSha}
                  </Typography.Text>
                ),
              },
            ]}
          />
          <div>
            <Flex
              justify="space-between"
              align="center"
              style={{ marginBottom: 8 }}
            >
              <Typography.Text strong>引用片段</Typography.Text>
              <Button
                size="small"
                icon={<CopyOutlined />}
                onClick={() => void copyQuote()}
              >
                {copied ? "已复制" : "复制引用"}
              </Button>
            </Flex>
            <pre
              className="quote-text"
              style={{
                background: "#fafafa",
                border: "1px solid #f0f0f0",
                borderRadius: 6,
                maxHeight: 360,
                overflow: "auto",
                padding: 12,
              }}
            >
              {evidence.quote}
            </pre>
          </div>
        </Flex>
      ) : null}
    </Modal>
  );
}

function ClaimCard({
  claim,
  index,
  onShowEvidence,
}: {
  claim: Claim;
  index: number;
  onShowEvidence: (evidence: EvidenceRef) => void;
}) {
  const status = STATUS_META[claim.status];
  return (
    <Card
      size="small"
      style={{ marginBottom: 12 }}
      title={
        <Space wrap>
          <Tag color={status.color} icon={status.icon}>
            {status.label}
          </Tag>
          <Typography.Text strong>声明 {index + 1}</Typography.Text>
          <Typography.Text code type="secondary">
            {claim.id}
          </Typography.Text>
        </Space>
      }
      extra={
        <Space wrap>
          <Tag>{KIND_LABELS[claim.kind] ?? claim.kind}</Tag>
          <Tag>置信度：{CONFIDENCE_LABELS[claim.confidence] ?? claim.confidence}</Tag>
        </Space>
      }
    >
      <div className="claim-quote">{claim.quote}</div>
      <Typography.Paragraph style={{ margin: "12px 0" }}>
        <Typography.Text strong>判定依据：</Typography.Text>
        {claim.rationale}
      </Typography.Paragraph>

      {claim.reason ? (
        <Alert
          style={{ marginBottom: 12 }}
          type={claim.status === "insufficient_evidence" ? "warning" : "info"}
          showIcon
          message="原因"
          description={
            <Space wrap>
              <Typography.Text code>{claim.reason.code}</Typography.Text>
              {claim.reason.detail ? <span>{claim.reason.detail}</span> : null}
            </Space>
          }
        />
      ) : null}

      {claim.evidence.length > 0 ? (
        <List
          size="small"
          bordered
          header={<Typography.Text strong>证据引用</Typography.Text>}
          dataSource={claim.evidence}
          renderItem={(evidence, evidenceIndex) => (
            <List.Item
              key={`${evidence.path}-${evidence.lineStart}-${evidenceIndex}`}
              actions={[
                <Button
                  key="view"
                  type="link"
                  size="small"
                  icon={<EyeOutlined />}
                  aria-label={`查看声明 ${index + 1} 的证据：${evidenceLocation(evidence)}`}
                  onClick={() => onShowEvidence(evidence)}
                >
                  查看证据
                </Button>,
              ]}
            >
              <Flex vertical gap={4} style={{ minWidth: 0, width: "100%" }}>
                <Typography.Text code style={{ wordBreak: "break-all" }}>
                  {evidenceLocation(evidence)}
                </Typography.Text>
                <Typography.Paragraph
                  ellipsis={{ rows: 2 }}
                  style={{
                    fontFamily: "monospace",
                    fontSize: 12,
                    margin: 0,
                  }}
                >
                  {evidence.quote}
                </Typography.Paragraph>
              </Flex>
            </List.Item>
          )}
        />
      ) : (
        <Typography.Text type="secondary">该声明没有证据引用。</Typography.Text>
      )}
    </Card>
  );
}

export function ReportView({ report }: { report: ReviewReport }) {
  const [activeEvidence, setActiveEvidence] = useState<EvidenceRef | null>(null);
  const { summary, budget, input } = report;

  return (
    <Flex vertical gap="middle">
      <Card
        title={
          <Space>
            <FileTextOutlined />
            报告概览
          </Space>
        }
        extra={<Tag color="blue">ProofPR {report.generator.version}</Tag>}
      >
        <Typography.Title level={4} style={{ marginTop: 0 }}>
          {input.title || "（无标题 PR）"}
        </Typography.Title>
        <Space wrap size={[8, 4]}>
          <ClockCircleOutlined style={{ color: "#8c8c8c" }} />
          <Typography.Text type="secondary">修订</Typography.Text>
          <Typography.Text code>{input.baseSha.slice(0, 7)}</Typography.Text>
          <Typography.Text type="secondary">→</Typography.Text>
          <Typography.Text code>{input.headSha.slice(0, 7)}</Typography.Text>
          {input.prUrl ? (
            <Typography.Text
              type="secondary"
              ellipsis
              style={{ maxWidth: 420 }}
            >
              {input.prUrl}
            </Typography.Text>
          ) : null}
        </Space>
        {report.warnings.length > 0 ? (
          <Alert
            style={{ marginTop: 12 }}
            type="warning"
            showIcon
            message="报告警告"
            description={
              <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                {report.warnings.map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
              </ul>
            }
          />
        ) : null}
      </Card>

      <Row gutter={[12, 12]}>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic title="声明总数" value={summary.total} />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="证据支持"
              value={summary.supported}
              valueStyle={{ color: "#389e0d" }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="证据反驳"
              value={summary.contradicted}
              valueStyle={{ color: "#cf1322" }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="证据不足"
              value={summary.insufficient}
              valueStyle={{ color: "#d48806" }}
            />
          </Card>
        </Col>
      </Row>

      <Card
        title={
          <Space>
            <FileTextOutlined />
            声明列表
            <Tag>{report.claims.length} 条</Tag>
          </Space>
        }
      >
        {report.claims.length === 0 ? (
          <Typography.Text type="secondary">
            未能从该 PR 中提取到声明。
          </Typography.Text>
        ) : (
          report.claims.map((claim, index) => (
            <ClaimCard
              key={claim.id}
              claim={claim}
              index={index}
              onShowEvidence={setActiveEvidence}
            />
          ))
        )}
      </Card>

      <Card
        title={
          <Space>
            <DashboardOutlined />
            预算使用
          </Space>
        }
        extra={
          <Tag color={budget.exhausted ? "red" : "green"}>
            {budget.exhausted ? "已耗尽" : "预算内"}
          </Tag>
        }
      >
        <Row gutter={[16, 16]}>
          <Col xs={24} md={8}>
            <Flex justify="space-between">
              <Typography.Text type="secondary">模型调用</Typography.Text>
              <Typography.Text strong>
                {budget.modelCalls} / {budget.maxModelCalls}
              </Typography.Text>
            </Flex>
            <Progress
              percent={percent(budget.modelCalls, budget.maxModelCalls)}
              showInfo={false}
              strokeColor="#1677ff"
            />
          </Col>
          <Col xs={24} md={8}>
            <Flex justify="space-between">
              <Typography.Text type="secondary">Token 用量</Typography.Text>
              <Typography.Text strong>
                {budget.tokensUsed} / {budget.maxTokens}
              </Typography.Text>
            </Flex>
            <Progress
              percent={percent(budget.tokensUsed, budget.maxTokens)}
              showInfo={false}
              strokeColor="#13c2c2"
            />
          </Col>
          <Col xs={24} md={8}>
            <Flex justify="space-between">
              <Typography.Text type="secondary">反思次数</Typography.Text>
              <Typography.Text strong>
                {budget.reflectionCount} / {budget.maxReflections}
              </Typography.Text>
            </Flex>
            <Progress
              percent={percent(budget.reflectionCount, budget.maxReflections)}
              showInfo={false}
              strokeColor="#722ed1"
            />
          </Col>
        </Row>
      </Card>

      <Card
        title={
          <Space>
            <UnorderedListOutlined />
            执行轨迹
            <Tag>{report.trace.length} 条</Tag>
          </Space>
        }
      >
        {report.trace.length === 0 ? (
          <Typography.Text type="secondary">没有记录执行轨迹。</Typography.Text>
        ) : (
          <Collapse
            items={[
              {
                key: "trace",
                label: `查看执行轨迹（${report.trace.length} 条事件）`,
                children: (
                  <List
                    size="small"
                    dataSource={report.trace}
                    renderItem={(event, index) => (
                      <List.Item key={index}>
                        <Space wrap>
                          <Tag>{EVENT_TYPE_LABELS[event.type] ?? event.type}</Tag>
                          <Typography.Text code>{event.name}</Typography.Text>
                          {event.detail ? (
                            <Typography.Text type="secondary">
                              {event.detail}
                            </Typography.Text>
                          ) : null}
                        </Space>
                      </List.Item>
                    )}
                  />
                ),
              },
            ]}
          />
        )}
      </Card>

      <EvidenceModal
        evidence={activeEvidence}
        onClose={() => setActiveEvidence(null)}
      />
    </Flex>
  );
}
