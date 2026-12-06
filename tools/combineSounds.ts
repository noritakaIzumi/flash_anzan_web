import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { tmpdir } from 'os'
import path from 'path'
import * as fs from 'fs'

const filename = fileURLToPath(import.meta.url)
const rootPath = path.dirname(path.dirname(filename))
const publicSoundsPath = path.join(rootPath, 'src', 'public', 'sounds')
const inputSoundsPath = path.join(rootPath, 'src', 'sounds')
const soundNames = ['answer', 'correct', 'incorrect', 'silence'] as const
const soundExtension = ['ogg', 'wav'] as const
type SoundExtension = (typeof soundExtension)[number]
const zero = 0
const one = 1
const sampleRate = 44100
const channels = 2
const bytesPerSample = 2
const millisecondsPerSecond = 1000
const gapSeconds = 1
const lastSoundIndex = soundNames.length - one

type SoundName = (typeof soundNames)[number]
type Sprite = Record<SoundName, [number, number]>

function capitalize(string: string): string {
    return string.charAt(zero).toUpperCase() + string.slice(one)
}

function runFfmpeg(args: string[]): void {
    const result = spawnSync('ffmpeg', args, { encoding: 'utf-8', windowsHide: true })
    if (result.error !== undefined) {
        throw new Error(`Could not start FFmpeg. Install it and add it to PATH. ${result.error.message}`)
    }
    if (result.status !== zero) {
        throw new Error(`FFmpeg failed: ${result.stderr}`)
    }
}

function createSprite(extension: SoundExtension): Sprite {
    const temporaryDirectory = fs.mkdtempSync(path.join(tmpdir(), 'flash-anzan-sounds-'))
    const rawFiles: Buffer[] = []
    const sprite: Sprite = {
        answer: [zero, zero],
        correct: [zero, zero],
        incorrect: [zero, zero],
        silence: [zero, zero],
    }
    let currentFrame = 0

    try {
        for (const [index, name] of soundNames.entries()) {
            const inputPath = path.join(inputSoundsPath, `${name}.${extension}`)
            const rawPath = path.join(temporaryDirectory, `${name}.pcm`)
            runFfmpeg([
                '-nostdin',
                '-v',
                'error',
                '-y',
                '-i',
                inputPath,
                '-ar',
                String(sampleRate),
                '-ac',
                String(channels),
                '-f',
                's16le',
                '-acodec',
                'pcm_s16le',
                rawPath,
            ])

            const rawStats = fs.statSync(rawPath)
            const bytesPerFrame = channels * bytesPerSample
            if (rawStats.size === zero || rawStats.size % bytesPerFrame !== zero) {
                throw new Error(`FFmpeg generated invalid PCM audio for ${inputPath}`)
            }

            const frameCount = rawStats.size / bytesPerFrame
            sprite[name] = [
                (currentFrame * millisecondsPerSecond) / sampleRate,
                (frameCount * millisecondsPerSecond) / sampleRate,
            ]
            rawFiles.push(fs.readFileSync(rawPath))

            const endFrame = currentFrame + frameCount
            if (index < lastSoundIndex) {
                const nextStartFrame = Math.ceil((endFrame + sampleRate * gapSeconds) / sampleRate) * sampleRate
                rawFiles.push(Buffer.alloc((nextStartFrame - endFrame) * bytesPerFrame))
                currentFrame = nextStartFrame
            }
        }

        const pcmPath = path.join(temporaryDirectory, 'sprite.pcm')
        fs.writeFileSync(pcmPath, Buffer.concat(rawFiles))
        const outputPath = path.join(publicSoundsPath, `flash_audiosprite.${extension}`)
        runFfmpeg([
            '-nostdin',
            '-v',
            'error',
            '-y',
            '-f',
            's16le',
            '-ar',
            String(sampleRate),
            '-ac',
            String(channels),
            '-i',
            pcmPath,
            ...(extension === 'ogg' ? ['-c:a', 'libvorbis', '-b:a', '128k'] : ['-c:a', 'pcm_s16le']),
            outputPath,
        ])
    } finally {
        fs.rmSync(temporaryDirectory, { recursive: true, force: true })
    }

    return sprite
}

function createOptionsFile(extension: SoundExtension, sprite: Sprite): string {
    const basename = `howler2Option${capitalize(extension)}`
    const spriteEntries = soundNames
        .map((name) => `        ${name}: [${sprite[name][zero]}, ${sprite[name][one]}],`)
        .join('\n')

    return [
        "import { type HowlOptions } from 'howler'",
        '',
        `export const ${basename}: HowlOptions = {`,
        `    src: ['sounds/flash_audiosprite.${extension}'],`,
        '    sprite: {',
        spriteEntries,
        '    },',
        '}',
        '',
    ].join('\n')
}

try {
    for (const extension of soundExtension) {
        const sprite = createSprite(extension)
        const optionsPath = path.join(rootPath, 'src', 'js', 'lib', `howler2Option${capitalize(extension)}.ts`)
        fs.writeFileSync(optionsPath, createOptionsFile(extension, sprite), { encoding: 'utf-8' })
    }
} catch (error) {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    process.exitCode = one
}
