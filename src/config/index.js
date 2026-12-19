const isProduction = process.env.NODE_ENV === 'production';

if (isProduction && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET обов\u2019язковий у production');
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? '0.0.0.0',
  gitSha: process.env.GIT_SHA ?? 'dev',
  dataSource: process.env.DATA_SOURCE ?? 'memory',
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://taskflow:taskflow@localhost:55432/taskflow',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-me',
};
