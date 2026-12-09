import { defineConfig } from "vite";

const commit = process.env["VERCEL_GIT_COMMIT_SHA"];

export default defineConfig({
  plugins: [
    {
      name: "production-build-identity",
      apply: "build",
      generateBundle() {
        if (!commit || !/^[a-f0-9]{40}$/.test(commit)) return;
        this.emitFile({
          type: "asset",
          fileName: "release.json",
          source: JSON.stringify({ commit }),
        });
      },
    },
  ],
});
