export interface RuntimeConfig {
  appName: string;
  version: string;
}

import { APP_VERSION } from "../version";

export const DEFAULT_RUNTIME_CONFIG: RuntimeConfig = {
  appName: "NEXORA",
  version: APP_VERSION
};
