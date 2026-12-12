import comments from '@eslint-community/eslint-plugin-eslint-comments/configs';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// The rules are explained in docs/engineering.md. Code that broke a rule
// before it was added is counted in eslint-suppressions.json; those counts
// only go down (see "Budgets" there). File sizes are checked by
// scripts/file-budgets.mjs.

// Keep in step with TEST in .dependency-cruiser.cjs.
const TESTS = ['**/*.test.ts', '**/*test-setup.ts', '**/test-fixtures/**'];

/**
 * A speed check in a test times one call, which a busy CI machine fails
 * whenever the scheduler pauses the worker. `typicalMs` from
 * `test-fixtures/timing.ts` takes the median of several warm calls.
 */
const ONE_TIMED_CALL = {
  selector: [
    // A budget: `expect(…).toBeLessThan(…)`, `expect.soft` too.
    'CallExpression[callee.property.name=/^toBeLessThan/] > MemberExpression.callee',
    "CallExpression.object:matches([callee.name='expect'], [callee.object.name='expect'])",
    "BinaryExpression[operator='-']",
    "CallExpression.left[callee.property.name='now'][callee.object.name=/^(performance|Date)$/]",
  ].join(' '),
  message:
    'Time code with typicalMs (test-fixtures/timing.ts): one timed call fails on a busy machine.',
};

const NO_INNER_HTML = {
  selector:
    'AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/]',
  message:
    'Build DOM with createElement and textContent; innerHTML turns text into markup.',
};

// A counter bumped by hand to drop late answers (`++sequence`,
// `seq.list += 1`): the renderer's views share latestAnswer() for that (#802).
// Names alone miss some (views also said `opened`, `visit`, `session`), so
// the shape `const mine = ++anything` is refused whatever its name.
const COUNTER =
  '/^(seqs?|sequences?|generation|tickets?|asked|requested|requests|opened|seen|visits?|sessions?|versions?|loads|pushes|saves)$|[a-z](Seqs?|Sequences?|Generation|Tickets?|Requests)$/';
const BUMPS = ['UpdateExpression', "AssignmentExpression[operator='+=']"];
const NO_REQUEST_COUNTERS = [
  'VariableDeclarator > UpdateExpression[prefix=true]',
  "VariableDeclarator > AssignmentExpression[operator='+=']",
  ...BUMPS.flatMap((bump) => {
    const target = bump.startsWith('Update') ? 'argument' : 'left';
    return ['', '.property', '.object'].map(
      (part) => `${bump}[${target}${part}.name=${COUNTER}]`,
    );
  }),
].map((selector) => ({
  selector,
  message:
    'Count requests with latestAnswer() from renderer/latest-answer.ts, not by hand.',
}));

// The OS's date and time boxes (#924): the renderer draws its own, with
// createDatePicker and createTimeField. Checkboxes and radio buttons stay
// native elements, drawn by theme.css (theme-controls.test.ts checks it).
// It reads literal types only, in the renderer: the editor makes no inputs.
const NATIVE_DATE_TYPES = '/^(date|datetime-local|time|month|week)$/';
const NO_NATIVE_DATES = [
  `Property[key.name='type'][value.value=${NATIVE_DATE_TYPES}]`,
  `AssignmentExpression[left.property.name='type'][right.value=${NATIVE_DATE_TYPES}]`,
  `CallExpression[callee.property.name='setAttribute'][arguments.0.value='type'][arguments.1.value=${NATIVE_DATE_TYPES}]`,
].map((selector) => ({
  selector,
  message:
    'Use createDatePicker (date-picker/) or createTimeField (time-field/), not a native date or time input.',
}));

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/dist/',
      '**/out/',
      '**/.vitepress/cache/',
      // The guide build writes and deletes files here while lint runs beside it.
      '**/.vitepress/.temp/',
      'docs/ideation/',
      '.dependency-cruiser.cjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // A disable comment names its rule and says why, and goes once unused.
    ...comments.recommended,
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      ...comments.recommended.rules,
      '@eslint-community/eslint-comments/require-description': 'error',
    },
  },
  {
    // Build and CI scripts run on Node.
    files: ['**/*.mjs'],
    languageOptions: {
      globals: { process: 'readonly', console: 'readonly', Buffer: 'readonly' },
    },
  },
  {
    // App code: type-aware rules that catch real bugs (unawaited promises,
    // unsafe `any`, impossible conditions, switches that miss a case).
    files: ['apps/*/src/**/*.ts', 'packages/*/src/**/*.ts'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      eqeqeq: ['error', 'smart'],
      'no-restricted-syntax': ['error', NO_INNER_HTML],
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
      '@typescript-eslint/no-unnecessary-condition': [
        'error',
        { allowConstantLoopConditions: 'only-allowed-literals' },
      ],
      // `text || 'Untitled'` on purpose treats an empty string as missing.
      '@typescript-eslint/prefer-nullish-coalescing': [
        'error',
        { ignorePrimitives: { string: true } },
      ],
      '@typescript-eslint/prefer-optional-chain': 'error',
      '@typescript-eslint/no-deprecated': 'error',
      '@typescript-eslint/prefer-includes': 'error',
      '@typescript-eslint/prefer-string-starts-ends-with': 'error',
      '@typescript-eslint/use-unknown-in-catch-callback-variable': 'error',
      '@typescript-eslint/no-unnecessary-boolean-literal-compare': 'error',
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true, allowNullish: true },
      ],

      // Budgets: keep files and functions small enough to read in one go.
      'max-lines-per-function': [
        'error',
        { max: 120, skipBlankLines: true, skipComments: true },
      ],
      complexity: ['error', 15],
      'max-depth': ['error', 4],
      'max-params': ['error', 4],
    },
  },
  {
    // DOM and Tiptap APIs pass methods around that are bound already.
    files: ['apps/desktop/src/renderer/**/*.ts', 'packages/editor/src/**/*.ts'],
    rules: { '@typescript-eslint/unbound-method': 'off' },
  },
  {
    files: ['apps/desktop/src/renderer/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        NO_INNER_HTML,
        ...NO_REQUEST_COUNTERS,
        ...NO_NATIVE_DATES,
      ],
    },
  },
  {
    // Tests read best as long, flat scenarios; keep their budgets looser.
    files: TESTS,
    rules: {
      'max-lines-per-function': 'off',
      complexity: 'off',
      'max-params': 'off',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-empty-function': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-base-to-string': 'off',
      '@typescript-eslint/restrict-template-expressions': 'off',
      '@typescript-eslint/no-unnecessary-condition': 'off',
      '@typescript-eslint/no-deprecated': 'off',
      // Fixtures may set up DOM with innerHTML; only timing is checked.
      'no-restricted-syntax': ['error', ONE_TIMED_CALL],
    },
  },
);
