import { NextFunction, Request, Response } from 'express';
import { Role } from '@prisma/client';
import { prisma } from '../../config/database';
import { AppError } from '../../middleware/error.middleware';
import * as riderService from './rider.service';

export const updateLocation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rider = await prisma.rider.findUnique({ where: { id: req.params.id } });
    if (!rider) throw new AppError(404, 'RIDER_NOT_FOUND', 'Rider not found');

    if (rider.userId !== req.user!.userId && req.user!.role !== Role.ADMIN) {
      throw new AppError(403, 'FORBIDDEN', 'Cannot update another rider location');
    }

    const data = await riderService.saveLocation(req.params.id, req.body.lat, req.body.lng);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};
