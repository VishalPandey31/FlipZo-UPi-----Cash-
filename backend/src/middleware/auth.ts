import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { IUser, User, UserRole } from '../models/User.js';
import { AppError } from '../utils/AppError.js';

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  type: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  sid: string;
  type: 'refresh';
}

declare global {
  namespace Express {
    interface Request {
      user?: IUser;
    }
  }
}

export function signAccessToken(user: IUser, expiresInOverride?: string): string {
  return jwt.sign(
    { sub: user._id.toString(), role: user.role, type: 'access' } satisfies AccessTokenPayload,
    env.JWT_ACCESS_SECRET,
    { expiresIn: (expiresInOverride || env.JWT_ACCESS_EXPIRES_IN) as jwt.SignOptions['expiresIn'] }
  );
}

export function signRefreshToken(
  userId: string,
  sessionId: string,
  expiresInOverride?: string
): string {
  return jwt.sign(
    { sub: userId, sid: sessionId, type: 'refresh' } satisfies RefreshTokenPayload,
    env.JWT_REFRESH_SECRET,
    {
      expiresIn: (expiresInOverride || env.JWT_REFRESH_EXPIRES_IN) as jwt.SignOptions['expiresIn'],
    }
  );
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const token = bearerToken || (req.cookies?.cc_access as string | undefined);

    if (!token) {
      throw new AppError('Authentication required.', 401, 'UNAUTHORIZED');
    }

    let decoded: AccessTokenPayload;
    try {
      decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
    } catch {
      throw new AppError('Invalid or expired access token.', 401, 'TOKEN_EXPIRED');
    }

    if (decoded.type !== 'access' || !decoded.sub) {
      throw new AppError('Invalid token type.', 401, 'INVALID_TOKEN');
    }

    const user = await User.findById(decoded.sub);
    if (!user) {
      throw new AppError('Account no longer exists.', 401, 'UNAUTHORIZED');
    }

    if (user.accountStatus !== 'ACTIVE') {
      throw new AppError(
        `Your account is ${user.accountStatus.toLowerCase()}. Please contact support.`,
        403,
        'ACCOUNT_RESTRICTED'
      );
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError('Authentication required.', 401, 'UNAUTHORIZED'));
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new AppError('Insufficient permissions for this action.', 403, 'FORBIDDEN'));
      return;
    }
    next();
  };
}

/**
 * Validates Origin/CSRF header on cookie-based state-changing auth routes (refresh/logout).
 */
export function csrfCookieGuard(req: Request, _res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin && origin !== env.CLIENT_URL && env.NODE_ENV === 'production') {
    next(new AppError('Invalid request origin.', 403, 'CSRF_ORIGIN_MISMATCH'));
    return;
  }
  const csrfCookie = req.cookies?.cc_csrf as string | undefined;
  const csrfHeader = req.headers['x-csrf-token'] as string | undefined;
  if (csrfCookie && csrfHeader && csrfCookie !== csrfHeader) {
    next(new AppError('Invalid CSRF token.', 403, 'CSRF_MISMATCH'));
    return;
  }
  next();
}
