import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fetchAll } from './scripts/fetch-data.js'

function refreshPlugin() {
  return {
    name: 'meta-refresh',
    configureServer(server) {
      server.middlewares.use('/api/refresh', async (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405).end('Method Not Allowed')
          return
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        })

        const send = (msg) => {
          res.write(`data: ${JSON.stringify({ msg })}\n\n`)
        }

        try {
          const result = await fetchAll(send)
          res.write(`data: ${JSON.stringify({ done: true, ...result })}\n\n`)
        } catch (err) {
          res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`)
        } finally {
          res.end()
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), refreshPlugin()],
})
