import { createHash, randomBytes } from 'node:crypto';

export const hashInvitationToken = (token: string) =>
  createHash('sha256').update(token).digest();

/** 32 random bytes. Only the hash is stored. */
export function createInvitationToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashInvitationToken(token) };
}

/** The token is in the fragment, which browsers do not send to servers. */
export const invitationLink = (consoleUrl: string, token: string) =>
  `${consoleUrl}/invitations#token=${token}`;
