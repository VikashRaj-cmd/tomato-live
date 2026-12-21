import { NextFunction, Request, Response } from 'express';
import { AppError } from './error.middleware';
import { verifyToken } from '../utils/jwt';

export const authenticate = (req: Request, res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Bearer token required'));
  }

  const token = header.slice(7);
  try {
    req.user = verifyToken(token);
    return next();
  } catch {
    return next(new AppError(401, 'INVALID_TOKEN', 'Invalid or expired token'));
  }
};
