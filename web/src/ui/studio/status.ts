/** The status line at the foot of the Studio page. */

import { $ } from "../../lib/dom";

export function status(text: string): void {
  $("studio-status").textContent = text;
}
