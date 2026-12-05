module.exports = {
    defaultIgnores: false,
    parserPreset: {
        parserOpts: {
            headerPattern: /^([^\s():!]+)(?:\(((?=[^()\r\n]*\S)[^()\r\n]+)\))?(!)?: (.+)$/,
            headerCorrespondence: ['type', 'scope', 'breaking', 'subject'],
        },
    },
    rules: {
        'header-trim': [2, 'always'],
        'subject-empty': [2, 'never'],
        'type-empty': [2, 'never'],
    },
}