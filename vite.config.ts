import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  base: '/portfolio-broker/',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5181,
    /**
     * Pasarela a la API de IOL para el modo local.
     *
     * IOL manda `access-control-allow-origin` en las respuestas de error pero no
     * en las exitosas, así que desde el navegador el login se corta justo cuando
     * sale bien (medido el 2026-08-06: un GET a `/` devuelve 200 y el browser lo
     * bloquea, mientras que un 404 se lee sin problema).
     *
     * El proxy lo esquiva porque el pedido deja de ser cross-origin: el navegador
     * habla con este mismo dev server y es Node quien llama a IOL, donde CORS no
     * existe. El tráfico no sale de la máquina salvo hacia IOL: no hay ningún
     * intermediario de terceros viendo la contraseña.
     *
     * Sólo existe con `npm run dev`. El build de GitHub Pages no lo tiene.
     */
    proxy: {
      '/iol': {
        target: 'https://api.invertironline.com',
        changeOrigin: true,
        secure: true,
        rewrite: (ruta) => ruta.replace(/^\/iol/, ''),
      },
    },
  },
})
