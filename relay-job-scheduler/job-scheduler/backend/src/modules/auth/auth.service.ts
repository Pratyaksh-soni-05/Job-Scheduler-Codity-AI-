import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { config } from '../../config';

export interface JwtPayload {
  userId: string;
  organizationId: string;
  role: string;
}

export const AuthService = {
  hashPassword: (password: string) => bcrypt.hash(password, 10),
  comparePassword: (password: string, hash: string) => bcrypt.compare(password, hash),

  signToken: (payload: JwtPayload) =>
    jwt.sign(payload, config.jwtSecret, { expiresIn: config.jwtExpiresIn } as jwt.SignOptions),

  verifyToken: (token: string): JwtPayload => jwt.verify(token, config.jwtSecret) as JwtPayload,

  hashApiKey: (key: string) => bcrypt.hash(key, 10),
  compareApiKey: (key: string, hash: string) => bcrypt.compare(key, hash),

  generateApiKey: () => `jsk_${Buffer.from(cryptoRandom(24)).toString('hex')}`,
};

function cryptoRandom(bytes: number): Uint8Array {
  const arr = new Uint8Array(bytes);
  require('crypto').randomFillSync(arr);
  return arr;
}
