import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { devSignalingPlugin } from './signaling/vite-plugin'

export default defineConfig({
  plugins: [react(), devSignalingPlugin()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'api/_signaling/**/*.test.ts'],
  },
})
