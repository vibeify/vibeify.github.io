import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  base: '/',
  plugins: [react(), tailwindcss()],
  build: {
    // Split heavy vendor code out of the entry chunk (was >500 kB):
    // React/router, Framer Motion and Firebase (already lazy) cache
    // independently of app code, so deploys re-download less.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//,
            },
            {
              name: 'vendor-motion',
              test: /node_modules\/(framer-motion|motion-dom|motion-utils)\//,
            },
            {
              name: 'vendor-firebase',
              test: /node_modules\/(@firebase|firebase)\//,
            },
          ],
        },
      },
    },
  },
})
