import { app } from './app.js';
import { pool } from './db.js';

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT geçersiz.');
const server = app.listen(port, '127.0.0.1', () => {
  console.log(`HücreLab AI API: http://127.0.0.1:${port}/api`);
});
server.on('error', (error) => {
  console.error('API başlatılamadı:', error.code);
  pool.end().finally(() => { process.exitCode = 1; });
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => pool.end());
  });
}
