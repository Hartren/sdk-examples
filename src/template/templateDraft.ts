/**
 * The template that is open in the Template Builder demo, and the templates saved from it.
 *
 * The state lives outside the page component, so unsaved work and the saved list are still there after
 * visiting another demo. It is kept in memory only (never localStorage).
 *
 * Rules that protect the author's work:
 *  - Opening another template over unsaved changes, or saving over another template, asks first.
 *  - A removed section or field can be put back.
 *  - Changes made while a save is running stay unsaved.
 */
import type { SavedTemplate, TemplateSaveClient } from "./templateApi.ts";
import {
  addField,
  addSection,
  bumpVersion,
  previewValues,
  removeField,
  removeSection,
  starterTemplate,
  templateIdFor,
  templateProblems,
  updateMeta,
  validateForSign,
  type ReportTemplateDoc,
  type SignCheckResult,
  type StarterId,
  type TemplateField,
  type TemplateSection,
} from "./templateModel.ts";

/** A saved template with its content, so it can be opened again. */
export interface StoredTemplate extends SavedTemplate {
  readonly doc: ReportTemplateDoc;
  /** Library it was saved to: "mock", or the address of the live API. */
  readonly target: string;
}

export type OpenRequest = { readonly kind: "starter"; readonly id: StarterId } | { readonly kind: "saved"; readonly entry: StoredTemplate };

export type Question = { readonly kind: "discard"; readonly open: OpenRequest } | { readonly kind: "overwrite"; readonly existing: StoredTemplate };

export type Removed =
  | { readonly kind: "section"; readonly section: TemplateSection; readonly index: number }
  | { readonly kind: "field"; readonly sectionId: string; readonly field: TemplateField; readonly index: number };

export interface DraftState {
  /** The starter in use, or "" when a saved template is open. */
  readonly starter: StarterId | "";
  readonly doc: ReportTemplateDoc;
  /** Preview values the user typed. Fields without one show the template's default. */
  readonly typed: Readonly<Record<string, string>>;
  readonly dirty: boolean;
  /** True while the template id follows the title: until the first save, or until the id is typed by hand. */
  readonly idFollowsTitle: boolean;
  /** The last save of the open template. */
  readonly savedAs: StoredTemplate | null;
  readonly savedList: readonly StoredTemplate[];
  readonly signCheck: SignCheckResult | null;
  readonly removed: Removed | null;
  readonly question: Question | null;
  readonly saving: boolean;
  readonly saveError: string | null;
  readonly notice: string | null;
}

export interface SaveTarget {
  /** "mock", or the address of the live API. */
  readonly id: string;
  readonly client: TemplateSaveClient;
  /** Why this library cannot be used yet, for example a missing token. */
  readonly problem?: string;
}

export type SaveOutcome =
  | { readonly status: "saved"; readonly saved: StoredTemplate }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "asked" | "unchanged" | "busy" };

const newSuffix = (): string => Math.random().toString(36).slice(2, 8).padEnd(6, "0");

const NO_MESSAGES = { signCheck: null, question: null, saveError: null, notice: null } as const;

export class TemplateDraftStore {
  private state: DraftState;
  private suffix = newSuffix();
  /** Changes when another template is opened, so a running save knows that its template is gone. */
  private draftNo = 0;
  private readonly listeners = new Set<() => void>();

  constructor(starter: StarterId = "chest-ct") {
    this.state = { ...this.freshStarter(starter), savedList: [], saving: false };
  }

  readonly get = (): DraftState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<DraftState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  /** Each use of a starter is a new template, with its own id. */
  private freshStarter(id: StarterId): Omit<DraftState, "savedList" | "saving"> {
    this.suffix = newSuffix();
    this.draftNo += 1;
    const doc = starterTemplate(id);
    return {
      ...NO_MESSAGES,
      starter: id,
      doc: updateMeta(doc, { templateId: templateIdFor(doc.meta.title, this.suffix), created: new Date().toISOString() }),
      typed: {},
      dirty: false,
      idFollowsTitle: true,
      savedAs: null,
      removed: null,
    };
  }

  /* ---- Editing ---- */

  /** Every change of the template goes through here. */
  edit(next: ReportTemplateDoc, patch: Partial<DraftState> = {}): void {
    const { savedAs, doc } = this.state;
    // The first change after a save starts the next version, unless the author changes the version.
    const startsNext = savedAs !== null && next.meta.version === savedAs.version && doc.meta.version === savedAs.version;
    this.set({
      ...NO_MESSAGES,
      doc: startsNext ? updateMeta(next, { version: this.nextVersion(savedAs) }) : next,
      dirty: true,
      ...patch,
    });
  }

  /** The next version number that is not used yet. */
  private nextVersion(saved: StoredTemplate): string {
    const used = this.state.savedList.filter((s) => s.templateId === saved.templateId).map((s) => s.version);
    let version = bumpVersion(saved.version);
    while (used.includes(version)) version = bumpVersion(version);
    return version;
  }

  setTitle(title: string): void {
    const { doc, idFollowsTitle } = this.state;
    this.edit(updateMeta(doc, { title, ...(idFollowsTitle ? { templateId: templateIdFor(title, this.suffix) } : {}) }));
  }

  setTemplateId(templateId: string): void {
    this.edit(updateMeta(this.state.doc, { templateId }), { idFollowsTitle: false });
  }

  removeSection(sectionId: string): void {
    const { doc } = this.state;
    const index = doc.sections.findIndex((s) => s.id === sectionId);
    if (index >= 0) this.edit(removeSection(doc, sectionId), { removed: { kind: "section", section: doc.sections[index], index } });
  }

