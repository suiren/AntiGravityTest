import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { crx, defineManifest } from '@crxjs/vite-plugin'

const manifest = defineManifest({
  manifest_version: 3,
  name: 'X Bookmark Manager',
  version: '1.0.0',
  permissions: ['storage', 'unlimitedStorage', 'notifications'],
  action: {
    default_popup: 'index.html',
  },
  content_scripts: [
    {
      matches: ['https://x.com/*'],
      js: ['src/pages/content/index.jsx'],
      run_at: 'document_idle'
    },
  ],
  background: {
    service_worker: 'src/pages/background/index.js',
    type: 'module',
  },
})

export default defineConfig({
  plugins: [react(), crx({ manifest })],
})
