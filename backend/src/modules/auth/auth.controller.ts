import { NextFunction, Request, Response } from 'express';
import * as authService from './auth.service';

export const register = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await authService.register(req.body);
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

export const login = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await authService.login(req.body);
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

export const me = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await authService.getById(req.user!.userId);
    res.json({ success: true, data: user });
  } catch (error) {
    next(error);
  }
};

export const adminPing = (req: Request, res: Response) => {
  res.json({ success: true, message: 'Admin access granted', data: { user: req.user } });
};
