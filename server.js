import { createApp } from './src/app.js';

const port = Number(process.env.PORT) || 3000;
const hostPassword = process.env.HOST_PASSWORD;
const storageKey = process.env.QUIZ_STORAGE_KEY?.trim();
const storage = storageKey ? { key: storageKey, name: process.env.QUIZ_STORAGE_REPO?.trim() || 'eternal-quizzes' } : null;
const { httpServer, close } = createApp({ hostPassword, storage });

httpServer.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${port} is already in use. Close the other copy of the app, or set a different PORT.`
    : error);
  process.exit(1);
});

httpServer.listen(port, () => {
  console.log(`The quiz is running.\n  Players: http://localhost:${port}\n  Admin:   http://localhost:${port}/admin`);
  if (!hostPassword) console.warn('HOST_PASSWORD is not set, so nobody can sign in as host yet. See README.md.');
  console.log(storage ? `Quizzes are saved online, in the GitHub repository "${storage.name}".` : 'Quizzes are saved in each browser only. To have them everywhere, set QUIZ_STORAGE_KEY. See README.md.');
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => close().finally(() => process.exit(0)));
}
