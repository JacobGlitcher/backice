import { NotFoundError } from '../../shared/errors.js';
import * as usersRepository from './users.repository.js';
import type { User } from './users.types.js';

/**
 * "A missing user is a 404" is a rule, not a data-access fact, so it lives here rather than in the
 * repository — which returns `null` and knows nothing about HTTP.
 */
export async function getUserOrThrow(id: string): Promise<User> {
  const user = await usersRepository.findById(id);

  if (!user) {
    throw new NotFoundError('User');
  }

  return user;
}
