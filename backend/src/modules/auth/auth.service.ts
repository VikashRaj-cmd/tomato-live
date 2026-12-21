import bcrypt from 'bcryptjs';
import { Role, User } from '@prisma/client';
import { prisma } from '../../config/database';
import { AppError } from '../../middleware/error.middleware';
import { JwtPayload, signToken } from '../../utils/jwt';

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  role?: Role;
}

export interface LoginInput {
  email: string;
  password: string;
}

const SALT_ROUNDS = 10;

const publicUser = (user: User) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  role: user.role,
  isActive: user.isActive,
});

const buildPayload = (user: User): JwtPayload => ({
  userId: user.id,
  role: user.role,
  email: user.email,
});

export const register = async (input: RegisterInput) => {
  const email = input.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) throw new AppError(409, 'EMAIL_IN_USE', 'Email is already registered');

  const passwordHash = await bcrypt.hash(input.password, SALT_ROUNDS);
  const user = await prisma.user.create({
    data: {
      name: input.name,
      email,
      passwordHash,
      role: input.role ?? Role.CUSTOMER,
    },
  });

  return { user: publicUser(user), token: signToken(buildPayload(user)) };
};

export const login = async (input: LoginInput) => {
  const email = input.email.toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const matches = await bcrypt.compare(input.password, user.passwordHash);
  if (!matches) throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');

  return { user: publicUser(user), token: signToken(buildPayload(user)) };
};

export const getById = async (userId: string) => {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  return publicUser(user);
};
