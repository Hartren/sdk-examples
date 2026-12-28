export interface TranscriptChunk {
  readonly id: string;
  readonly text: string;
  /** Not known for an uploaded audio file. */
  readonly timestampSec?: number;
  readonly confidence?: number;
  /** Set when the text comes from an uploaded audio file. */
  readonly fileName?: string;
}

export type ReportSectionKey = "indication" | "findings" | "impression" | "recommendation";

export interface AssistantReportState {
  readonly indication: string;
  readonly findings: string;
  readonly impression: string;
  readonly recommendation: string;
}

export interface AssistantSuggestion {
  readonly section: ReportSectionKey;
  readonly label: string;
  readonly text: string;
}

export interface AssistantMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly suggestion?: AssistantSuggestion;
}

export const DICTATION_CHUNKS: readonly TranscriptChunk[] = [
  {
    id: "chk-1",
    timestampSec: 2,
    text: "Clinical indication: 58-year-old patient with persistent cough and prior incidental pulmonary nodule.",
    confidence: 0.99,
  },
  {
    id: "chk-2",
    timestampSec: 7,
    text: "Lungs and airways: There is an 8 millimeter solid non-calcified pulmonary nodule in the right upper lobe, series 3 image 42, unchanged from prior.",
    confidence: 0.98,
  },
  {
    id: "chk-3",
    timestampSec: 13,
    text: "No focal consolidation, pleural effusion, or pneumothorax. Central airways are patent.",
    confidence: 0.99,
  },
  {
    id: "chk-4",
    timestampSec: 18,
    text: "Heart size is normal without pericardial effusion. No mediastinal or hilar lymphadenopathy.",
    confidence: 0.97,
  },
  {
    id: "chk-5",
    timestampSec: 24,
    text: "Impression: Stable 8 millimeter right upper lobe solid nodule. Recommend follow-up low-dose chest CT in 6 to 12 months.",
    confidence: 0.99,
  },
];

/** The Mock transcript of every uploaded audio file. */
export const MOCK_AUDIO_TEXT =
  "8 mm solid pulmonary nodule in the right upper lobe, stable compared with prior chest CT. No pleural effusion or pneumothorax.";

export const SECTION_LABELS: Readonly<Record<ReportSectionKey, string>> = {
  indication: "Indication",
  findings: "Findings",
  impression: "Impression",
  recommendation: "Recommendation",
};

export const QUICK_COMMANDS: readonly { readonly id: string; readonly label: string; readonly prompt: string }[] = [
  {
    id: "insert-nodule",
    label: "Insert RUL nodule into Findings",
    prompt: "Format the dictated right upper lobe nodule and clear lung fields for the Findings section.",
  },
  {
    id: "fleischner",
    label: "Draft Fleischner follow-up",
    prompt: "Draft a Fleischner Society follow-up recommendation for a solitary 8 mm solid nodule.",
  },
  {
    id: "summarize-impression",
    label: "Summarize Impression",
    prompt: "Summarize the transcript into a concise numbered Impression.",
  },
  {
    id: "check-missing",
    label: "Check missing details",
    prompt: "Check the current report draft for missing comparison date or measurement details.",
  },
];

export function createInitialAssistantReport(): AssistantReportState {
  return {
    indication: "Persistent cough; follow-up of incidental pulmonary nodule.",
    findings: "",
    impression: "",
    recommendation: "",
  };
}

/** A line without its number, for comparing. */
const lineKey = (line: string): string =>
  line
    .replace(/^\s*\d+[.)]\s*/, "")
    .replace(/\s+/g, " ")
    .replace(/[\s.]+$/, "")
    .trim()
    .toLowerCase();

/** True when `longer` is the same line as `shorter`, or the same line with more text after it. */
function extendsLine(longer: string, shorter: string): boolean {
  if (longer === shorter) return true;
  return shorter.length >= 20 && longer.startsWith(shorter) && !/[a-z0-9]/.test(longer[shorter.length]);
}

/**
 * Adds a suggestion to its section. Lines that are already there are not added again, a line that the
 * suggestion completes is replaced, and numbered lists continue their numbering.
 * Returns the same report when there is nothing to add.
 */
export function applySuggestionToReport(
  report: AssistantReportState,
  suggestion: AssistantSuggestion
): AssistantReportState {
  const existing = report[suggestion.section].trimEnd();
  const lines = existing ? existing.split("\n") : [];
  let changed = false;
  for (const line of suggestion.text.split("\n")) {
    const key = lineKey(line);
    if (!key || lines.some((l) => extendsLine(lineKey(l), key))) continue;
    changed = true;
    const numbered = /^\s*\d+[.)]\s*/.test(line);
    const body = line.replace(/^\s*\d+[.)]\s*/, "");
    const shorter = lines.findIndex((l) => lineKey(l) !== "" && extendsLine(key, lineKey(l)));
    if (shorter >= 0) {
      lines[shorter] = (/^\s*\d+[.)]\s*/.exec(lines[shorter])?.[0] ?? "") + body;
    } else if (numbered) {
      const last = Math.max(0, ...lines.map((l) => Number(/^\s*(\d+)[.)]/.exec(l)?.[1] ?? 0)));
      lines.push(last + 1 + ". " + body);
    } else {
      lines.push(line);
    }
  }
  return changed ? { ...report, [suggestion.section]: lines.join("\n") } : report;
}

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
const DATE = new RegExp(
  "\\b(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4}|" + MONTH + " (?:\\d{1,2},? )?\\d{4}|\\d{1,2} " + MONTH + " \\d{4})\\b",
  "i"
);

