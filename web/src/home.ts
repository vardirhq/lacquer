/** Entry point of the home page: loads the styles and wires the page together. */

import "./styles/base.css";
import "./ui/navigation";
import "./ui/instruments";
import "./styles/components.css";
import "./styles/views.css";
import "./styles/home.css";
import { initHome } from "./ui/home";
import { registerOffline } from "./lib/offline";
import { relaxPickers } from "./lib/picker";

initHome();
registerOffline();
relaxPickers();
