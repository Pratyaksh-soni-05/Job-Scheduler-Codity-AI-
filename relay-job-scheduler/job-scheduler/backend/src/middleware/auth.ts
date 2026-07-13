import { NextFunction, Request, Response } from 'express';
import { AuthService, JwtPayload } from '../modules/auth/auth.service';
import { Errors } from '../utils/errors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

// Human-facing dashboard auth: Bearer JWT issued at login.
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next(Errors.unauthorized('Missing bearer token'));
  try {
    req.user = AuthService.verifyToken(header.slice('Bearer '.length));
    next();
  } catch {
    next(Errors.unauthorized('Invalid or expired token'));
  }
}

// Restricts a route to specific roles once requireAuth has populated req.user.
export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(Errors.unauthorized());
    if (!roles.includes(req.user.role)) return next(Errors.forbidden(`Requires role: ${roles.join(', ')}`));
    next();
  };
}
