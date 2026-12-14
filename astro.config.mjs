// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import node from '@astrojs/node';

const deployedOrigin = new URL(process.env.OAUTH_REDIRECT_BASE || 'https://potiondex.com');

export default defineConfig({
  // Preserve spaces between inline elements across the Astro 7 compiler upgrade.
  compressHTML: true,
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  server: { port: 4321, host: true },
  security: {
    allowedDomains: [
      { hostname: deployedOrigin.hostname, protocol: deployedOrigin.protocol.slice(0, -1) },
      { hostname: '127.0.0.1', protocol: 'http' },
      { hostname: 'localhost', protocol: 'http' },
    ],
  },
  vite: {
    plugins: [tailwindcss()],
  },
});
