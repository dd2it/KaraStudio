// Cross-platform start (Windows, Linux, macOS, Raspberry Pi, Android/Termux):
//   npm ci && npm run build && npm start
process.env.KARAOKE_SERVE_SITE ??= '1'
await import('./server.mjs')