  removeField(sectionId: string, fieldId: string): void {
    const { doc } = this.state;
    const fields = doc.sections.find((s) => s.id === sectionId)?.fields ?? [];
    const index = fields.findIndex((f) => f.id === fieldId);
    if (index >= 0) this.edit(removeField(doc, sectionId, fieldId), { removed: { kind: "field", sectionId, field: fields[index], index } });
  }

  /** Puts the last removed section or field back. Changes made since then stay. */
  undoRemove(): void {
    const { doc, removed } = this.state;
    if (!removed) return;
    const next = removed.kind === "section" ? addSection(doc, removed.section, removed.index) : addField(doc, removed.sectionId, removed.field, removed.index);
    this.edit(next, { removed: null });
  }

  /* ---- Preview ---- */

  setValue(fieldId: string, value: string): void {
    this.set({ typed: { ...this.state.typed, [fieldId]: value }, signCheck: null });
  }

  /** Forget what was typed for one field, for example when its type changes. */
  clearValue(fieldId: string): void {
    const { [fieldId]: _dropped, ...typed } = this.state.typed;
    this.set({ typed });
  }

  resetPreview(): void {
    this.set({ typed: {}, signCheck: null });
  }

  validate(): SignCheckResult {
    const signCheck = validateForSign(this.state.doc, previewValues(this.state.doc, this.state.typed));
    this.set({ signCheck });
    return signCheck;
  }

  /* ---- Opening another template ---- */

  /** Opens a starter or a saved template. Asks first when there are unsaved changes. Returns true when it was opened. */
  open(request: OpenRequest, discard = false): boolean {
    if (this.state.dirty && !discard) {
      this.set({ question: { kind: "discard", open: request } });
      return false;
    }
    if (request.kind === "starter") {
      this.set(this.freshStarter(request.id));
      return true;
    }
    this.draftNo += 1;
    this.set({
      ...NO_MESSAGES,
      starter: "",
      doc: request.entry.doc,
      typed: {},
      dirty: false,
      idFollowsTitle: false,
      savedAs: request.entry,
      removed: null,
    });
    return true;
  }

  dismissQuestion(): void {
    this.set({ question: null });
  }

  /* ---- Saving ---- */

  /** The saved template that this save would replace by surprise, if any. */
  private conflict(target: string): StoredTemplate | undefined {
    const { doc, savedAs, savedList } = this.state;
    // Newest first.
    const same = savedList.filter((s) => s.target === target && s.templateId === doc.meta.templateId.trim());
    const sameVersion = same.find((s) => s.version === doc.meta.version);
    if (sameVersion || same.length === 0) return sameVersion;
    return same[0].title !== doc.meta.title || savedAs?.templateId !== same[0].templateId ? same[0] : undefined;
  }

  async save(target: SaveTarget, answer?: "replace" | "new"): Promise<SaveOutcome> {
    if (this.state.saving) return { status: "busy" };
    const { savedAs, dirty } = this.state;
    if (answer === "new") {
      this.suffix = newSuffix();
      const { doc } = this.state;
      this.set({
        doc: updateMeta(doc, { templateId: templateIdFor(doc.meta.title, this.suffix), version: "1.0", created: new Date().toISOString() }),
        savedAs: null,
        dirty: true,
      });
    } else if (savedAs && !dirty && savedAs.target === target.id) {
      this.set({ ...NO_MESSAGES, notice: "Nothing has changed since v" + savedAs.version + ", so no new version was saved." });
      return { status: "unchanged" };
    }
    if (target.problem) return this.fail(target.problem);
    const sent = this.state.doc;
    const problems = templateProblems(sent);
    if (problems.length > 0) return this.fail(problems.join(" "));
    const existing = answer ? undefined : this.conflict(target.id);
    if (existing) {
      this.set({ question: { kind: "overwrite", existing }, saveError: null, notice: null });
      return { status: "asked" };
    }

    const draftNo = this.draftNo;
    this.set({ saving: true, question: null, saveError: null, notice: null });
    try {
      const saved: StoredTemplate = { ...(await target.client.saveTemplate(sent)), doc: sent, target: target.id };
      // A live library keeps one document per id. The mock keeps every version.
      const replaced = (s: StoredTemplate) =>
        s.target === saved.target && s.templateId === saved.templateId && (saved.mode === "live" || s.version === saved.version);
      this.set({ saving: false, savedList: [saved, ...this.state.savedList.filter((s) => !replaced(s))] });
      if (draftNo === this.draftNo) this.afterSave(sent, saved);
      return { status: "saved", saved };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.set({ saving: false });
      if (draftNo === this.draftNo) return this.fail(message);
      this.set({ notice: '"' + sent.meta.title + '" was not saved: ' + message });
      return { status: "failed", message };
    }
  }

  private fail(message: string): SaveOutcome {
    this.set({ saveError: message, question: null, notice: null });
    return { status: "failed", message };
  }

  private afterSave(sent: ReportTemplateDoc, saved: StoredTemplate): void {
    const { doc, idFollowsTitle } = this.state;
    if (doc === sent) {
      this.set({ savedAs: saved, dirty: false, idFollowsTitle: false });
      return;
    }
    // Changed while the save was running: still the same template, but not saved yet.
    this.set({
      savedAs: saved,
      dirty: true,
      idFollowsTitle: false,
      doc: updateMeta(doc, {
        ...(idFollowsTitle ? { templateId: saved.templateId } : {}),
        ...(doc.meta.version === saved.version ? { version: this.nextVersion(saved) } : {}),
      }),
    });
  }
}
