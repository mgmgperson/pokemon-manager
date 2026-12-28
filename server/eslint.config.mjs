import js from '@eslint/js';
import globals from 'globals';
import sonarjs from 'eslint-plugin-sonarjs';
import tseslint from 'typescript-eslint';

// Strict linting is adopted area by area. Add a folder here once it passes.
const strictAreas = [
  'src/engines/battling/**/*.ts',
  'src/modules/battling/**/*.ts',
  'src/modules/competitions/championships/**/*.ts',
  'src/modules/competitions/shared/**/*.ts',
  'src/modules/competitions/title-history/**/*.ts',
  'src/modules/competitions/tours/**/*.ts',
  'src/modules/simulation/advance/**/*.ts',
  'src/modules/simulation/calendar/**/*.ts',
  'src/modules/simulation/championships/**/*.ts',
  'src/modules/simulation/day/**/*.ts',
  'src/modules/simulation/growth/**/*.ts',
  'src/modules/simulation/results/**/*.ts',
  'src/modules/simulation/season-end/**/*.ts',
  'src/modules/simulation/trial/**/*.ts',
  'src/modules/simulation/weekly-matches/**/*.ts',
  'src/generators/tours/**/*.ts',
  'src/generators/stadiums/**/*.ts',
  'src/bin/propose-stadiums.ts',
  'src/bin/apply-stadiums.ts',
  'src/bin/import-season-tours.ts',
  'src/bin/make-test-fixture.ts',
  'src/bin/run-trial.ts',
  'src/bin/younger-trainers.ts',
  'src/testing/**/*.ts',
  'src/infrastructure/database/verifiedBackup.ts',
  'src/infrastructure/database/save-connection.ts',
  'src/infrastructure/database/backupRotation*.ts',
  'src/infrastructure/http/**/*.ts',
];

export default tseslint.config(
  { ignores: ['dist', '**/verify-*.ts'] },
  {
    files: strictAreas,
    extends: [
      js.configs.recommended,
      ...tseslint.configs.strictTypeChecked,
      ...tseslint.configs.stylisticTypeChecked,
      sonarjs.configs.recommended,
    ],
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      complexity: ['error', 20],
      'max-depth': ['error', 3],
      'max-params': ['error', 4],
      'max-statements-per-line': ['error', { max: 1 }],
      'no-nested-ternary': 'error',
      'sonarjs/cognitive-complexity': ['error', 15],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    // node:test runs describe/it itself; their returned promises need no await.
    files: ['**/*.test.ts'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            { from: 'package', package: 'node:test', name: ['describe', 'it'] },
          ],
        },
      ],
    },
  },
);
