import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { defineConfig, env } from "prisma/config";

for (const relativePath of [".env", "dashboard/.env"]) {
  const file = new URL(relativePath, import.meta.url);
  if (existsSync(file)) {
    loadEnvFile(file);
  }
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: env("DIRECT_URL"),
  },
});
