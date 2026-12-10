/** The app's state, in one place. UI modules read and write it here. */

import { autoSettings, type Listening, type Report, type Settings, type StyleIndex } from "./engine/protocol";
import { Player, type Decoded, type Stereo } from "./lib/audio";

export interface AppState {
  fileName: string;
  original?: Decoded;
  reference?: Decoded & { name: string };
  mastered?: Stereo;
  report?: Report;
  /** What auto mode heard in the current file. */
  listening?: Listening;
  /** What the Adjust chips show. */
  settings?: Settings;
  /** What the current master was made with. */
  masteredWith?: Settings;
}

export const app: AppState = { fileName: "" };
export const player = new Player();

/** Auto mode's settings for a style, for the current file. */
export const autoFor = (style: StyleIndex): Settings => autoSettings(app.listening!, style, !!app.reference);

/** Display names, by style index. */
export const STYLE_NAMES = ["Acoustic", "Pop", "Rock", "Beat-driven"];

/** Glue settings, by index. */
export const GLUE = [
  { name: "off", ratio: "" },
  { name: "gentle", ratio: "2:1" },
  { name: "firm", ratio: "3:1" },
];

/** Width settings, by index. */
export const WIDTH = ["As mixed", "Wider", "Widest"];
