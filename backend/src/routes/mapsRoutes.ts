import { Request, Response, Router } from 'express';
import { env } from '../config/env.js';
import { authenticate } from '../middleware/auth.js';
import {
  getApproxLocationFromIp,
  getMapboxRouteEstimate,
  reverseGeocodeLocation,
  searchIndianPlaces,
} from '../services/mapsService.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate);

router.get(
  '/tile-config',
  (_req: Request, res: Response) => {
    res.json({
      success: true,
      data: {
        mapboxToken: env.MAPBOX_TOKEN || '',
      },
    });
  }
);

router.get(
  '/search',
  asyncHandler(async (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      res.json({ success: true, data: { provider: 'local-fallback', places: [] } });
      return;
    }

    const latNum = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const lngNum = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
    const result = await searchIndianPlaces(
      q,
      Number.isFinite(latNum) ? latNum : undefined,
      Number.isFinite(lngNum) ? lngNum : undefined
    );
    res.json({ success: true, data: result });
  })
);

router.get(
  '/reverse',
  asyncHandler(async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw new AppError('Valid latitude and longitude are required.', 400, 'INVALID_COORDINATES');
    }

    const result = await reverseGeocodeLocation(lat, lng);
    res.json({ success: true, data: result });
  })
);

router.get(
  '/route',
  asyncHandler(async (req: Request, res: Response) => {
    const fromLat = Number(req.query.fromLat);
    const fromLng = Number(req.query.fromLng);
    const toLat = Number(req.query.toLat);
    const toLng = Number(req.query.toLng);
    const profile = req.query.profile === 'driving' ? 'driving' : 'walking';

    if (
      !Number.isFinite(fromLat) ||
      !Number.isFinite(fromLng) ||
      !Number.isFinite(toLat) ||
      !Number.isFinite(toLng)
    ) {
      throw new AppError(
        'Valid origin and destination coordinates are required.',
        400,
        'INVALID_COORDINATES'
      );
    }

    const estimate = await getMapboxRouteEstimate({
      fromLat,
      fromLng,
      toLat,
      toLng,
      profile,
    });
    res.json({ success: true, data: estimate });
  })
);

router.get(
  '/current-approx',
  asyncHandler(async (req: Request, res: Response) => {
    const forwarded = req.headers['x-forwarded-for'];
    const ip = Array.isArray(forwarded) ? forwarded[0] : forwarded || req.ip;
    const result = await getApproxLocationFromIp(ip);
    res.json({ success: true, data: result });
  })
);

export default router;
