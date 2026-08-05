import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // CLAUDE.md §5: no `any`, no non-null `!` to silence the compiler.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-imports': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'error',
        // The error handler must keep 4 parameters for Express to recognise it.
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // Conventions: structured logging only.
      'no-console': ['warn', { allow: ['error'] }],
    },
  },
);
