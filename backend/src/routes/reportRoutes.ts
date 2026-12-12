import { Router } from 'express';
import {
  createReport,
  createReportSchema,
  getMyReports,
} from '../controllers/reportController.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate);
router.post('/', validateBody(createReportSchema), asyncHandler(createReport));
router.get('/mine', asyncHandler(getMyReports));

export default router;
