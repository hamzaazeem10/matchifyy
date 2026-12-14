const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  { ignores: ['dist/*', 'android/*', '.expo/*', 'coverage/*', '**/*.generated.ts'] },
  {
    files: ['**/*.ts', '**/*.tsx'],
    // TypeScript checks this, and the rule misreads enums in expo-notifications.
    rules: { 'import/namespace': 'off' },
  },
]);
