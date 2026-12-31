import type { E2EConfig } from "e2e";
import { web } from "@e2e-dev/web";

const port = process.env.GROCERY_E2E_PORT ?? "4173";

if (!/^[1-9]\d{0,4}$/u.test(port) || Number(port) > 65535) {
  throw new Error("GROCERY_E2E_PORT must be a port from 1 to 65535.");
}

export default {
  tests: ["test/e2e/**/*.e2e.ts"],
  targets: [
    {
      name: "preview",
      engine: web(),
      app: {
        url: `http://127.0.0.1:${port}`,
        command: {
          executable: "pnpm",
          args: [
            "exec",
            "vite",
            "--config",
            "vite.views.config.ts",
            "--host",
            "127.0.0.1",
            "--port",
            port,
            "--strictPort",
          ],
        },
      },
    },
  ],
  workers: 1,
  retries: 0,
  reporters: ["list", "junit"],
  trace: "retain-on-failure",
} satisfies E2EConfig;
