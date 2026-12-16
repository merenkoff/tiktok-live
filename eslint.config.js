// ESLint 10 flat config for the backend (src/). Same ruleset as pos/ and admin/:
// unused `_`-prefixed names allowed, no-explicit-any off, no-console allows warn/error.
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['dist/**', 'node_modules/**', 'src/__tests__/fixtures/**'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.es2021 },
    },
    rules: {
      // TypeScript's own checker owns undefined-symbol / no-undef.
      'no-undef': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      '@typescript-eslint/no-explicit-any': 'off',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      // New in eslint 10's recommended set: wants `new Error(msg, { cause })` when
      // rethrowing. tsconfig's lib is ES2020, which has no ErrorOptions type, so the
      // fix would mean raising lib first — a separate change.
      'preserve-caught-error': 'off',
    },
  },
  {
    // CLI scripts that print to the terminal on purpose.
    files: [
      'src/pos/migrate.ts',
      'src/pos/seed.ts',
      'src/pos/gtin/seed-from-dump.ts',
      'src/pos/fiscal/providers/checkbox/sandbox-offline.ts',
      'src/pos/fiscal/providers/checkbox/sandbox-rounding.ts',
      'src/pos/fiscal/providers/cashalot/sandbox.ts',
      'src/pos/acquiring/providers/liqpay/sandbox.ts',
      'src/__tests__/helpers/fake-cashalot-server.ts',
    ],
    rules: { 'no-console': 'off' },
  },
);
