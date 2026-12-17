/** Entry point of the Stems page: loads the styles and wires the page together. */

import "./styles/base.css";
import "./ui/navigation";
import "./styles/components.css";
import "./styles/views.css";
import "./styles/motion.css";
import "./styles/stems.css";
import { initStemsPage } from "./ui/stems/page";
import { registerOffline } from "./lib/offline";
import { relaxPickers } from "./lib/picker";

initStemsPage();
registerOffline();
relaxPickers();
