import { defineConfig, devices } from '@playwright/test'

const isCI = Boolean(process.env.CI)
const ciRetries = 2
const localRetries = 0
const testTimeout = 60_000
const expectTimeout = 10_000

export default defineConfig({
    testDir: './tests/e2e',
    fullyParallel: true,
    forbidOnly: isCI,
    retries: isCI ? ciRetries : localRetries,
    reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
    timeout: testTimeout,
    expect: {
        timeout: expectTimeout,
    },
    use: {
        baseURL: 'http://127.0.0.1:5173',
        locale: 'en-US',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
        video: 'retain-on-failure',
    },
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
        },
    ],
    webServer: {
        command: 'npm run start -- --host 127.0.0.1',
        url: 'http://127.0.0.1:5173',
        reuseExistingServer: !isCI,
        timeout: testTimeout,
    },
})
