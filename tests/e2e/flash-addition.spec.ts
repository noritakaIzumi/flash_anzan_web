import { expect, test } from '@playwright/test'

declare global {
    interface Window {
        flashQuestionNumberStates: string[]
        flashQuestionNumberObserver: MutationObserver
    }
}

test('1桁3口3秒の表示数字を足して正解できる', async ({ page }) => {
    await page.goto('/')

    const welcomeModal = page.locator('#welcomeModal')
    await expect(welcomeModal).toBeVisible()
    await page.locator('#is-muted').check()
    await page.locator('#welcomeModal .modal-footer > button').click()
    await expect(welcomeModal).toBeHidden()

    await page.locator('#addition-digit').selectOption('1')
    await page.locator('#addition-length').selectOption('3')
    await page.locator('#addition-time-int').selectOption('3')
    await page.locator('#addition-time-dec1').selectOption('0')
    await page.locator('#addition-time-dec2').selectOption('0')

    await expect(page.locator('#addition-digit')).toHaveValue('1')
    await expect(page.locator('#addition-length')).toHaveValue('3')
    await expect(page.locator('#addition-time-int')).toHaveValue('3')
    await expect(page.locator('#addition-time-dec1')).toHaveValue('0')
    await expect(page.locator('#addition-time-dec2')).toHaveValue('0')

    const questionCount = await page.locator('#addition-length').inputValue()
    await page.evaluate((count) => {
        const questionNumberArea = document.querySelector('#question-number-area')
        if (!(questionNumberArea instanceof HTMLElement)) {
            throw new Error('question number area was not found')
        }

        window.flashQuestionNumberStates = []
        let previousValue = questionNumberArea.innerText.trim()
        const observer = new MutationObserver(() => {
            const value = questionNumberArea.innerText.trim()
            if (value === previousValue) {
                return
            }

            previousValue = value
            window.flashQuestionNumberStates.push(value)
            if (window.flashQuestionNumberStates.length === Number(count) + Number(count)) {
                observer.disconnect()
            }
        })
        window.flashQuestionNumberObserver = observer
        observer.observe(questionNumberArea, {
            childList: true,
            characterData: true,
            subtree: true,
        })
    }, questionCount)

    await page.locator('#start-button').click()
    await page.waitForFunction(
        (count) => window.flashQuestionNumberStates.length === Number(count) + Number(count),
        questionCount
    )
    const displayedStates = await page.evaluate(() => {
        window.flashQuestionNumberObserver.disconnect()
        return window.flashQuestionNumberStates
    })

    const shownNumbers = displayedStates.filter((value) => value !== '')
    const hiddenStates = displayedStates.filter((value) => value === '')
    expect(shownNumbers).toHaveLength(Number(questionCount))
    expect(hiddenStates).toHaveLength(Number(questionCount))
    expect(shownNumbers.every((value) => /^-?\d$/v.test(value))).toBe(true)

    const answer = shownNumbers.map((value) => Number(value.split(',').join(''))).reduce((sum, value) => sum + value)
    await expect(page.locator('#inputAnswerModal')).toBeVisible()

    const answerInput = page.locator('#input-answer-box')
    await answerInput.fill(String(answer))
    await answerInput.press('Enter')

    await expect(page.locator('#header-message')).toContainText('正解！')
})
