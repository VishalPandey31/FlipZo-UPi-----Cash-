import { NextFunction, Request, Response } from 'express';
import { ZodSchema } from 'zod';
import { sanitizeObject } from '../utils/security.js';

export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const clean = sanitizeObject(req.body);
    req.body = schema.parse(clean);
    next();
  };
}

export function validateQuery<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const clean = sanitizeObject(req.query);
    req.query = schema.parse(clean) as unknown as Request['query'];
    next();
  };
}

export function sanitizeRequestMiddleware(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeObject(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    req.query = sanitizeObject(req.query) as Request['query'];
  }
  next();
}
