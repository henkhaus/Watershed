import tseslint from 'typescript-eslint';

// The sim must stay pure: no wall clock, no ambient randomness, no DOM, no renderer.
const simBans = {
  'no-restricted-globals': [
    'error',
    ...[
      'window',
      'document',
      'performance',
      'navigator',
      'Date',
      'requestAnimationFrame',
      'setTimeout',
      'setInterval',
    ].map((name) => ({ name, message: 'src/sim must stay pure and deterministic.' })),
  ],
  'no-restricted-properties': [
    'error',
    { object: 'Math', property: 'random', message: 'Use a seeded Rng stream.' },
  ],
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        { group: ['three', 'three/*'], message: 'No three.js inside src/sim.' },
        { group: ['**/render/**', '**/ui/**'], message: 'The sim never imports render or ui.' },
      ],
    },
  ],
};

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'reference', 'screens', 'test-results'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'prefer-const': 'off',
    },
  },
  { files: ['src/sim/**/*.ts'], rules: simBans },
);
