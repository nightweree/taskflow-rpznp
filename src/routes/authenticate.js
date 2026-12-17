import { setUser } from '../context/index.js';
import { UnauthorizedError } from '../errors/index.js';

export async function authenticate(request) {
  try {
    await request.jwtVerify();
  } catch {
    throw new UnauthorizedError('Недійсний або відсутній токен');
  }
  setUser(request.user.sub);
}
