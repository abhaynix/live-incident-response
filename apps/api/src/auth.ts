import { createHash, randomBytes } from 'node:crypto';
import { parse, serialize } from 'cookie';
import jwt from 'jsonwebtoken';
import { z } from 'zod';

export const SESSION_COOKIE = 'lir_session';
const TTL_SECONDS = 12 * 60 * 60;

const claimsSchema = z.object({ sub: z.string(), inc: z.string() });
export type Claims = z.infer<typeof claimsSchema>;

export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export function createSessions(secret: string, secure: boolean) {
  return {
    cookie(claims: Claims): string {
      const token = jwt.sign(claims, secret, { algorithm: 'HS256', expiresIn: TTL_SECONDS });
      return serialize(SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: 'strict',
        secure,
        path: '/',
        maxAge: TTL_SECONDS,
      });
    },
    /** null = no cookie, bad signature or expired. */
    read(cookieHeader: string | undefined): Claims | null {
      const token = parse(cookieHeader ?? '')[SESSION_COOKIE];
      if (!token) return null;
      try {
        return claimsSchema.parse(jwt.verify(token, secret, { algorithms: ['HS256'] }));
      } catch (err) {
        if (err instanceof jwt.JsonWebTokenError || err instanceof z.ZodError) return null;
        throw err;
      }
    },
  };
}
