import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { howler2OptionOgg } from '../../src/js/lib/howler2OptionOgg.js'
import { howler2OptionWav } from '../../src/js/lib/howler2OptionWav.js'

const soundNames = ['answer', 'correct', 'incorrect', 'silence'] as const
const soundExtensions = ['wav', 'ogg'] as const
const zero = 0
const one = 1
const two = 2
const ten = 10
const hundred = 100
const millisecondsPerSecond = 1000
const playbackWindowMs = 2500
const spriteGapSeconds = one
const spritePositionToleranceMs = 20
const spriteDurationToleranceMs = 40
const minimumEnvelopeCorrelation = 0.75
const minimumAudibleRms = 0.005
const maximumSilenceRms = 0.005
type SoundName = (typeof soundNames)[number]
type SoundExtension = (typeof soundExtensions)[number]

function getSprite(extension: SoundExtension): Record<SoundName, [number, number]> {
    const options = extension === 'ogg' ? howler2OptionOgg : howler2OptionWav
    const { sprite } = options
    if (sprite === undefined) {
        throw new Error('Howler のスプライト設定がありません')
    }
    expect(Object.keys(sprite).sort()).toEqual([...soundNames].sort())
    function entry(name: SoundName): [number, number] {
        const sound = sprite?.[name]
        if (sound === undefined) {
            throw new Error(`Howler のスプライト設定に ${name} がありません`)
        }
        return [sound[zero], sound[one]]
    }
    return {
        answer: entry('answer'),
        correct: entry('correct'),
        incorrect: entry('incorrect'),
        silence: entry('silence'),
    }
}

interface SoundMeasurement {
    name: SoundName
    spriteStartMs: number
    spriteDurationMs: number
    expectedStartMs: number
    sourceDurationMs: number
    sourceRms: number
    spriteRms: number
    envelopeCorrelation: number
}

interface SpriteEvaluationOptions {
    extension: SoundExtension
    gapSeconds: number
    names: readonly SoundName[]
    sourceAudio: Record<SoundName, string>
    sprite: Record<SoundName, [number, number]>
    zero: number
    one: number
    two: number
    ten: number
    hundred: number
    millisecondsPerSecond: number
}

