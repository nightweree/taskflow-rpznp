// Готовність сервісу (E9): Render перемикає трафік на нову версію лише після 200 від /health.
export function createHealthService({ repos }) {
  return {
    async check() {
      await repos.system.ping();
    },
  };
}
