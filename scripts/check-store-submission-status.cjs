function validateSubmissionStatus(status, exitCode) {
    if (exitCode !== 0) {
        throw new Error('Could not read the Partner Center submission status')
    }
    if (typeof status !== 'string' || status.trim() === '') {
        throw new Error('Partner Center returned an empty submission status')
    }

    const flattenedStatus = status.replace(/\s+/g, ' ')
    const explicitlyHasNoPendingSubmission = /(?:could not find|no|not found).{0,40}pending submission/i.test(
        flattenedStatus
    )
    if (
        /commitstarted|certification|inprogress|readytopublish|draft/i.test(flattenedStatus) ||
        (!explicitlyHasNoPendingSubmission && /pending submission/i.test(flattenedStatus))
    ) {
        throw new Error('A Partner Center submission may be pending')
    }
    if (!/\bpublished\b/i.test(flattenedStatus)) {
        throw new Error('Partner Center did not confirm a published submission')
    }

    return true
}

function main() {
    const exitCode = Number(process.env.MSSTORE_STATUS_EXIT_CODE)
    validateSubmissionStatus(process.env.MSSTORE_SUBMISSION_STATUS, exitCode)
    console.log('Partner Center has a published submission and no detected pending submission.')
}

if (require.main === module) {
    try {
        main()
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}

module.exports = { validateSubmissionStatus }
