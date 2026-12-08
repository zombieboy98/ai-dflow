import js from "@eslint/js";
import next from "@next/eslint-plugin-next";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import { isAbsolute, relative, resolve, sep } from "node:path";
import tseslint from "typescript-eslint";

const noCodeComments = {
  meta: {
    type: "problem",
    schema: [],
    messages: { disallowed: "Express this in code or project documentation." },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          context.report({ loc: comment.loc, messageId: "disallowed" });
        }
      },
    };
  },
};

const gameSource = resolve(import.meta.dirname, "game/src");
const allowedGameImports = new Set(["@ai-dflow/contracts/save"]);

const gameImportBoundary = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      disallowed:
        "Game imports must resolve inside game/src or use an approved contract.",
    },
  },
  create(context) {
    function check(node) {
      if (!node) {
        return;
      }

      const specifier = node.value;
      if (allowedGameImports.has(specifier)) {
        return;
      }

      if (typeof specifier === "string" && /^\.{1,2}\//.test(specifier)) {
        const target = relative(
          gameSource,
          resolve(context.filename, "..", specifier),
        );
        if (
          target !== ".." &&
          !target.startsWith(`..${sep}`) &&
          !isAbsolute(target)
        ) {
          return;
        }
      }

      context.report({ node, messageId: "disallowed" });
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source),
    };
  },
};

export default defineConfig([
  globalIgnores([
    "**/.next/**",
    "**/dist/**",
    "**/next-env.d.ts",
    "**/playwright-report/**",
    "**/test-results/**",
  ]),
  { files: ["**/*.{js,mjs,cjs}"], extends: [js.configs.recommended] },
  {
    files: ["dashboard/**/*.{ts,tsx}"],
    extends: [
      next.configs["core-web-vitals"],
      reactHooks.configs.flat.recommended,
    ],
    settings: { next: { rootDir: "dashboard/" } },
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
    },
  },
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx}"],
    linterOptions: {
      noInlineConfig: true,
      reportUnusedDisableDirectives: "error",
    },
    plugins: {
      project: {
        rules: {
          "no-code-comments": noCodeComments,
          "game-import-boundary": gameImportBoundary,
        },
      },
    },
    rules: { "project/no-code-comments": "error" },
  },
  {
    files: ["game/src/**/*.{js,mjs,cjs,ts,tsx}"],
    rules: {
      "project/game-import-boundary": "error",
      "no-console": "error",
    },
  },
]);
