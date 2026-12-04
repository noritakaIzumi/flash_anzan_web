import eslintConfigLove from 'eslint-config-love'
import eslintConfigPrettier from 'eslint-config-prettier/flat'
import globals from 'globals'

export default [
    {
        ignores: ['build/**', 'dist/**'],
    },
    {
        ...eslintConfigLove,
        files: ['**/*.{js,ts}'],
        languageOptions: {
            ...eslintConfigLove.languageOptions,
            parserOptions: {
                ...eslintConfigLove.languageOptions.parserOptions,
                projectService: {
                    allowDefaultProject: [
                        'eslint.config.js',
                        'playwright.config.ts',
                        'tests/e2e/flash-addition.spec.ts',
                        'tests/e2e/flash-sound.spec.ts',
                    ],
                },
            },
            globals: {
                ...globals.browser,
                ...globals.node,
            },
        },
    },
    {
        files: ['tools/eslintFix.ts'],
        rules: {
            'no-console': 'off',
        },
    },
    eslintConfigPrettier,
]
