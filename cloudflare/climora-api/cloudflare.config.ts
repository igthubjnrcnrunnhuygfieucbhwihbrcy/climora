import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "climora-api",
    compatibilityDate: "2026-12-01",
    entrypoint,
    workersDev: true,
    observability: { enabled: true },
    env: {
      BRAIN: bindings.kv({ id: "39b547bfe07b49649e3b3519a0a85db3" }),
    },
  },
});
