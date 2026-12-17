"use client";

import { useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Flex,
  Input,
  Layout,
  Space,
  Tag,
  Typography,
  Upload,
} from "antd";
import {
  ExperimentOutlined,
  FileTextOutlined,
  SafetyCertificateOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { CommentPanel } from "../components/CommentPanel";
import { ReportView } from "../components/ReportView";
import { reportKey } from "../lib/report-key";
import { parseReportJson } from "../lib/report-schema";
import { SAMPLE_REPORT } from "../lib/sample-report";

const { Header, Content } = Layout;

export default function Page() {
  const [reportText, setReportText] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);

  const parsed = useMemo(
    () => (reportText.trim().length > 0 ? parseReportJson(reportText) : null),
    [reportText]
  );
  const currentReportKey = useMemo(
    () => (parsed && parsed.ok ? reportKey(parsed.report) : null),
    [parsed]
  );

  async function handleFile(file: File | null) {
    if (!file) {
      return;
    }
    setFileError(null);
    try {
      setReportText(await file.text());
    } catch {
      setFileError("无法读取所选文件。");
    }
  }

  function loadSample() {
    setFileError(null);
    setReportText(JSON.stringify(SAMPLE_REPORT, null, 2));
  }

  return (
    <Layout className="app-shell">
      <Header
        className="app-header"
        style={{
          background: "#ffffff",
          borderBottom: "1px solid #f0f0f0",
        }}
      >
        <div className="app-brand">
          <SafetyCertificateOutlined style={{ color: "#1677ff", fontSize: 20 }} />
          <span>ProofPR 报告审查</span>
          <Tag color="blue" style={{ marginInlineStart: 4 }}>
            本地演示
          </Tag>
        </div>
        <Space size="middle">
          <Typography.Text type="secondary">PR 声明与证据核查</Typography.Text>
          <Tag>只读模式</Tag>
        </Space>
      </Header>

      <Content>
        <div className="app-content">
          <Flex vertical gap="middle">
            <div>
              <Typography.Title level={3} style={{ marginBottom: 4 }}>
                PR 声明与证据报告
              </Typography.Title>
              <Typography.Text type="secondary">
                粘贴 ProofPR JSON 报告或加载示例，逐条查看代码证据，确认后再批准提交 PR 评论。GitHub 令牌只保存在服务端。
              </Typography.Text>
            </div>

            <Card
              title={
                <Space>
                  <FileTextOutlined />
                  报告输入
                </Space>
              }
              extra={
                <Space wrap>
                  <Upload
                    accept=".json,application/json"
                    showUploadList={false}
                    beforeUpload={(file) => {
                      void handleFile(file);
                      return false;
                    }}
                  >
                    <Button icon={<UploadOutlined />}>加载 JSON 文件</Button>
                  </Upload>
                  <Button icon={<ExperimentOutlined />} onClick={loadSample}>
                    加载示例报告
                  </Button>
                </Space>
              }
            >
              <Flex vertical gap="middle">
                <div>
                  <Typography.Text strong>报告 JSON</Typography.Text>
                  <Typography.Text type="secondary" style={{ marginInlineStart: 8 }}>
                    使用 <Typography.Text code>proofpr review --format json</Typography.Text> 的输出
                  </Typography.Text>
                </div>
                <Input.TextArea
                  id="report-json"
                  className="json-textarea"
                  value={reportText}
                  onChange={(event) => setReportText(event.target.value)}
                  placeholder='{"schemaVersion":"1", ...}'
                  spellCheck={false}
                  autoSize={{ minRows: 10, maxRows: 22 }}
                />
                {fileError ? <Alert type="error" showIcon message={fileError} /> : null}
                {parsed && !parsed.ok ? (
                  <Alert
                    type="error"
                    showIcon
                    message="报告解析失败"
                    description={parsed.error}
                  />
                ) : null}
                {!parsed ? (
                  <Alert
                    type="info"
                    showIcon
                    message="加载示例报告"
                    description="示例包含一条证据支持、一条证据反驳和一条证据不足的声明；仅用于界面演示，不是基准结果。"
                  />
                ) : null}
              </Flex>
            </Card>

            {parsed && parsed.ok && currentReportKey ? (
              <>
                <ReportView key={`report-${currentReportKey}`} report={parsed.report} />
                <CommentPanel
                  key={`comment-${currentReportKey}`}
                  report={parsed.report}
                />
              </>
            ) : null}
          </Flex>
        </div>
      </Content>
    </Layout>
  );
}
