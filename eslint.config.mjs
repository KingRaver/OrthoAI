import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Local data, including the privacy helper's Python environment (scripts/privacy/setup.sh). Not source code.
    ".data/**",
  ]),
  // R1-41: the lesson store and the patient store cannot reach each other (specs/PRIVATE_LEARNING.md section 5).
  // ESLint sees direct imports only; __tests__/review01.lesson-store.test.ts follows every import, direct or
  // indirect, and also catches dynamic import() and require().
  {
    files: ["app/lib/lessons/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/app/lib/memory", "@/app/lib/memory/**", "**/memory", "**/memory/**",
                "@/app/lib/cases", "@/app/lib/cases/**", "**/cases", "**/cases/**",
                "@/app/lib/clinical", "@/app/lib/clinical/**", "**/clinical", "**/clinical/**",
                "@/app/lib/knowledge", "@/app/lib/knowledge/**", "**/knowledge", "**/knowledge/**",
                "@/app/lib/imaging", "@/app/lib/imaging/**", "**/imaging", "**/imaging/**",
                "@/app/lib/learning/patternRecognition", "**/patternRecognition",
              ],
              message:
                "Lesson code may not import the patient store (R1-41). Pass what it needs in as an argument instead.",
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      "app/lib/memory/**/*.{ts,tsx}",
      "app/lib/cases/**/*.{ts,tsx}",
      "app/lib/clinical/**/*.{ts,tsx}",
      "app/lib/knowledge/**/*.{ts,tsx}",
      "app/lib/imaging/**/*.{ts,tsx}",
      "app/lib/learning/patternRecognition.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/app/lib/lessons", "@/app/lib/lessons/**", "**/lessons", "**/lessons/**"],
              message:
                "Patient-store code may not import the lesson store (R1-41). Only routes and jobs that own both may.",
            },
          ],
        },
      ],
    },
  },
]);

export default eslintConfig;
