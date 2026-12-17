/** Entry point of the Analyzer page: loads the styles and wires the page together. */

import "./styles/base.css";
import "./ui/navigation";
import "./styles/components.css";
import "./styles/views.css";
import "./styles/motion.css";
import "./styles/analyze.css";
import { initAnalyzer } from "./ui/analyze/page";
import { registerOffline } from "./lib/offline";
import { relaxPickers } from "./lib/picker";

initAnalyzer();
registerOffline();
relaxPickers();
