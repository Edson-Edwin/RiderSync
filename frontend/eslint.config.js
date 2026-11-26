export default [{
  files: ['src/**/*.{js,jsx,mjs}'],
  languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
  rules: {
    'no-unreachable': 'error',
    'no-unsafe-finally': 'error',
    'no-dupe-keys': 'error',
    'no-dupe-else-if': 'error',
    'no-async-promise-executor': 'error',
  },
}, {
  files: [
    'src/components/events/{EventsFeed,EventDiscovery*}.jsx',
    'src/components/events/{eventDiscoveryDisplay,useEventDiscovery}.js',
    'src/components/rides/RidePublicationRecovery.jsx',
    'src/hooks/usePageSelection.js',
    'src/lib/ridePublication.js',
  ],
  languageOptions: {
    globals: { setTimeout: 'readonly', clearTimeout: 'readonly', localStorage: 'readonly', navigator: 'readonly' },
  },
  rules: { 'no-undef': 'error' },
}];
