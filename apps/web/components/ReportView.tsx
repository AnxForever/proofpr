"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import {
  Alert,
  Badge,
  Blockquote,
  Button,
  Card,
  Code,
  Collapse,
  CopyButton,
  Group,
  List,
  Modal,
  Paper,
  Progress,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from "@mantine/core";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  FileText,
  Gauge,
  Quote,
  XCircle,
} from "lucide-react";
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
    label: "Supported",
    color: "teal",
    icon: <CheckCircle2 size={13} />,
  },
  contradicted: {
    label: "Contradicted",
    color: "red",
    icon: <XCircle size={13} />,
  },
  insufficient_evidence: {
    label: "Insufficient evidence",
    color: "yellow",
    icon: <AlertTriangle size={13} />,
  },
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

function EvidenceDialog({
  evidence,
  onClose,
}: {
  evidence: EvidenceRef | null;
  onClose: () => void;
}) {
  return (
    <Modal
      opened={evidence !== null}
      onClose={onClose}
      title={
        <Group gap="xs">
          <ThemeIcon variant="light" color="indigo" radius="md" size="md">
            <FileText size={16} />
          </ThemeIcon>
          <Text fw={650} id="evidence-dialog-title">
            Evidence
          </Text>
        </Group>
      }
      size="lg"
      centered
      radius="lg"
      aria-labelledby="evidence-dialog-title"
    >
      {evidence ? (
        <Stack gap="md">
          <Group align="flex-start" gap="md" wrap="wrap">
            <Stack gap={2}>
              <Text size="xs" fw={600} c="dimmed" tt="uppercase" style={{ letterSpacing: "0.06em" }}>
                Location
              </Text>
              <Code>{evidenceLocation(evidence)}</Code>
            </Stack>
            <Stack gap={2} style={{ flex: 1, minWidth: 180 }}>
              <Text size="xs" fw={600} c="dimmed" tt="uppercase" style={{ letterSpacing: "0.06em" }}>
                Commit
              </Text>
              <Code style={{ wordBreak: "break-all" }}>{evidence.commitSha}</Code>
            </Stack>
          </Group>
          <Stack gap={6}>
            <Group justify="space-between" align="center">
              <Text size="xs" fw={600} c="dimmed" tt="uppercase" style={{ letterSpacing: "0.06em" }}>
                Quote
              </Text>
              <CopyButton value={evidence.quote} timeout={1500}>
                {({ copied, copy }) => (
                  <Button
                    size="xs"
                    variant="light"
                    color={copied ? "teal" : "indigo"}
                    onClick={copy}
                  >
                    {copied ? "Copied" : "Copy quote"}
                  </Button>
                )}
              </CopyButton>
            </Group>
            <ScrollArea.Autosize mah={360} type="auto">
              <Code block className="quote-text" p="md">
                {evidence.quote}
              </Code>
            </ScrollArea.Autosize>
          </Stack>
        </Stack>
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
      component="article"
      aria-labelledby={`claim-title-${index}`}
      withBorder
      shadow="xs"
      radius="lg"
      p="lg"
    >
      <Stack gap="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Group gap="sm">
            <ThemeIcon variant="light" color="gray" radius="md">
              <FileText size={17} />
            </ThemeIcon>
            <Stack gap={0}>
              <Text fw={650} id={`claim-title-${index}`}>
                Claim {index + 1}
              </Text>
              <Text size="xs" c="dimmed">
                {claim.id}
              </Text>
            </Stack>
          </Group>
          <Group gap={6}>
            <Badge
              color={status.color}
              variant="light"
              leftSection={status.icon}
              tt="none"
            >
              {status.label}
            </Badge>
            <Badge color="gray" variant="outline" tt="none">
              {claim.kind}
            </Badge>
            <Badge color="gray" variant="dot" tt="none">
              confidence {claim.confidence}
            </Badge>
          </Group>
        </Group>

        <Blockquote color="indigo" radius="md" icon={<Quote size={17} />}>
          {claim.quote}
        </Blockquote>

        <Stack gap="xs">
          <Text size="sm">
            <Text span fw={650}>
              Rationale:{" "}
            </Text>
            {claim.rationale}
          </Text>
          {claim.reason ? (
            <Alert
              color={claim.status === "insufficient_evidence" ? "yellow" : "gray"}
              variant="light"
              title="Reason"
              icon={<AlertTriangle size={16} />}
            >
              <Group gap="xs" align="flex-start">
                <Code>{claim.reason.code}</Code>
                {claim.reason.detail ? (
                  <Text size="sm" style={{ flex: 1 }}>
                    {claim.reason.detail}
                  </Text>
                ) : null}
              </Group>
            </Alert>
          ) : null}
        </Stack>

        {claim.evidence.length > 0 ? (
          <Stack gap="xs">
            <Text size="xs" fw={650} c="dimmed" tt="uppercase" style={{ letterSpacing: "0.06em" }}>
              Evidence
            </Text>
            {claim.evidence.map((evidence, evidenceIndex) => (
              <Paper
                key={`${evidence.path}-${evidence.lineStart}-${evidenceIndex}`}
                withBorder
                radius="md"
                p="sm"
                bg="var(--mantine-color-gray-0)"
              >
                <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                  <Code style={{ wordBreak: "break-all" }}>
                    {evidenceLocation(evidence)}
                  </Code>
                  <Button
                    size="xs"
                    variant="light"
                    color="indigo"
                    leftSection={<Eye size={14} />}
                    aria-label={`View evidence for claim ${index + 1}: ${evidenceLocation(evidence)}`}
                    onClick={() => onShowEvidence(evidence)}
                  >
                    View evidence
                  </Button>
                </Group>
                <Text size="xs" c="dimmed" mt="xs" className="quote-text" lineClamp={2}>
                  {evidence.quote}
                </Text>
              </Paper>
            ))}
          </Stack>
        ) : (
          <Text size="sm" c="dimmed">
            No evidence references for this claim.
          </Text>
        )}
      </Stack>
    </Card>
  );
}

export function ReportView({ report }: { report: ReviewReport }) {
  const [activeEvidence, setActiveEvidence] = useState<EvidenceRef | null>(null);
  const [traceOpen, setTraceOpen] = useState(false);
  const { summary, budget, input } = report;

  const stats = [
    {
      label: "Total claims",
      value: summary.total,
      color: "indigo",
      icon: <FileText size={17} />,
    },
    {
      label: "Supported",
      value: summary.supported,
      color: "teal",
      icon: <CheckCircle2 size={17} />,
    },
    {
      label: "Contradicted",
      value: summary.contradicted,
      color: "red",
      icon: <XCircle size={17} />,
    },
    {
      label: "Insufficient evidence",
      value: summary.insufficient,
      color: "yellow",
      icon: <AlertTriangle size={17} />,
    },
  ];

  return (
    <Stack gap="lg" className="report-view">
      <Paper component="section" aria-labelledby="report-heading" radius="xl" p="lg" withBorder shadow="sm">
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
            <Stack gap={2}>
              <Text size="xs" fw={650} c="indigo" tt="uppercase" style={{ letterSpacing: "0.08em" }}>
                Report
              </Text>
              <Title order={2} id="report-heading" fz={{ base: 22, sm: 28 }} lh={1.2}>
                {input.title || "(untitled PR)"}
              </Title>
            </Stack>
            <Badge variant="light" color="indigo" leftSection={<Activity size={13} />}>
              ProofPR {report.generator.version}
            </Badge>
          </Group>
          <Group gap="xs" c="dimmed">
            <Badge variant="outline" color="gray" leftSection={<Clock size={12} />}>
              <Code>{input.baseSha.slice(0, 7)}</Code>
            </Badge>
            <Text size="sm">to</Text>
            <Badge variant="outline" color="gray">
              <Code>{input.headSha.slice(0, 7)}</Code>
            </Badge>
            {input.prUrl ? (
              <Text size="sm" c="dimmed" truncate>
                {input.prUrl}
              </Text>
            ) : null}
          </Group>
          {report.warnings.length > 0 ? (
            <Alert
              color="yellow"
              variant="light"
              title="Warnings"
              icon={<AlertTriangle size={17} />}
              aria-label="Report warnings"
            >
              <List size="sm" spacing={2}>
                {report.warnings.map((warning, index) => (
                  <List.Item key={index}>{warning}</List.Item>
                ))}
              </List>
            </Alert>
          ) : null}
        </Stack>
      </Paper>

      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md">
        {stats.map((stat) => (
          <Paper key={stat.label} withBorder radius="lg" p="md" shadow="xs">
            <Group justify="space-between" align="flex-start" gap="xs">
              <Stack gap={2}>
                <Text size="xs" c="dimmed" fw={600} tt="uppercase" style={{ letterSpacing: "0.05em" }}>
                  {stat.label}
                </Text>
                <Text fz={28} fw={700} lh={1.1}>
                  {stat.value}
                </Text>
              </Stack>
              <ThemeIcon variant="light" color={stat.color} radius="md">
                {stat.icon}
              </ThemeIcon>
            </Group>
          </Paper>
        ))}
      </SimpleGrid>

      <Paper component="section" aria-labelledby="claims-heading" radius="xl" p="lg" withBorder shadow="sm">
        <Stack gap="md">
          <Group justify="space-between" align="center">
            <Title order={3} id="claims-heading">
              Claims
            </Title>
            <Badge variant="light" color="gray">
              {report.claims.length} total
            </Badge>
          </Group>
          {report.claims.length === 0 ? (
            <Text c="dimmed">No claims were extracted from this PR.</Text>
          ) : (
            <Stack gap="md">
              {report.claims.map((claim, index) => (
                <ClaimCard
                  key={claim.id}
                  claim={claim}
                  index={index}
                  onShowEvidence={setActiveEvidence}
                />
              ))}
            </Stack>
          )}
        </Stack>
      </Paper>

      <Paper component="section" aria-labelledby="budget-heading" radius="xl" p="lg" withBorder shadow="sm">
        <Stack gap="md">
          <Group justify="space-between" align="center">
            <Group gap="xs">
              <ThemeIcon variant="light" color="indigo" radius="md" size="md">
                <Gauge size={16} />
              </ThemeIcon>
              <Title order={3} id="budget-heading">
                Budget
              </Title>
            </Group>
            <Badge color={budget.exhausted ? "red" : "teal"} variant="light">
              {budget.exhausted ? "Exhausted" : "Within budget"}
            </Badge>
          </Group>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
            <Stack gap={6}>
              <Group justify="space-between" gap="xs">
                <Text size="sm" fw={600} c="dimmed">
                  Model calls
                </Text>
                <Text size="sm" fw={650}>
                  {budget.modelCalls} / {budget.maxModelCalls}
                </Text>
              </Group>
              <Progress value={percent(budget.modelCalls, budget.maxModelCalls)} color="indigo" radius="xl" />
            </Stack>
            <Stack gap={6}>
              <Group justify="space-between" gap="xs">
                <Text size="sm" fw={600} c="dimmed">
                  Tokens
                </Text>
                <Text size="sm" fw={650}>
                  {budget.tokensUsed} / {budget.maxTokens}
                </Text>
              </Group>
              <Progress value={percent(budget.tokensUsed, budget.maxTokens)} color="cyan" radius="xl" />
            </Stack>
            <Stack gap={6}>
              <Group justify="space-between" gap="xs">
                <Text size="sm" fw={600} c="dimmed">
                  Reflections
                </Text>
                <Text size="sm" fw={650}>
                  {budget.reflectionCount} / {budget.maxReflections}
                </Text>
              </Group>
              <Progress
                value={percent(budget.reflectionCount, budget.maxReflections)}
                color="grape"
                radius="xl"
              />
            </Stack>
          </SimpleGrid>
        </Stack>
      </Paper>

      <Paper component="section" aria-labelledby="trace-heading" radius="xl" p="lg" withBorder shadow="sm">
        <Stack gap="sm">
          <Group justify="space-between" align="center" wrap="wrap">
            <Group gap="xs">
              <ThemeIcon variant="light" color="gray" radius="md" size="md">
                <Activity size={16} />
              </ThemeIcon>
              <Title order={3} id="trace-heading">
                Trace
              </Title>
              <Badge variant="light" color="gray">
                {report.trace.length} events
              </Badge>
            </Group>
            <Button
              variant="subtle"
              color="gray"
              size="sm"
              rightSection={
                traceOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />
              }
              onClick={() => setTraceOpen((value) => !value)}
            >
              {traceOpen ? "Hide trace" : "Show trace"}
            </Button>
          </Group>
          <Collapse expanded={traceOpen}>
            {report.trace.length === 0 ? (
              <Text c="dimmed" size="sm">
                No trace events recorded.
              </Text>
            ) : (
              <ScrollArea.Autosize mah={420} type="auto" offsetScrollbars>
                <ol className="trace-list">
                  {report.trace.map((event, index) => (
                    <li key={index}>
                      <Group gap="xs" wrap="nowrap" align="flex-start">
                        <Badge variant="light" color="gray" size="xs" tt="none">
                          {event.type}
                        </Badge>
                        <Code>{event.name}</Code>
                        {event.detail ? (
                          <Text size="xs" c="dimmed" style={{ wordBreak: "break-word" }}>
                            {event.detail}
                          </Text>
                        ) : null}
                      </Group>
                    </li>
                  ))}
                </ol>
              </ScrollArea.Autosize>
            )}
          </Collapse>
        </Stack>
      </Paper>

      <EvidenceDialog evidence={activeEvidence} onClose={() => setActiveEvidence(null)} />
    </Stack>
  );
}
