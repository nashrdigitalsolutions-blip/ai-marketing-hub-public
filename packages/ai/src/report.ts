import { GROUNDING_RULES } from "./safety";
import type { ChatMessage } from "./types";

/**
 * Narrative for the AI marketing report. The numbers are worked out by the
 * analytics engine; the model only turns them into a short summary for the
 * team. It may not add numbers of its own: a narrative that mentions a number
 * the facts don't contain is thrown away and the rules-based summary is used.
 */

export interface ReportNarrativeRequest {
  workspaceName: string;
  /** e.g. "Daily report for 12 Dec 2026" */
  periodLabel: string;
  /** Plain-text facts, one per line, already formatted with units. */
  facts: string[];
  simulated: boolean;
}

export function buildReportNarrativeMessages(req: ReportNarrativeRequest): ChatMessage[] {
  const system = [
    `You are the analytics agent of a marketing team ("${req.workspaceName}"). Write a short summary of a marketing report for busy managers.`,
    GROUNDING_RULES,
    "Use ONLY the FACTS below. Do not invent numbers, percentages, causes, products, prices or results. Every number you write must appear in FACTS exactly as written there.",
    "If something is not in FACTS, do not mention it. Do not promise outcomes.",
    req.simulated ? "Some of the data is SIMULATED (mock accounts or simulated ads); say so once, plainly." : "",
    "Write 3 to 5 sentences of plain English, no headings, no lists, no markdown. Start with the most important change, then the biggest risk, then what to do next.",
  ]
    .filter(Boolean)
    .join("\n");
  const user = `${req.periodLabel}\n\nFACTS:\n${req.facts.map((f) => `- ${f}`).join("\n")}`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

const NUMBER_RE = /\d[\d,]*(?:\.\d+)?/g;
const normalise = (s: string) => s.replace(/,/g, "").replace(/\.0+$/, "");

/** Numbers in `text` that do not appear anywhere in the facts. Small counting words like "3 sentences" are not special-cased: any number must be grounded. */
export function ungroundedNumbers(text: string, facts: string[]): string[] {
  const allowed = new Set<string>();
  for (const f of facts) for (const m of f.match(NUMBER_RE) ?? []) allowed.add(normalise(m));
  const out: string[] = [];
  for (const m of text.match(NUMBER_RE) ?? []) {
    const n = normalise(m);
    // Years and dates inside the period label are fine when they appear in the facts too.
    if (!allowed.has(n)) out.push(m);
  }
  return [...new Set(out)];
}

/**
 * Cleans the model's narrative. Returns null when it is unusable: empty, too
 * short, or it states numbers that are not in the facts.
 */
export function parseReportNarrative(text: string, facts: string[]): { narrative: string | null; rejected: string | null } {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^#+\s.*$/gm, "")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);
  if (cleaned.length < 40) return { narrative: null, rejected: "The AI summary was empty or too short." };
  const bad = ungroundedNumbers(cleaned, facts);
  if (bad.length > 0) return { narrative: null, rejected: `The AI summary mentioned numbers that are not in the data (${bad.slice(0, 3).join(", ")}), so it was discarded.` };
  return { narrative: cleaned, rejected: null };
}
