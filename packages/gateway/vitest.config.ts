import { defineConfig } from "vitest/config";

export default defineConfig({
  // Vite 5 predates the node:sqlite builtin and tries to resolve it as a package.
  // Intercept early and mark it external so Node loads the real builtin at runtime.
  plugins: [
    {
      name: "externalize-node-sqlite",
      enforce: "pre",
      resolveId(id) {
        if (id === "node:sqlite" || id === "sqlite") {
          return { id: "node:sqlite", external: true };
        }
        return null;
      },
    },
  ],
  test: {
    environment: "node",
  },
});
