import { NextFunction, Request, Response } from 'express';
import * as dispatchService from './dispatch.service';

export const listOffers = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await dispatchService.getOffersForRider(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    res.json({
      success: true,
      data,
      offers: data.map((offer) => ({ offer_id: offer.id, order_id: offer.orderId })),
    });
  } catch (error) {
    next(error);
  }
};

export const acceptOffer = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await dispatchService.acceptOffer(
      req.params.id,
      req.params.offerId,
      req.user!.userId,
      req.user!.role,
    );
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
};
