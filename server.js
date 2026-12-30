import { createApp } from './src/app.js';

const port = Number(process.env.PORT) || 3000;
const hostPassword = process.env.HOST_PASSWORD;
const { httpServer, close } = createApp({ hostPassword });

httpServer.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is already in use. Close the other copy of the app, or set a different PORT.`
    : error);
  process.exit(1);
});

httpServer.listen(port, () => {
  console.log(`The quiz is running.\n  Players: http://localhost:${port}\n  Admin:   http://localhost:${port}/admin`);
  if (!hostPassword) console.warn('HOST_PASSWORD is not set, so nobody can sign in as host yet. See README.md.');
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => close().finally(() => process.exit(0)));
}
