/**
 * Keeps clips at another speed or pitch stretched: after every change, starts
 * the engine on any clip that needs a new copy, and says so on the status
 * line until they are done.
 */

import { prepareStretches, stretchFailed } from "../../studio/stretched";
import { onChange, studio } from "../../studio/state";
import { status } from "./status";
import { restart } from "./transport";

let busy = 0;

function show(left: number): void {
  if (left > 0) {
    const clips = left === 1 ? "1 clip" : `${left} clips`;
    status(`Stretching ${clips}… until then they play faster or slower, like tape.`);
  } else if (busy > 0) {
    status(
      stretchFailed()
        ? "Couldn't stretch a clip: the browser may be out of memory. It plays like tape."
        : "Stretched: every clip plays at its speed and pitch.",
    );
  }
  busy = left;
}

function prepare(): void {
  const left = prepareStretches(studio.project, () => {
    // Picks up the new copy if playing.
    restart();
    prepare();
  });
  if (left !== busy) show(left);
}

export function initStretching(): void {
  onChange(prepare);
}
