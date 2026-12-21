import { defineConfig, devices } from '@playwright/test';

/** UI tests run against the built page (as published): the demo with a fixed seed, and live mode with a stubbed API. */
export default defineConfig({
  testDir: 'tests/ui',
  timeout: 60_000,
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173/',
    viewport: { width: 1400, height: 900 },
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  projects: [
    { name: 'chromium', testIgnore: /live-anttp/, use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 900 } } },
    // Opt-in: a real AntTP as Chromium's proxy (see tests/ui/live-anttp.spec.ts).
    ...(process.env.ANTTP_PROXY
      ? [
          {
            name: 'anttp',
            testMatch: /live-anttp/,
            use: {
              ...devices['Desktop Chrome'],
              viewport: { width: 1400, height: 900 },
              proxy: { server: `http://${process.env.ANTTP_PROXY.replace(/^https?:\/\//, '')}`, bypass: 'localhost,127.0.0.1' },
            },
          },
        ]
      : []),
  ],
  webServer: {
    command: 'npx vite build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173/',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
