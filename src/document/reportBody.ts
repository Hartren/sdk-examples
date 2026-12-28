/** Reads the sections out of the HTML body of a report. No text is left out. */
import type { ReportSection } from "./documentModel.ts";

export type SectionField = "indication" | "technique" | "findings" | "impression" | "recommendation";

export interface ParsedSections {
  readonly fields: Partial<Record<SectionField, string>>;
  readonly other: ReportSection[];
}

const HEADINGS: readonly (readonly [SectionField, RegExp])[] = [
  ["indication", /^(?:clinical )?(?:indications?|history|information)$|^reason for (?:the )?(?:exam|examination|study)$/],
  ["technique", /^techniques?$/],
  ["findings", /^findings?$/],
  ["impression", /^(?:impressions?|conclusions?)$/],
  ["recommendation", /^recommendations?$/],
];

const cleanTitle = (title: string): string => title.replace(/\s+/g, " ").replace(/[\s:]+$/, "").trim();

/** The report field for a heading such as "FINDINGS:" or "Clinical Indication", or null. */
export function sectionField(title: string): SectionField | null {
  const name = cleanTitle(title).toLowerCase();
  return HEADINGS.find(([, pattern]) => pattern.test(name))?.[0] ?? null;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "·",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", deg: "°", plusmn: "±", times: "×", micro: "µ", le: "≤", ge: "≥", frac12: "½",
  sup2: "²", sup3: "³", alpha: "α", beta: "β", gamma: "γ", rarr: "→", larr: "←",
  auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", ntilde: "ñ",
};

/** One pass, so that "&amp;lt;" becomes "&lt;" and not "<". */
function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]*));/gi, (all, dec?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? all;
    const code = dec ? Number(dec) : parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : all;
  });
}

/** Marks a heading line: the marker, the level from 1 to 7, and the title. */
const MARK = "\u0001";

function toLines(html: string): string[] {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->|<(style|script)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/\s*\n\s*/g, " ")
      .replace(/<\/t[dh]>\s*(?=<t[dh]\b)/gi, " | ")
      .replace(/<br\s*\/?>|<hr\s*\/?>|<\/?(?:p|div|li|ul|ol|table|tr|section|article|header|footer|pre|blockquote|h[1-6])\b[^>]*>/gi, "\n")
      .replace(/<[^>]*>/g, "")
  )
    .split("\n")
    .map((line) => line.replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);
}

export const htmlToText = (html: string): string => toLines(html).join("\n");

/** Splits a report body at its headings. Lines for which `skip` is true are left out. */
export function parseReportBody(html: string, skip: (line: string) => boolean = () => false): ParsedSections {
  const plain = (s: string) => toLines(s).join(" ");
  const marked = html
    .replaceAll(MARK, "")
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_all, level: string, title: string) => `<p>${MARK}${level}${title}</p>`)
    // A bold section name at the start of a paragraph is a heading too.
    .replace(/<(p|div)\b[^>]*>\s*<(strong|b)\b[^>]*>([^<]*)<\/\2>\s*:?/gi, (all, tag: string, _bold: string, title: string) =>
      sectionField(plain(title)) ? `<p>${MARK}7${title}</p><${tag}>` : all
    );

  const parsed: ParsedSections = { fields: {}, other: [] };
  let field: SectionField | null = null;
  let level = 0;
  let title = "";
  const add = (text: string) => {
    if (field) {
      parsed.fields[field] = [parsed.fields[field], text].filter(Boolean).join("\n");
      return;
    }
    const name = title || "Report text";
    const last = parsed.other.at(-1);
    if (last?.title === name) parsed.other[parsed.other.length - 1] = { title: name, text: last.text + "\n" + text };
    else parsed.other.push({ title: name, text });
  };
  const open = (heading: string, newLevel: number) => {
    field = sectionField(heading);
    title = cleanTitle(heading);
    level = newLevel;
  };

  for (const line of toLines(marked)) {
    if (skip(line)) continue;
    if (line.startsWith(MARK)) {
      const heading = line.slice(2).trim();
      const newLevel = Number(line[1]);
      if (!heading) continue;
      // A smaller heading inside a section, such as "Lungs" under "Findings", is part of its text.
      if (!sectionField(heading) && field && newLevel > level) add(heading);
      else open(heading, newLevel);
      continue;
    }
    // "FINDINGS: The lungs are clear." in plain text. Only capitals, so that normal sentences stay together.
    const inline = /^([A-Z][A-Z ]+?)(?::\s*(.*))?$/.exec(line);
    if (inline && sectionField(inline[1])) {
      open(inline[1], 7);
      if (inline[2]) add(inline[2]);
      continue;
    }
    add(line);
  }
  return parsed;
}
