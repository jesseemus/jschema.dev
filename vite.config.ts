import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

// https://vite.dev/config/
export default defineConfig({
  resolve: {
    // monaco-editor ships its own copy of DOMPurify, which npm overrides do not
    // reach. Use the installed package instead, so security fixes take effect.
    alias: [{ find: './dompurify/dompurify.js', replacement: 'dompurify' }],
  },
  plugins: [
    react(),
    nodePolyfills({
      // Enable polyfills for path and other Node modules
      include: ['path', 'buffer', 'stream', 'util'],
    }),
  ],
})
