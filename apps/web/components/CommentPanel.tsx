"use client";

import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Flex,
  Form,
  Input,
  Row,
  Space,
  Tag,
  Typography,
} from "antd";
import {
  EyeOutlined,
  LockOutlined,
  SearchOutlined,
  SendOutlined,
} from "@ant-design/icons";
import type { ReviewReport } from "../lib/report-schema";
import { isValidRepo } from "../lib/request-guards";

const PR_NUMBER_PATTERN = /^[1-9]\d*$/;

interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

export function CommentPanel({ report }: { report: ReviewReport }) {
  const [repo, setRepo] = useState("");
  const [prNumber, setPrNumber] = useState("");
  const [approvalToken, setApprovalToken] = useState("");
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState<"preview" | "post" | null>(null);
  const [result, setResult] = useState<ApiResult | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);

  const trimmedRepo = repo.trim();
  const trimmedPr = prNumber.trim();
  const repoValid = isValidRepo(trimmedRepo);
  const prNumberValid = PR_NUMBER_PATTERN.test(trimmedPr);
  const inputsValid = repoValid && prNumberValid;
  const canPost = approved && inputsValid && busy === null;

  async function submit(mode: "preview" | "post") {
    setClientError(null);
    setResult(null);
    setBusy(mode);
    try {
      const payload =
        mode === "preview"
          ? { mode, report }
          : {
              mode,
              report,
              repo: trimmedRepo,
              prNumber: Number(trimmedPr),
              approved: true,
            };
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (mode === "post" && approvalToken.length > 0) {
        headers["x-proofpr-approval"] = approvalToken;
      }
      const response = await fetch("/api/comment", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      let body: Record<string, unknown>;
      try {
        const json: unknown = await response.json();
        if (json && typeof json === "object" && !Array.isArray(json)) {
          body = Object.fromEntries(Object.entries(json));
        } else {
          body = {
            ok: false,
            error: `响应格式异常（HTTP ${response.status}）`,
          };
        }
      } catch {
        body = {
          ok: false,
          error: `响应格式异常（HTTP ${response.status}）`,
        };
      }
      setResult({ status: response.status, body });
    } catch (error) {
      setClientError(
        error instanceof Error ? error.message : "评论请求失败。"
      );
    } finally {
      setBusy(null);
    }
  }

  const rawPreview = result?.body.preview;
  const preview = typeof rawPreview === "string" ? rawPreview : null;
  const rawError = result?.body.error;
  const resultError = typeof rawError === "string" ? rawError : null;
  const rawUrl = result?.body.url;
  const resultUrl = typeof rawUrl === "string" ? rawUrl : null;
  const alreadyPosted = result?.body.alreadyPosted === true;
  const dryRun = result?.body.dryRun === true;

  return (
    <Card
      title={
        <Space>
          <SendOutlined />
          提交 PR 评论
        </Space>
      }
      extra={<Tag>默认仅预览（不发布）</Tag>}
    >
      <Flex vertical gap="middle">
        <Alert
          type="info"
          showIcon
          message="需要人工确认"
          description={
            <>
              不会自动发布评论。只有服务端同时配置{" "}
              <Typography.Text code>PROOFPR_ALLOW_COMMENTS=1</Typography.Text>、
              GitHub 令牌 <Typography.Text code>PROOFPR_GITHUB_TOKEN</Typography.Text>{" "}
              和 <Typography.Text code>PROOFPR_APPROVAL_TOKEN</Typography.Text>
              ，并在表单输入审批令牌后才会真正提交；否则只返回预览。远端访问还需{" "}
              <Typography.Text code>PROOFPR_ALLOW_REMOTE_COMMENTS=1</Typography.Text>
              。
            </>
          }
        />

        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item
              label="仓库（owner/name）"
              validateStatus={
                trimmedRepo.length > 0 && !repoValid ? "error" : undefined
              }
              help={
                trimmedRepo.length > 0 && !repoValid
                  ? "请使用 owner/name 格式，不要填写完整 URL。"
                  : undefined
              }
              style={{ marginBottom: 12 }}
            >
              <Input
                id="comment-repo"
                value={repo}
                onChange={(event) => setRepo(event.target.value)}
                placeholder="octocat/hello-world"
                autoComplete="off"
                spellCheck={false}
                prefix={<SearchOutlined />}
                aria-invalid={trimmedRepo.length > 0 && !repoValid}
              />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item
              label="PR 编号"
              validateStatus={
                trimmedPr.length > 0 && !prNumberValid ? "error" : undefined
              }
              help={
                trimmedPr.length > 0 && !prNumberValid
                  ? "请输入正整数。"
                  : undefined
              }
              style={{ marginBottom: 12 }}
            >
              <Input
                id="comment-pr"
                inputMode="numeric"
                value={prNumber}
                onChange={(event) => setPrNumber(event.target.value)}
                placeholder="42"
                autoComplete="off"
                aria-invalid={trimmedPr.length > 0 && !prNumberValid}
              />
            </Form.Item>
          </Col>
        </Row>

        <Form.Item
          label="服务端审批令牌"
          extra="只保存在当前表单，并作为 x-proofpr-approval 请求头发送；不会存储、写入 URL 或请求体，也不会随预览请求发送。"
          style={{ marginBottom: 12 }}
        >
          <Input.Password
            id="comment-approval-token"
            value={approvalToken}
            onChange={(event) => setApprovalToken(event.target.value)}
            placeholder="服务端启用发布时需要"
            autoComplete="off"
            spellCheck={false}
            prefix={<LockOutlined />}
          />
        </Form.Item>

        <Checkbox
          checked={approved}
          onChange={(event) => setApproved(event.target.checked)}
        >
          我已审阅报告并批准提交该评论
        </Checkbox>

        <Space wrap>
          <Button
            icon={<EyeOutlined />}
            onClick={() => void submit("preview")}
            loading={busy === "preview"}
            disabled={busy !== null}
          >
            预览评论
          </Button>
          <Button
            type="primary"
            icon={<SendOutlined />}
            onClick={() => void submit("post")}
            loading={busy === "post"}
            disabled={!canPost}
          >
            批准并发布
          </Button>
        </Space>

        {clientError ? (
          <Alert type="error" showIcon message="请求失败" description={clientError} />
        ) : null}
        {result && resultError ? (
          <Alert
            type="error"
            showIcon
            message={`请求失败（HTTP ${result.status}）`}
            description={resultError}
          />
        ) : null}

        {result && !resultError ? (
          <Flex vertical gap="small" aria-live="polite">
            {alreadyPosted ? (
              <Alert
                type="info"
                showIcon
                message="该报告已经提交过相同评论。"
              />
            ) : null}
            {!alreadyPosted && dryRun ? (
              <Alert
                type="warning"
                showIcon
                message="仅试运行，未发布任何评论。"
              />
            ) : null}
            {resultUrl ? (
              <Alert
                type="success"
                showIcon
                message="评论地址"
                description={
                  resultUrl.startsWith("https://") ? (
                    <Typography.Link href={resultUrl} target="_blank" rel="noreferrer">
                      {resultUrl}
                    </Typography.Link>
                  ) : (
                    <Typography.Text code>{resultUrl}</Typography.Text>
                  )
                }
              />
            ) : null}
            {preview ? (
              <Card size="small" title="评论预览">
                <pre
                  className="quote-text"
                  style={{
                    background: "#fafafa",
                    border: "1px solid #f0f0f0",
                    borderRadius: 6,
                    maxHeight: 420,
                    overflow: "auto",
                    padding: 12,
                  }}
                >
                  {preview}
                </pre>
              </Card>
            ) : null}
          </Flex>
        ) : null}
      </Flex>
    </Card>
  );
}
