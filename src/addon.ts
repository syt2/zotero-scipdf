import { config } from "../package.json";
import hooks from "./hooks";

class Addon {
  public data: {
    alive: boolean;
    config: typeof config;
    // Env type, see build.js
    env: "development" | "production";
    initialized?: boolean;
    locale?: {
      current: any;
    };
    prefs?: {
      window: Window;
    };
    registeredMenuIDs: string[];
  };
  // Lifecycle hooks
  public hooks: typeof hooks;
  // APIs
  public api: object;

  constructor() {
    this.data = {
      alive: true,
      config,
      env: __env__,
      initialized: false,
      registeredMenuIDs: [],
    };
    this.hooks = hooks;
    this.api = {};
  }
}

export default Addon;
