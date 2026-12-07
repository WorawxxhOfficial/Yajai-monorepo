// One lint config for the whole monorepo. Do not loosen rules to make code pass; fix the code.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/public/sw.js', '**/coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always'],
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': 'allow-with-description' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'max-lines-per-function': ['warn', { max: 80, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    // React components return JSX trees; long JSX is layout, not logic. Logic still lives in small functions.
    files: ['**/*.tsx'],
    rules: { 'max-lines-per-function': ['warn', { max: 140, skipBlankLines: true, skipComments: true }] },
  },
  {
    files: ['public/sw.js', '**/public/sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    // build helper scripts run on Node
    files: ['**/scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
);
