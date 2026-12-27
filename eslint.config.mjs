// Lint for the API and the web app. Typecheck already covers types; this catches the bugs tsc lets through,
// above all a promise nobody awaits: its error is lost and the work can run after a transaction ends.
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.angular/**',
      'apps/mobile/**',
      'packages/**',
      '**/drizzle/**',
    ],
  },
  {
    files: ['apps/api/src/**/*.ts', 'apps/api/test/**/*.ts', 'apps/web/src/**/*.ts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { '@typescript-eslint': tseslint.plugin },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/prefer-promise-reject-errors': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      // The app logs through Nest's Logger (and Sentry); stray console.log is debugging left behind.
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Command-line scripts and tests print to the terminal on purpose.
    files: ['apps/api/src/{main,migrate,seed,backup,create-ceo}.ts', 'apps/api/test/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
);
