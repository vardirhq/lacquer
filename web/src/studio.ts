/** Entry point of the Studio page: loads the styles and wires the page together. */

import "./styles/base.css";
import "./ui/navigation";
import "./styles/components.css";
import "./styles/views.css";
import "./styles/studio.css";
import "./styles/studio-mobile.css";
import "./styles/studio-library.css";
import "./styles/motion.css";
import { initStudio } from "./ui/studio/page";
import { registerOffline } from "./lib/offline";
import { relaxPickers } from "./lib/picker";

initStudio();
registerOffline();
relaxPickers();
