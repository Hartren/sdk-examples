import { useMemo, useState } from "react";
import { DemoHeader } from "./DemoHeader.tsx";
import { EventLog } from "../shared/bus.ts";
import { EventLogDrawer } from "../shared/EventLogDrawer.tsx";
import {
  SAMPLE_CHEST_CT_REPORT,
  activeLinks,
  buildTid1500,
  measurementLabel,
  measurementOf,
  type LinkState,
  type ReportDataItem,
  type SrTreeNode,
} from "../dicomSr/dicomSrModel.ts";
import { downloadBlob } from "../dicomSr/dicomSrApi.ts";
import { draftLetterText, draftProblems, impressionDiffers, isMismatch } from "../dicomSr/draftText.ts";
import { parseDicomSrBuffer } from "../dicomSr/dicomSrParser.ts";

type Step = "report-data" | "draft" | "export";

interface DraftSentence {
  findingId: string | null;
  text: string;
}

function cloneItems(): ReportDataItem[] {
  return SAMPLE_CHEST_CT_REPORT.items.map((i) => ({ ...i, links: i.links?.map((l) => ({ ...l })) }));
}

function findInTree(node: SrTreeNode, pred: (n: SrTreeNode) => boolean, out: SrTreeNode[] = []): SrTreeNode[] {
  if (pred(node)) out.push(node);
  for (const c of node.children ?? []) findInTree(c, pred, out);
  return out;
}

