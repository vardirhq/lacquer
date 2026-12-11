/** Entry point of the mastering page: loads the styles and wires up each part of the page. */

import "./styles/base.css";
import "./styles/components.css";
import "./styles/views.css";
import "./styles/motion.css";
import { $ } from "./lib/dom";
import { app, player } from "./state";
import { cancelAdjust, initAdjust } from "./ui/adjust";
import { initLoad } from "./ui/load";
import { initPlayback, setPlaying } from "./ui/playback";
import { initProcessing } from "./ui/processing";
import { initReference } from "./ui/reference";
import { initResults } from "./ui/results";
import { clearEmptyError, show, showEmptyError } from "./ui/views";

initLoad();
initReference((message) => showEmptyError(message));
initProcessing();
initPlayback();
initAdjust();
initResults();

$("another").addEventListener("click", () => {
  cancelAdjust();
  player.reset();
  setPlaying(false);
  Object.assign(app, {
    original: undefined,
    mastered: undefined,
    report: undefined,
    listening: undefined,
    settings: undefined,
    masteredWith: undefined,
  });
  $("traits").dataset.key = "";
  clearEmptyError();
  show("empty");
  $("choose").focus();
});
