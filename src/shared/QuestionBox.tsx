import type { ReactNode } from "react";

/** A question inside the page. Browser dialogs are blocked in embedded frames, such as the docs. */
export function QuestionBox({ text, cancel, onCancel, children }: { text: string; cancel: string; onCancel: () => void; children: ReactNode }) {
  return (
    <div className="alert info tb-question" role="alertdialog" aria-label={text} data-testid="tb-question" onKeyDown={(e) => e.key === "Escape" && onCancel()}>
      <span>{text}</span>
      <div className="chips">
        <button type="button" className="btn small" autoFocus onClick={onCancel}>
          {cancel}
        </button>
        {children}
      </div>
    </div>
  );
}