export function DicomSrFindingLinksDemo() {
  const log = useMemo(() => new EventLog(), []);
  const [items, setItems] = useState<ReportDataItem[]>(cloneItems);
  const [signed, setSigned] = useState(false);
  const [step, setStep] = useState<Step>("report-data");
  const [draft, setDraft] = useState<DraftSentence[] | null>(null);
  const [exported, setExported] = useState<{ fileName: string; bytes: Uint8Array; groups: { tracking: string; finding: string | null }[]; parsedLinks: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  const findings = items.filter((i) => i.itemType === "Finding");
  const measurements = items.filter((i) => i.itemType === "Measurement");
  const links = activeLinks(items, signed);

  /** Any change makes the last export, and the last check before it, out of date. */
  function clearExport() {
    setExported(null);
    setProblems([]);
  }

  function setLinkState(findingId: string, linkId: string, state: LinkState) {
    setItems((prev) => prev.map((f) => (f.itemID === findingId ? { ...f, links: f.links?.map((l) => (l.linkId === linkId ? { ...l, state } : l)) } : f)));
    clearExport();
    log.push("reporting", "link:" + state, { findingId, linkId });
  }

  function editSentence(findingId: string, text: string) {
    setDraft((prev) => prev?.map((s) => (s.findingId === findingId ? { ...s, text } : s)) ?? prev);
    setItems((prev) => prev.map((f) => (f.itemID === findingId ? { ...f, itemText: text } : f)));
    clearExport();
  }

  function editImpression(itemId: string, text: string) {
    setItems((prev) => prev.map((i) => (i.itemID === itemId ? { ...i, itemText: text } : i)));
    clearExport();
  }

  function generate() {
    // Generate writes the finding-measurement links into the draft: each linked finding sentence
    // carries data-finding-link / data-measurement / data-link-state.
    const sentences: DraftSentence[] = findings.map((f) => ({ findingId: f.itemID, text: f.itemText }));
    sentences.push({ findingId: null, text: "Ascending aorta measures 3.4 cm." });
    setDraft(sentences);
    setStep("draft");
    clearExport();
    log.push("reporting", "generate", { linkedSentences: links.length });
  }

  async function exportSr(confirmed: boolean) {
    const sentences = (draft ?? []).map((s) => s.text);
    const found = draftProblems(items, signed, sentences);
    if (found.length > 0 && !confirmed) {
      clearExport();
      setProblems(found);
      log.push("reporting", "dicom-sr:check", { problems: found.length });
      return;
    }
    setProblems([]);
    setBusy(true);
    try {
      const report = { ...SAMPLE_CHEST_CT_REPORT, items, signed, letterText: draftLetterText(items, sentences) };
      const built = await buildTid1500(report);
      const groups = findInTree(built.tree, (n) => n.label === "Measurement Group").map((g) => ({
        tracking: g.children?.find((c) => c.label === "Tracking Identifier")?.value ?? "",
        finding: g.children?.find((c) => c.label === "Finding")?.value ?? null,
      }));
      // Read the exported file back with the SR parser to show the links survived the round trip.
      const parsed = parseDicomSrBuffer(built.bytes);
      setExported({ fileName: built.fileName, bytes: built.bytes, groups, parsedLinks: parsed.measurements.map((m) => m.name + ": " + m.value + " " + m.unit) });
      setStep("export");
      log.push("api", "dicom-sr:export", { fileName: built.fileName, links: built.linkCount });
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setItems(cloneItems());
    setDraft(null);
    clearExport();
    setSigned(false);
    setStep("report-data");
  }

  const impressions = items.filter((i) => i.itemType === "Impression");
  const sentences = (draft ?? []).map((s) => s.text);

  const linkFor = (findingId: string) => {
    const f = items.find((i) => i.itemID === findingId);
    return (f?.links ?? []).find((l) => l.state !== "rejected" && !(signed && l.state !== "linked"));
  };

  return (
    <div className="demo-page">
      <DemoHeader
        title="Finding-Measurement Links"
        subtitle="Measurements linked to report findings stay linked through draft generation and DICOM SR export. Confirm, reject, or edit links and follow them step by step."
      >
        <button className="btn small" onClick={reset}>Reset</button>
      </DemoHeader>

      <ol className="sr-steps" aria-label="Steps">
        {(["report-data", "draft", "export"] as Step[]).map((s, i) => (
          <li key={s} className={step === s ? "active" : ""}>
            {i + 1}. {s === "report-data" ? "Report Data links" : s === "draft" ? "Generated draft" : "DICOM SR export"}
          </li>
        ))}
      </ol>

      <div className="comp-grid-3">
        <section className="comp-card">
          <h3>1. Report Data links</h3>
          <label className="sr-check">
            <input type="checkbox" checked={signed} onChange={(e) => { setSigned(e.target.checked); clearExport(); }} data-testid="links-signed" /> Report is signed (only confirmed “linked” links are exported)
          </label>
          <ul className="sr-candidates" data-testid="links-findings">
            {findings.map((f) => (
              <li key={f.itemID} className="sr-candidate">
                <div className="sr-candidate-main">
                  <strong>{f.itemText}</strong>
                  {(f.links ?? []).length === 0 && <span className="muted small">No linked measurement</span>}
                  {(f.links ?? []).map((l) => {
                    const m = items.find((i) => i.itemID === l.measurementItemId);
                    return (
                      <span key={l.linkId} className="small">
                        🔗 {m ? measurementLabel(measurementOf(m)) : l.measurementItemId} · <span className={"sr-state " + l.state}>{l.state}</span> · by {l.method}
                      </span>
                    );
                  })}
                </div>
                {(f.links ?? []).map((l) => (
                  <span key={l.linkId} className="comp-actions">
                    {l.state !== "linked" && <button className="btn small" onClick={() => setLinkState(f.itemID, l.linkId, "linked")}>Confirm</button>}
                    {l.state !== "rejected" ? (
                      <button className="btn small" onClick={() => setLinkState(f.itemID, l.linkId, "rejected")}>Reject</button>
                    ) : (
                      <button className="btn small" onClick={() => setLinkState(f.itemID, l.linkId, "suggested")}>Restore</button>
                    )}
                  </span>
                ))}
              </li>
            ))}
          </ul>
          <p className="muted small">Measurements: {measurements.map((m) => measurementLabel(measurementOf(m))).join("; ")}</p>
          <div className="comp-actions">
            <button className="btn primary" onClick={generate} data-testid="links-generate">Generate draft</button>
          </div>
        </section>

        <section className="comp-card">
          <h3>2. Generated draft</h3>
          {!draft ? (
            <p className="muted small">Click Generate draft. Linked finding sentences are marked in the letter and saved with it.</p>
          ) : (
            <article className="printable-sheet sr-letter" data-testid="links-draft">
              <h4>FINDINGS</h4>
              {draft.map((s, i) => {
                const link = s.findingId ? linkFor(s.findingId) : undefined;
                const m = link ? items.find((x) => x.itemID === link.measurementItemId) : undefined;
                const mismatch = link ? isMismatch(s.text, m) : false;
                return (
                  <p key={i}>
                    {link && s.findingId ? (
                      <span
                        className={"finding-link" + (mismatch ? " mismatch" : "")}
                        data-finding-link={link.linkId}
                        data-measurement={link.measurementItemId}
                        data-link-state={link.state}
                        data-link-mismatch={mismatch ? "true" : undefined}
                        title={(link.state === "suggested" ? "Suggested: " : "Linked: ") + (m ? measurementLabel(measurementOf(m)) : "")}
                        contentEditable
                        suppressContentEditableWarning
                        onBlur={(e) => editSentence(s.findingId!, e.currentTarget.textContent ?? "")}
                      >
                        {s.text}
                      </span>
                    ) : (
                      s.text
                    )}
                    {mismatch && <span className="finding-link-flag small"> ⚠ The text no longer matches this measurement.</span>}
                  </p>
                );
              })}
              <h4>IMPRESSION</h4>
              {impressions.map((i) => {
                const differs = impressionDiffers(i.itemText, sentences);
                return (
                  <p key={i.itemID}>
                    <span
                      className={"finding-link" + (differs ? " mismatch" : "")}
                      contentEditable
                      suppressContentEditableWarning
                      onBlur={(e) => editImpression(i.itemID, e.currentTarget.textContent ?? "")}
                      data-testid="links-impression"
                    >
                      {i.itemText}
                    </span>
                    {differs && <span className="finding-link-flag small"> ⚠ This size is not in the findings.</span>}
                  </p>
                );
              })}
            </article>
          )}
          {draft && <p className="muted small">Click a highlighted sentence or the impression to edit it. Changing a size flags a mismatch instead of dropping the link, and the export asks you to check it.</p>}
          {problems.length > 0 && (
            <div className="alert error" role="alert" data-testid="links-problems">
              <strong>Not exported yet. The report contradicts itself:</strong>
              <ul className="comp-list">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
              <p>Correct the text, or export the draft as it is.</p>
              <button className="btn small" disabled={busy} onClick={() => exportSr(true)} data-testid="links-export-anyway">Export anyway</button>
            </div>
          )}
          <div className="comp-actions">
            <button className="btn primary" disabled={!draft || busy} onClick={() => exportSr(false)} data-testid="links-export">Export DICOM SR</button>
          </div>
        </section>

        <section className="comp-card">
          <h3>3. DICOM SR export</h3>
          {!exported ? (
            <p className="muted small">Export writes each linked finding into its measurement’s Measurement Group as Comment (121106, DCM).</p>
          ) : (
            <>
              <p className="small">
                <strong>{exported.fileName}</strong> · {exported.bytes.length} bytes · {links.length} active link{links.length === 1 ? "" : "s"}
              </p>
              <ul className="comp-list" data-testid="links-export-groups">
                {exported.groups.map((g, i) => {
                  const m = measurements[i];
                  const linkedFinding = links.find((l) => l.link.measurementItemId === m?.itemID)?.finding.itemText;
                  return (
                    <li key={i}>
                      <strong>{g.tracking}</strong>: {g.finding ?? "—"}{" "}
                      {linkedFinding ? <span className="pill ok">linked finding</span> : <span className="pill">location label</span>}
                    </li>
                  );
                })}
              </ul>
              <details>
                <summary className="small">Measurements read back from the exported .dcm</summary>
                <ul className="comp-list">{exported.parsedLinks.map((t, i) => <li key={i}>{t}</li>)}</ul>
              </details>
              <div className="comp-actions">
                <button className="btn small" onClick={() => downloadBlob(new Blob([exported.bytes as BlobPart], { type: "application/dicom" }), exported.fileName)}>Download .dcm</button>
              </div>
            </>
          )}
        </section>
      </div>

      <EventLogDrawer log={log} />
    </div>
  );
}