for (const extension of soundExtensions) {
    test(`${extension} のスプライトを Howler で再生できる`, async ({ page }) => {
        const sprite = getSprite(extension)
        await page.goto('/')
        await expect(page.locator('#welcomeModal')).toBeVisible()
        await page.locator('#is-muted').uncheck()
        await page.locator('#sound-extension').selectOption(extension)
        await page.locator('#welcomeModal .modal-footer > button').click()
        await expect(page.locator('#welcomeModal')).toBeHidden()

        const results = await page.evaluate(
            async ({ names, playbackWindowMs, zero }) => {
                async function getAudioPlayer(): Promise<(name: SoundName) => void> {
                    const modulePath = '/js/sound/sound.ts'
                    const moduleNamespace: unknown = await import(modulePath)
                    if (
                        typeof moduleNamespace !== 'object' ||
                        moduleNamespace === null ||
                        !('audioObj' in moduleNamespace)
                    ) {
                        throw new Error('音声モジュールを読み込めません')
                    }
                    const { audioObj } = moduleNamespace
                    if (
                        typeof audioObj !== 'object' ||
                        audioObj === null ||
                        !('play' in audioObj) ||
                        typeof audioObj.play !== 'function'
                    ) {
                        throw new Error('音声再生機能を読み込めません')
                    }
                    const { play } = audioObj
                    return (name) => {
                        Reflect.apply(play, audioObj, [name])
                    }
                }
                const play = await getAudioPlayer()
                // eslint-disable-next-line @typescript-eslint/prefer-destructuring, @typescript-eslint/unbound-method -- 元のメソッドに再生元を渡して呼び出す
                const originalStart = AudioBufferSourceNode.prototype.start
                const observation: {
                    current?: { offset: number; duration: number | undefined; analyser: AnalyserNode }
                } = {}
                function getCurrent(): typeof observation.current {
                    return observation.current
                }
                AudioBufferSourceNode.prototype.start = function (when, offset, duration): void {
                    const analyser = this.context.createAnalyser()
                    const silentGain = this.context.createGain()
                    silentGain.gain.value = zero
                    this.connect(analyser)
                    analyser.connect(silentGain)
                    silentGain.connect(this.context.destination)
                    observation.current = { offset: offset ?? zero, duration, analyser }
                    Reflect.apply(originalStart, this, [when, offset, duration])
                }
                const measurements: Array<{ name: SoundName; offset: number; duration: number; peak: number }> = []
                try {
                    for (const name of names) {
                        delete observation.current
                        play(name)
                        let peak = zero
                        const startTime = performance.now()
                        while (performance.now() - startTime < playbackWindowMs) {
                            // eslint-disable-next-line no-await-in-loop, promise/avoid-new -- 再生中の信号をフレームごとに観測する
                            await new Promise<void>((resolve) => {
                                requestAnimationFrame(() => {
                                    resolve()
                                })
                            })
                            const current = getCurrent()
                            if (current !== undefined) {
                                const samples = new Float32Array(current.analyser.fftSize)
                                current.analyser.getFloatTimeDomainData(samples)
                                for (const sample of samples) {
                                    peak = Math.max(peak, Math.abs(sample))
                                }
                            }
                        }
                        const current = getCurrent()
                        if (current?.duration === undefined) {
                            throw new Error(`Howler で ${name} が再生されませんでした`)
                        }
                        measurements.push({ name, offset: current.offset, duration: current.duration, peak })
                    }
                } finally {
                    AudioBufferSourceNode.prototype.start = originalStart
                }
                return measurements
            },
            { names: soundNames, playbackWindowMs, zero }
        )

        expect(results).toHaveLength(soundNames.length)
        for (const result of results) {
            expect(result.offset * millisecondsPerSecond).toBeCloseTo(sprite[result.name][zero], zero)
            expect(result.duration * millisecondsPerSecond).toBeCloseTo(sprite[result.name][one], zero)
            if (result.name === 'silence') {
                expect(result.peak).toBeLessThan(maximumSilenceRms)
            } else {
                expect(result.peak).toBeGreaterThan(minimumAudibleRms)
            }
        }
    })

    test(`${extension} スプライトの各音声が元音源に対応する`, async ({ page }) => {
        const sprite = getSprite(extension)
        const sourceAudio: Record<SoundName, string> = {
            answer: '',
            correct: '',
            incorrect: '',
            silence: '',
        }
        await Promise.all(
            soundNames.map(async (name) => {
                const sourcePath = path.join(process.cwd(), 'src', 'sounds', `${name}.${extension}`)
                sourceAudio[name] = (await readFile(sourcePath)).toString('base64')
            })
        )

        await page.goto('/')

        const measurements = await page.evaluate(
            async ({
                extension,
                gapSeconds,
                names,
                sourceAudio,
                sprite,
                zero,
                one,
                two,
                ten,
                hundred,
                millisecondsPerSecond,
            }: SpriteEvaluationOptions): Promise<SoundMeasurement[]> => {
                const context = new AudioContext()

                async function loadAudio(url: string): Promise<AudioBuffer> {
                    const response = await fetch(url)
                    if (!response.ok) {
                        throw new Error(`音声を取得できません: ${url} (${response.status})`)
                    }
                    const audioData = await response.arrayBuffer()
                    return await context.decodeAudioData(audioData)
                }

                function calculateRms(buffer: AudioBuffer, startFrame: number, frameCount: number): number {
                    let sumSquares = 0
                    let samples = 0
                    for (let channel = zero; channel < buffer.numberOfChannels; channel += one) {
                        const data = buffer.getChannelData(channel)
                        const endFrame = Math.min(startFrame + frameCount, data.length)
                        for (let frame = startFrame; frame < endFrame; frame += one) {
                            sumSquares += data[frame] * data[frame]
                            samples += one
                        }
                    }
                    return Math.sqrt(sumSquares / samples)
                }

                function getEnvelope(buffer: AudioBuffer, startFrame: number, windowCount: number): number[] {
                    const windowSize = Math.round(buffer.sampleRate / hundred)
                    return Array.from({ length: windowCount }, (_, windowIndex) =>
                        calculateRms(buffer, startFrame + windowIndex * windowSize, windowSize)
                    )
                }

                function getCorrelation(left: number[], right: number[], shift: number): number {
                    const start = Math.max(zero, -shift)
                    const end = Math.min(left.length, right.length - shift)
                    const count = end - start
                    if (count < two) {
                        return zero
                    }

                    const leftMean = left.slice(start, end).reduce((sum, value) => sum + value, zero) / count
                    const rightMean =
                        right.slice(start + shift, end + shift).reduce((sum, value) => sum + value, zero) / count
                    let covariance = 0
                    let leftVariance = 0
                    let rightVariance = 0
                    for (let index = start; index < end; index += one) {
                        const leftDifference = left[index] - leftMean
                        const rightDifference = right[index + shift] - rightMean
                        covariance += leftDifference * rightDifference
                        leftVariance += leftDifference * leftDifference
                        rightVariance += rightDifference * rightDifference
                    }
                    const normalization = Math.sqrt(leftVariance * rightVariance)
                    return normalization === zero ? zero : covariance / normalization
                }

                const spriteBuffer = await loadAudio(`/sounds/flash_audiosprite.${extension}`)
                const sourceBuffers = new Map<SoundName, AudioBuffer>()
                async function loadSourceAudio(name: SoundName): Promise<void> {
                    const sourceBytes = Uint8Array.from(atob(sourceAudio[name]), (character) =>
                        character.charCodeAt(zero)
                    )
                    const sourceBuffer = await context.decodeAudioData(sourceBytes.buffer)
                    sourceBuffers.set(name, sourceBuffer)
                }
                await Promise.all(names.map(loadSourceAudio))
                let expectedStartSeconds = zero
                const results: SoundMeasurement[] = []

                for (const name of names) {
                    const sourceBuffer = sourceBuffers.get(name)
                    const { [name]: entry } = sprite
                    if (sourceBuffer === undefined) {
                        throw new Error(`元音源を読み込めません: ${name}`)
                    }

                    const [spriteStartMs, spriteDurationMs] = entry
                    const windowSize = Math.round(context.sampleRate / hundred)
                    const windowCount = Math.floor(sourceBuffer.length / windowSize)
                    const sourceEnvelope = getEnvelope(sourceBuffer, zero, windowCount)
                    const spriteStartFrame = Math.round((spriteStartMs * context.sampleRate) / millisecondsPerSecond)
                    const spriteEnvelope = getEnvelope(spriteBuffer, spriteStartFrame, windowCount)
                    const sourceRms = calculateRms(sourceBuffer, zero, sourceBuffer.length)
                    const spriteRms = calculateRms(
                        spriteBuffer,
                        spriteStartFrame,
                        Math.round((spriteDurationMs * context.sampleRate) / millisecondsPerSecond)
                    )
                    let envelopeCorrelation = 0

                    if (name !== 'silence') {
                        for (let shift = -ten; shift <= ten; shift += one) {
                            const correlation = getCorrelation(sourceEnvelope, spriteEnvelope, shift)
                            envelopeCorrelation = Math.max(envelopeCorrelation, correlation)
                        }
                    }

                    results.push({
                        name,
                        spriteStartMs,
                        spriteDurationMs,
                        expectedStartMs: expectedStartSeconds * millisecondsPerSecond,
                        sourceDurationMs: sourceBuffer.duration * millisecondsPerSecond,
                        sourceRms,
                        spriteRms,
                        envelopeCorrelation,
                    })
                    expectedStartSeconds = Math.ceil(expectedStartSeconds + sourceBuffer.duration + gapSeconds)
                }

                await context.close()
                return results
            },
            {
                extension,
                gapSeconds: spriteGapSeconds,
                names: soundNames,
                sourceAudio,
                sprite,
                zero,
                one,
                two,
                ten,
                hundred,
                millisecondsPerSecond,
            }
        )

        expect(measurements).toHaveLength(soundNames.length)
        for (const measurement of measurements) {
            expect(
                Math.abs(measurement.spriteStartMs - measurement.expectedStartMs),
                `${measurement.name} の開始位置が想定と一致しません`
            ).toBeLessThanOrEqual(spritePositionToleranceMs)
            expect(
                Math.abs(measurement.spriteDurationMs - measurement.sourceDurationMs),
                `${measurement.name} の長さが元音源と一致しません`
            ).toBeLessThanOrEqual(spriteDurationToleranceMs)

            if (measurement.name === 'silence') {
                expect(measurement.sourceRms).toBeLessThan(maximumSilenceRms)
                expect(measurement.spriteRms).toBeLessThan(maximumSilenceRms)
            } else {
                expect(measurement.sourceRms).toBeGreaterThan(minimumAudibleRms)
                expect(measurement.spriteRms).toBeGreaterThan(minimumAudibleRms)
                expect(
                    measurement.envelopeCorrelation,
                    `${measurement.name} の音声信号が元音源と一致しません`
                ).toBeGreaterThan(minimumEnvelopeCorrelation)
            }
        }
    })
}