/** What the report draft still needs: empty sections, a measurement and the date of the prior exam. */
export function missingDetails(report: AssistantReportState): string[] {
  const missing = (Object.keys(SECTION_LABELS) as ReportSectionKey[])
    .filter((key) => !report[key].trim())
    .map((key) => SECTION_LABELS[key] + " section is currently empty");
  if (report.findings.trim() && !/\d\s*(?:mm|cm|millimet|centimet)/i.test(report.findings)) {
    missing.push("No measurement in Findings");
  }
  const dated = Object.values(report).some((text: string) =>
    text.split("\n").some((line) => /\b(?:compar|prior|previous)/i.test(line) && DATE.test(line))
  );
  if (!dated) missing.push("No explicit prior comparison exam date referenced");
  return missing;
}

/** Which parts of the sample dictation are in the transcript. */
function dictatedParts(transcript: string) {
  const has = (id: string) => transcript.includes(DICTATION_CHUNKS.find((c) => c.id === id)!.text);
  return { nodule: has("chk-2"), lungs: has("chk-3"), heart: has("chk-4"), audio: transcript.includes(MOCK_AUDIO_TEXT) };
}

const NOT_DICTATED =
  "I can't find any findings in the dictation yet, so there is nothing to draft. Stream the dictation or upload an audio file first.";
const NOT_SUPPORTED =
  "This is the built-in Mock Assistant. It can only answer the four sample requests above, about the dictated 8 mm nodule, so nothing was changed. Switch to the Live API for other questions.";

/** The Mock answers are fixed text about one nodule, so a request about anything else must not get them. */
function isAboutSomethingElse(q: string): boolean {
  if (/\b(?:delete|remove|erase|undo)\b|^(?:please )?clear\b/.test(q)) return true;
  if (/\b(?:left|lower|middle|part-solid|subsolid|ground[- ]glass|liver|hepatic|kidney|renal|brain|spine|cyst|fracture)\b/.test(q)) return true;
  return [...q.matchAll(/(\d+(?:\.\d+)?)\s*(mm|cm|millimet|centimet)/g)].some(([, n, unit]) => Number(n) * (unit.startsWith("c") ? 10 : 1) !== 8);
}

export function runMockAssistantTurn(
  prompt: string,
  transcript: string,
  report: AssistantReportState
): { reply: string; suggestion?: AssistantSuggestion } {
  const q = prompt.trim().toLowerCase();
  const said = dictatedParts(transcript);

  if (isAboutSomethingElse(q)) return { reply: NOT_SUPPORTED };

  if (/\b(?:missing|check|audit)\b/.test(q)) {
    const missing = missingDetails(report);
    return {
      reply:
        "Draft completeness check:\n" +
        (missing.length > 0
          ? missing.map((m, i) => `${i + 1}. ${m}.`).join("\n")
          : "All four sections have text, with a measurement and a comparison date. Review them before signing."),
    };
  }

  if (/fleischner|\brecommend|follow[- ]?up/.test(q)) {
    if (!said.nodule && !said.audio && !/\b8\s*(?:mm|millimet)/.test(q)) return { reply: NOT_DICTATED };
    const text =
      "Consider follow-up low-dose chest CT in 6-12 months (or PET/CT / tissue sampling depending on clinical risk) per Fleischner Society 2017 guidelines for a solitary solid nodule >= 8 mm.";
    return {
      reply:
        "For a solitary solid pulmonary nodule measuring 8 mm in an adult without known malignancy, Fleischner Society guidelines suggest a 3-month CT, PET/CT, or tissue sampling — or 6-12 month surveillance when stability is confirmed. Review and adjust to the patient's risk profile before signing.",
      suggestion: { section: "recommendation", label: "Insert into Recommendation", text },
    };
  }

  if (/\bimpression\b|\bsummar/.test(q)) {
    const items: string[] = [];
    if (said.nodule) items.push("Stable 8 mm solid pulmonary nodule in the right upper lobe (series 3, image 42).");
    else if (said.audio) items.push("Stable 8 mm solid pulmonary nodule in the right upper lobe.");
    // Needs both the lung and the heart line.
    if (said.lungs && said.heart) items.push("No acute cardiopulmonary abnormality, consolidation, or pleural effusion.");
    if (items.length === 0) return { reply: NOT_DICTATED };
    return {
      reply: "Here is a concise numbered Impression drafted from the current dictation transcript:",
      suggestion: {
        section: "impression",
        label: "Insert into Impression",
        text: items.map((item, i) => `${i + 1}. ${item}`).join("\n"),
      },
    };
  }

  if (/\b(?:format|insert|structure|draft|write|add|put)\b/.test(q) && /\b(?:nodule|dictat\w*|findings)\b/.test(q)) {
    const lungs: string[] = [];
    if (said.nodule) lungs.push("8 mm solid non-calcified pulmonary nodule in the right upper lobe (series 3, image 42), unchanged.");
    else if (said.audio) lungs.push("8 mm solid pulmonary nodule in the right upper lobe, stable compared with prior chest CT.");
    if (said.lungs) lungs.push("Central airways are patent. No focal consolidation, pleural effusion, or pneumothorax.");
    else if (said.audio) lungs.push("No pleural effusion or pneumothorax.");
    const lines: string[] = [];
    if (lungs.length > 0) lines.push("Lungs and Airways: " + lungs.join(" "));
    if (said.heart) {
      lines.push("Heart and Mediastinum: Normal cardiac silhouette without pericardial effusion or mediastinal lymphadenopathy.");
    }
    if (lines.length === 0) return { reply: NOT_DICTATED };
    return {
      reply:
        "Structured the dictated chest findings into Findings language ready for review. AI drafts assist; verify against the images before signing.",
      suggestion: { section: "findings", label: "Insert into Findings", text: lines.join("\n") },
    };
  }

  return { reply: NOT_SUPPORTED };
}
