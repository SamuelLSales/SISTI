import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import gestApi from './server/api.mjs'

export default defineConfig({ plugins: [react(), tailwindcss(), gestApi()] })
