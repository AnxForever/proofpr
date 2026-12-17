"use client";

import { useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Code,
  Container,
  FileButton,
  Group,
  Paper,
  Stack,
  Text,
  Textarea,
  ThemeIcon,
  Title,
} from "@mantine/core";
import {
  Code as CodeIcon,
  FileJson,
  Info,
  ShieldCheck,
  Sparkles,
  Upload,
} from "lucide-react";
import { CommentPanel } from "../components/CommentPanel";
import { ReportView } from "../components/ReportView";
import { reportKey } from "../lib/report-key";
import { parseReportJson } from "../lib/report-schema";
import { SAMPLE_REPORT } from "../lib/sample-report";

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
      setFileError("Could not read the selected file.");
    }
  }

  function loadSample() {
    setFileError(null);
    setReportText(JSON.stringify(SAMPLE_REPORT, null, 2));
  }

  return (
    <main className="app-surface">
      <Container size="lg">
        <Stack gap="xl">
          <Paper className="hero-panel" radius="xl" p={{ base: "lg", sm: "xl" }} withBorder shadow="sm">
            <Group justify="space-between" align="flex-start" wrap="wrap" gap="lg">
              <Stack gap="sm" maw={760}>
                <Badge
                  variant="light"
                  color="indigo"
                  leftSection={<Sparkles size={12} />}
                  tt="uppercase"
                  style={{ letterSpacing: "0.08em" }}
                >
                  ProofPR · report review
                </Badge>
                <Title order={1} fz={{ base: 30, sm: 42 }} lh={1.08} maw={720}>
                  PR claim and evidence report
                </Title>
                <Text c="dimmed" size="lg" maw={680}>
                  Paste a ProofPR JSON report or load the sample to inspect every
                  claim, open its source evidence, and approve a PR comment only
                  after review. GitHub tokens stay on the server.
                </Text>
                <Group gap="xs" mt="xs">
                  <Badge variant="outline" color="gray" leftSection={<CodeIcon size={12} />}>
                    Next.js + Mantine
                  </Badge>
                  <Badge variant="outline" color="gray" leftSection={<ShieldCheck size={12} />}>
                    Read-only by default
                  </Badge>
                  <Badge variant="outline" color="gray">
                    Evidence-backed
                  </Badge>
                </Group>
              </Stack>
              <ThemeIcon
                className="brand-mark"
                size={68}
                radius="xl"
                variant="gradient"
                gradient={{ from: "indigo", to: "cyan", deg: 135 }}
              >
                <ShieldCheck size={36} />
              </ThemeIcon>
            </Group>
          </Paper>

          <Paper component="section" aria-labelledby="input-heading" radius="xl" p="lg" withBorder shadow="sm">
            <Stack gap="md">
              <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
                <Stack gap={2}>
                  <Group gap="xs">
                    <ThemeIcon variant="light" color="indigo" radius="md" size="md">
                      <FileJson size={16} />
                    </ThemeIcon>
                    <Title order={3} id="input-heading">
                      Report input
                    </Title>
                  </Group>
                  <Text size="sm" c="dimmed">
                    Use the JSON output produced by <Code>proofpr review --format json</Code>.
                  </Text>
                </Stack>
                <Group gap="xs">
                  <FileButton onChange={(file) => void handleFile(file)} accept=".json,application/json">
                    {(props) => (
                      <Button {...props} variant="default" leftSection={<Upload size={16} />}>
                        Load JSON file
                      </Button>
                    )}
                  </FileButton>
                  <Button
                    variant="light"
                    color="indigo"
                    leftSection={<Sparkles size={16} />}
                    onClick={loadSample}
                  >
                    Load sample report
                  </Button>
                </Group>
              </Group>

              <Textarea
                id="report-json"
                className="json-textarea"
                label="Report JSON"
                value={reportText}
                onChange={(event) => setReportText(event.target.value)}
                placeholder='{"schemaVersion":"1", ...}'
                spellCheck={false}
                minRows={10}
                maxRows={22}
                autosize
                radius="md"
              />

              {fileError ? (
                <Alert color="red" variant="light" role="alert">
                  {fileError}
                </Alert>
              ) : null}
              {parsed && !parsed.ok ? (
                <Alert color="red" variant="light" role="alert">
                  {parsed.error}
                </Alert>
              ) : null}
              {!parsed ? (
                <Alert color="indigo" variant="light" icon={<Info size={18} />}>
                  Load the sample report to explore a supported, a contradicted,
                  and an insufficient-evidence claim. The sample is demo data,
                  not a benchmark.
                </Alert>
              ) : null}
            </Stack>
          </Paper>

          {parsed && parsed.ok && currentReportKey ? (
            <>
              <ReportView key={`report-${currentReportKey}`} report={parsed.report} />
              <CommentPanel
                key={`comment-${currentReportKey}`}
                report={parsed.report}
              />
            </>
          ) : null}
        </Stack>
      </Container>
    </main>
  );
}
