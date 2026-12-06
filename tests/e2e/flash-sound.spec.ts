import { expect, test } from '@playwright/test'

interface SoundObservation {
    capturing: boolean
    numbers: Array<{ value: string; time: number }>
    sounds: Array<{ time: number; peak: number }>
    audioContexts: BaseAudioContext[]
}

declare global {
    interface Window {
        soundObservation: SoundObservation
    }
}

const audibleThreshold = 0.005
const synchronizationToleranceMs = 150
const questionCount = 3

for (const extension of ['wav', 'ogg'] as const) {
    for (const muted of [false, true]) {
        test(`${extension}: ${muted ? 'ミュート' : '音声再生'}`, async ({ page }) => {
            await page.addInitScript(() => {
                const observation: SoundObservation = {
                    capturing: false,
                    numbers: [],
                    sounds: [],
                    audioContexts: [],
                }
                window.soundObservation = observation

                const analysers: AnalyserNode[] = []
                // eslint-disable-next-line @typescript-eslint/prefer-destructuring, @typescript-eslint/unbound-method -- 元のメソッドに再生元を渡して呼び出す
                const originalConnect = AudioNode.prototype.connect
                AudioNode.prototype.connect = function (
                    this: AudioNode,
                    destination: AudioNode | AudioParam,
                    output?: number,
                    input?: number
                ): AudioNode {
                    if (destination instanceof AudioDestinationNode) {
                        const { context } = this
                        const analyser = context.createAnalyser()
                        const fftSize = 2048
                        analyser.fftSize = fftSize
                        Reflect.apply(originalConnect, this, [analyser])
                        analysers.push(analyser)
                        observation.audioContexts.push(context)
                    }
                    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- 元の connect のオーバーロードと戻り値を維持する
                    return Reflect.apply(originalConnect, this, [destination, output, input]) as AudioNode
                }

                const sampleAudio = (): void => {
                    if (observation.capturing) {
                        let peak = 0
                        for (const analyser of analysers) {
                            const samples = new Float32Array(analyser.fftSize)
                            analyser.getFloatTimeDomainData(samples)
                            for (const sample of samples) {
                                peak = Math.max(peak, Math.abs(sample))
                            }
                        }
                        observation.sounds.push({ time: performance.now(), peak })
                    }
                    requestAnimationFrame(sampleAudio)
                }
                requestAnimationFrame(sampleAudio)
            })

            await page.goto('/')
            await expect(page.locator('#welcomeModal')).toBeVisible()
            await page.locator('#is-muted').setChecked(muted)
            await page.locator('#sound-extension').selectOption(extension)
            await page.locator('#welcomeModal .modal-footer > button').click()
            await expect(page.locator('#welcomeModal')).toBeHidden()

            await page.locator('#addition-digit').selectOption('1')
            await page.locator('#addition-length').selectOption(String(questionCount))
            await page.locator('#addition-time-int').selectOption('3')
            await page.locator('#addition-time-dec1').selectOption('0')
            await page.locator('#addition-time-dec2').selectOption('0')
            await page.locator('#open-common-more-config-button').click()
            await page.locator('#common-offset').fill('0')
            await page.locator('#common-offset').dispatchEvent('change')
            await page.locator('#commonMoreConfigModal .modal-footer > button').click()
            await expect(page.locator('#commonMoreConfigModal')).toBeHidden()

            await page.evaluate(() => {
                const numberArea = document.querySelector('#question-number-area')
                if (!(numberArea instanceof HTMLElement)) {
                    throw new Error('question number area was not found')
                }
                const observer = new MutationObserver(() => {
                    const value = numberArea.innerText.trim()
                    window.soundObservation.numbers.push({ value, time: performance.now() })
                })
                observer.observe(numberArea, { childList: true, characterData: true, subtree: true })
                window.soundObservation.capturing = true
            })

            await page.locator('#start-button').click()
            await expect(page.locator('#inputAnswerModal')).toBeVisible()

            const observation = await page.evaluate(() => {
                window.soundObservation.capturing = false
                return {
                    numbers: window.soundObservation.numbers,
                    sounds: window.soundObservation.sounds,
                    connectedOutputs: window.soundObservation.audioContexts.length,
                    runningContexts: window.soundObservation.audioContexts.filter(
                        (context) => context.state === 'running'
                    ).length,
                }
            })
            const numbers = observation.numbers.filter(({ value }) => /^-?\d$/v.test(value))
            const audibleSamples = observation.sounds.filter(({ peak }) => peak > audibleThreshold)
            const noItems = 0

            expect(numbers).toHaveLength(questionCount)
            expect(observation.connectedOutputs).toBeGreaterThan(noItems)
            expect(observation.sounds.length).toBeGreaterThan(noItems)
            if (muted) {
                expect(audibleSamples).toHaveLength(noItems)
            } else {
                expect(observation.runningContexts).toBeGreaterThan(noItems)
                for (const number of numbers) {
                    expect(
                        audibleSamples.some(({ time }) => Math.abs(time - number.time) <= synchronizationToleranceMs),
                        `数字 ${number.value} の表示から ${synchronizationToleranceMs}ms 以内に音声信号を検出できませんでした`
                    ).toBe(true)
                }
            }
        })
    }
}
