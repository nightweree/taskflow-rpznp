export const config = {
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? '0.0.0.0',
  gitSha: process.env.GIT_SHA ?? 'dev',
};
