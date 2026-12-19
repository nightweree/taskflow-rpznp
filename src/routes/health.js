// 200 — сервіс готовий приймати трафік; якщо БД недоступна, глобальний обробник поверне 503.
export default async function healthRoutes(app) {
  app.get('/health', async () => {
    await app.services.health.check();
    return { status: 'ok' };
  });
}
