import js from '@eslint/js'
import globals from 'globals'
export default [
  {
    ignores: [
      'dist/**',
      'model-assets/**',
      '.vercel/**',
      'test-results/**',
      'playwright-report/**',
      '.local/**',
      'coverage/**',
    ],
  },
  js.configs.recommended,
  { files: ['**/*.{js,jsx}'], languageOptions: { globals: globals.node } },
  { files: ['public/**/*.js'], languageOptions: { globals: globals.browser } },
  {
    files: ['web/**/*.{js,jsx}'],
    languageOptions: { globals: globals.browser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { 'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z]' }] },
  },
  {
    files: ['test/**/*.spec.js'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
]
