/**
 * A yes-or-no question in the page's own dialog, instead of the browser's
 * confirm() box, which looks out of place and some installed apps block.
 * Escape or a click outside answers no.
 */

export interface Question {
  text: string;
  /** The button that answers yes, such as "Delete". */
  yes: string;
  /** The button that answers no; "Cancel" when not given. */
  no?: string;
  /** Shows the yes button as a warning, for something that can't be undone. */
  danger?: boolean;
}

function button(label: string, value: string, className: string): HTMLButtonElement {
  const b = Object.assign(document.createElement("button"), { type: "submit", value, className });
  b.textContent = label;
  return b;
}

export function ask(q: Question): Promise<boolean> {
  const dialog = Object.assign(document.createElement("dialog"), { className: "ask" });
  const form = Object.assign(document.createElement("form"), { method: "dialog" });
  const text = Object.assign(document.createElement("p"), { textContent: q.text });
  const row = Object.assign(document.createElement("div"), { className: "ask-actions" });
  const yes = button(q.yes, "yes", `btn btn-sm ${q.danger ? "btn-danger" : "btn-primary"}`);
  row.append(button(q.no ?? "Cancel", "no", "btn btn-ghost btn-sm"), yes);
  form.append(text, row);
  dialog.append(form);
  dialog.addEventListener("click", (e) => e.target === dialog && dialog.close("no"));
  document.body.append(dialog);
  dialog.showModal();
  yes.focus();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "yes");
      dialog.remove();
    });
  });
}
