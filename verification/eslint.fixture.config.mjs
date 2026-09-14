import tseslint from 'typescript-eslint';
// The same strict rules, with isolated fixture parsing rather than project membership.
export default tseslint.config(...tseslint.configs.strict);
