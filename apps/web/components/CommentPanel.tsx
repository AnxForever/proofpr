"use client";

import { useState } from "react";
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Code,
  Group,
  Paper,
  PasswordInput,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from "@mantine/core";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  Info,
  KeyRound,
  Send,
} from "lucide-react";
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
            error: `Unexpected response (HTTP ${response.status})`,
          };
        }
      } catch {
        body = {
          ok: false,
          error: `Unexpected response (HTTP ${response.status})`,
        };
      }
      setResult({ status: response.status, body });
    } catch (error) {
      setClientError(
        error instanceof Error ? error.message : "Comment request failed."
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
    <Paper
      component="section"
      aria-labelledby="comment-heading"
      radius="xl"
      p="lg"
      withBorder
      shadow="sm"
    >
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Group gap="xs">
            <ThemeIcon variant="light" color="indigo" radius="md" size="md">
              <Send size={16} />
            </ThemeIcon>
            <Title order={3} id="comment-heading">
              Post PR comment
            </Title>
          </Group>
          <Badge variant="light" color="gray">
            Dry-run by default
          </Badge>
        </Group>

        <Alert
          color="blue"
          variant="light"
          icon={<Info size={17} />}
          title="Human approval is required"
        >
          Nothing is posted until you approve. Real posting only runs when the
          server is configured with <Code>PROOFPR_ALLOW_COMMENTS=1</Code>, a
          GitHub token (<Code>PROOFPR_GITHUB_TOKEN</Code>), and{" "}
          <Code>PROOFPR_APPROVAL_TOKEN</Code>; otherwise the server returns a
          dry-run preview. Remote hosts also need{" "}
          <Code>PROOFPR_ALLOW_REMOTE_COMMENTS=1</Code>.
        </Alert>

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          <TextInput
            id="comment-repo"
            label="Repository (owner/name)"
            value={repo}
            onChange={(event) => setRepo(event.target.value)}
            placeholder="octocat/hello-world"
            autoComplete="off"
            spellCheck={false}
            error={
              trimmedRepo.length > 0 && !repoValid
                ? "Use owner/name form, without a URL."
                : undefined
            }
            aria-invalid={trimmedRepo.length > 0 && !repoValid}
          />
          <TextInput
            id="comment-pr"
            label="PR number"
            inputMode="numeric"
            value={prNumber}
            onChange={(event) => setPrNumber(event.target.value)}
            placeholder="42"
            autoComplete="off"
            error={
              trimmedPr.length > 0 && !prNumberValid
                ? "Enter a positive whole number."
                : undefined
            }
            aria-invalid={trimmedPr.length > 0 && !prNumberValid}
          />
        </SimpleGrid>

        <PasswordInput
          id="comment-approval-token"
          label="Server approval token"
          leftSection={<KeyRound size={15} />}
          value={approvalToken}
          onChange={(event) => setApprovalToken(event.target.value)}
          placeholder="Required when the server enables posting"
          autoComplete="off"
          spellCheck={false}
          description="Kept only in this form and sent as the x-proofpr-approval header on post requests. It is never stored, put in the URL or body, or sent with previews."
        />

        <Checkbox
          checked={approved}
          onChange={(event) => setApproved(event.currentTarget.checked)}
          label="I have reviewed the report and approve posting this comment"
        />

        <Group gap="sm" wrap="wrap">
          <Button
            variant="light"
            color="indigo"
            leftSection={<Eye size={16} />}
            onClick={() => void submit("preview")}
            loading={busy === "preview"}
            disabled={busy !== null}
          >
            Preview comment
          </Button>
          <Button
            color="indigo"
            leftSection={<Send size={16} />}
            onClick={() => void submit("post")}
            loading={busy === "post"}
            disabled={!canPost}
          >
            Approve &amp; post
          </Button>
        </Group>

        {clientError ? (
          <Alert color="red" variant="light" icon={<AlertCircle size={17} />} role="alert">
            {clientError}
          </Alert>
        ) : null}
        {result && resultError ? (
          <Alert color="red" variant="light" icon={<AlertCircle size={17} />} role="alert">
            Error (HTTP {result.status}): {resultError}
          </Alert>
        ) : null}

        {result && !resultError ? (
          <Stack gap="sm" aria-live="polite">
            {alreadyPosted ? (
              <Alert
                color="blue"
                variant="light"
                icon={<CheckCircle2 size={17} />}
              >
                This exact report was already posted.
              </Alert>
            ) : null}
            {!alreadyPosted && dryRun ? (
              <Alert
                color="yellow"
                variant="light"
                icon={<Info size={17} />}
              >
                Dry run only — nothing was posted.
              </Alert>
            ) : null}
            {resultUrl ? (
              <Alert
                color="teal"
                variant="light"
                icon={<CheckCircle2 size={17} />}
              >
                Comment URL:{" "}
                {resultUrl.startsWith("https://") ? (
                  <Anchor href={resultUrl} target="_blank" rel="noreferrer" size="sm">
                    {resultUrl}
                  </Anchor>
                ) : (
                  <Code>{resultUrl}</Code>
                )}
              </Alert>
            ) : null}
            {preview ? (
              <Paper withBorder radius="md" p="sm" bg="var(--mantine-color-gray-0)">
                <Stack gap="xs">
                  <Text size="sm" fw={650}>
                    Comment preview
                  </Text>
                  <ScrollArea.Autosize mah={420} type="auto" offsetScrollbars>
                    <Code block className="quote-text" p="md">
                      {preview}
                    </Code>
                  </ScrollArea.Autosize>
                </Stack>
              </Paper>
            ) : null}
          </Stack>
        ) : null}
      </Stack>
    </Paper>
  );
}
