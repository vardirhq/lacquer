/** Entry point of the listening test page: loads the styles and wires its screens together. */

import "./styles/base.css";
import "./ui/navigation";
import "./styles/components.css";
import "./styles/views.css";
import "./styles/motion.css";
import "./styles/listen.css";
import { initDone, showDone } from "./ui/listen/done";
import { initLog } from "./ui/listen/log";
import { initSetup } from "./ui/listen/setup";
import { initTrial, showTrial } from "./ui/listen/trial";
import { show } from "./ui/listen/views";
import { registerOffline } from "./lib/offline";
import { relaxPickers } from "./lib/picker";

initLog();
initSetup(showTrial);
initTrial(showDone);
initDone(() => show("setup"));
registerOffline();
relaxPickers();
