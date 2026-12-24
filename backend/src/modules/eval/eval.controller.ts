import { NextFunction, Request, Response } from 'express';
import { createActors, getEvalStats } from './eval.service';

export const actors = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await createActors(req.body);
    res.json(data);
  } catch (error) {
    next(error);
  }
};

export const stats = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await getEvalStats();
    res.json(data);
  } catch (error) {
    next(error);
  }
};
