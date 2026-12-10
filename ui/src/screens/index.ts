// Registers every screen with the app shell.
import { registerScreen } from "../app";
import { Home } from "./Home";
import { Tasks } from "./Tasks";

registerScreen("home", Home);

registerScreen("tasks", Tasks);
import { Sprint } from "./Sprint";

registerScreen("sprint", Sprint);
import { Settings } from "./Settings";

registerScreen("settings", Settings);
import { Onboarding } from "./Onboarding";

registerScreen("onboarding", Onboarding);
import { MergeRequests } from "./MergeRequests";

registerScreen("mr", MergeRequests);
import { Deploy } from "./Deploy";

registerScreen("deploy", Deploy);
import { Review } from "./Review";

registerScreen("review", Review);
import { Crs } from "./Crs";

registerScreen("crs", Crs);
import { Releases } from "./Releases";

registerScreen("releases", Releases);
