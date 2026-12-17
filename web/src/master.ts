/** Entry point of the mastering page: loads the styles and wires up each part of the page. */

import "./styles/base.css";
import "./ui/navigation";
import "./styles/components.css";
import "./styles/views.css";
import "./styles/motion.css";
import "./styles/balance.css";
import "./styles/versions.css";
import { $ } from "./lib/dom";
import { app, player } from "./state";
import { isolate } from "./lib/isolate";
import { cancelAdjust, initAdjust } from "./ui/adjust";
import { initBalance, resetBalance } from "./ui/balance";
import { initLoad } from "./ui/load";
import { initPlayback, setPlaying } from "./ui/playback";
import { initProcessing } from "./ui/processing";
import { initReference } from "./ui/reference";
import { initResults } from "./ui/results";
import { initVersions, resetVersions } from "./ui/versions";
import { clearEmptyError, show, showEmptyError } from "./ui/views";
import { registerOffline } from "./lib/offline";
import { relaxPickers } from "./lib/picker";

initLoad();
initReference((message) => showEmptyError(message));
initProcessing();
initPlayback();
initAdjust();
initResults();
initBalance();
initVersions();
// Several CPU threads for Balance's split; the reload this may need happens only before a song is loaded.
void isolate(() => !app.original);

$("another").addEventListener("click", () => {
  cancelAdjust();
  resetBalance();
  resetVersions();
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
registerOffline();
relaxPickers();
