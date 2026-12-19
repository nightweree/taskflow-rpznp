import { config } from '../config/index.js';

export default async function versionRoutes(app) {
  app.get('/version', async () => ({ sha: config.gitSha }));
}
