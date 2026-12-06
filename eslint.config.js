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
                        'tools/buildSounds.js',
                        'tests/e2e/flash-addition.spec.ts',
                        'tests/e2e/flash-sound.spec.ts',
                        'tests/e2e/flash-sprite.spec.ts',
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
        files: ['tools/buildSounds.js'],
        rules: {
            '@typescript-eslint/explicit-function-return-type': 'off',
        },
    },
    {
        files: ['tools/eslintFix.ts'],
        rules: {
            'no-console': 'off',
        },
    },
    {
        files: ['src/js/lib/howler2OptionOgg.ts', 'src/js/lib/howler2OptionWav.ts'],
        rules: {
            '@typescript-eslint/no-magic-numbers': 'off',
        },
    },
    eslintConfigPrettier,
]
