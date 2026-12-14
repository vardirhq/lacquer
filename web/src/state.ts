/** The app's state, in one place. UI modules read and write it here. */

import { autoSettings, type Listening, type Report, type Settings, type StyleIndex } from "./engine/protocol";
import { Player, type Decoded, type Stereo } from "./lib/audio";

export interface AppState {
  fileName: string;
  original?: Decoded;
  reference?: Decoded & { name: string };
  mastered?: Stereo;
  /** The prior master pinned to the left playback button during revision comparisons. */
  comparison?: { audio: Stereo; levels: Report["output"] };
  /** Loudness and peaks of the song as loaded, which Original plays: the engine's input differs after Balance. */
  originalLevels?: Report["input"];
  report?: Report;
  /** What auto mode heard in the current file. */
  listening?: Listening;
  /** What the Adjust chips show. */
  settings?: Settings;
  /** What the current master was made with. */
  masteredWith?: Settings;
  /** The song with its parts rebalanced (ui/balance.ts), which mastering starts from instead of the original. */
  balanced?: { of: Decoded; audio: Stereo; text: string };
  /** The balance line of the master running or shown. */
  balanceUsed?: string;
}

export const app: AppState = { fileName: "" };
export const player = new Player();

/** Auto mode's settings for a style, for the current file. */
export const autoFor = (style: StyleIndex): Settings => autoSettings(app.listening!, style, !!app.reference);

export { STYLE_NAMES } from "./engine/protocol";

/** Glue settings, by index. */
export const GLUE = [
  { name: "off", ratio: "" },
  { name: "gentle", ratio: "2:1" },
  { name: "firm", ratio: "3:1" },
];

/** Width settings, by index. */
export const WIDTH = ["As mixed", "Wider", "Widest"];
