import { UnauthorizedError } from '../errors/index.js';
import { logger } from '../logger/index.js';
import { hashPassword, verifyPassword } from './password.js';

const publicUser = ({ id, email }) => ({ id, email });

export function createAuthService({ repos }) {
  return {
    async register({ email, password }) {
      const user = await repos.users.create({
        email: email.trim().toLowerCase(),
        passwordHash: await hashPassword(password),
      });
      logger.info('user_registered', { newUserId: user.id });
      return publicUser(user);
    },
    async login({ email, password }) {
      const user = await repos.users.findByEmail(email.trim().toLowerCase());
      const valid = user && (await verifyPassword(password, user.passwordHash));
      if (!valid) throw new UnauthorizedError('Невірний email або пароль');
      logger.info('user_logged_in', { loggedUserId: user.id });
      return publicUser(user);
    },
  };
}
