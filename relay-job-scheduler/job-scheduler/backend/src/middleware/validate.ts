import { NextFunction, Request, Response } from 'express';
import { AnyZodObject, ZodError } from 'zod';
import { Errors } from '../utils/errors';

// Validates body/query/params against a zod schema, replacing req.<part>
// with the parsed (and type-coerced) result so downstream handlers get
// fully-typed, already-validated input.
export function validate(schema: AnyZodObject, part: 'body' | 'query' | 'params' = 'body') {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      req[part] = schema.parse(req[part]) as any;
      next();
    } catch (err) {
      if (err instanceof ZodError) return next(Errors.validation(err.flatten()));
      next(err);
    }
  };
}
