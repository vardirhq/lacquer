/** Entry point of the Match loudness page: loads the styles and wires the page together. */

import "./styles/base.css";
import "./ui/navigation";
import "./styles/components.css";
import "./styles/views.css";
import "./styles/motion.css";
import "./styles/level.css";
import { initLevelPage } from "./ui/level/page";
import { registerOffline } from "./lib/offline";
import { relaxPickers } from "./lib/picker";

initLevelPage();
registerOffline();
relaxPickers();
