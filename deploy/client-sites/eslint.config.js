export default [
  { ignores: [".build/**", ".test-output/**"] },
  {
    files: ["**/*.{js,mjs}"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    rules: {
      "constructor-super": "error",
      "no-constant-condition": "error",
      "no-dupe-args": "error",
      "no-dupe-keys": "error",
      "no-func-assign": "error",
      "no-unreachable": "error",
      "no-undef": "error",
      "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "valid-typeof": "error",
    },
  },
  {
    files: ["build.mjs", "deploy.mjs", "template/lib.mjs", "tests/*.mjs"],
    languageOptions: {
      globals: { console: "readonly", process: "readonly", URL: "readonly" },
    },
  },
  {
    files: ["template/site.js"],
    languageOptions: {
      globals: { document: "readonly", window: "readonly" },
    },
  },
];
