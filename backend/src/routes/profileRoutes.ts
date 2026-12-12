import { Router } from 'express';
import multer from 'multer';
import {
  fcmTokenSchema,
  getOwnProfile,
  registerFcmToken,
  updateOwnProfile,
  updateProfileSchema,
  uploadProfileAvatar,
} from '../controllers/profileController.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
});

const router = Router();

router.use(authenticate);
router.get('/', asyncHandler(getOwnProfile));
router.patch('/', validateBody(updateProfileSchema), asyncHandler(updateOwnProfile));
router.post('/avatar', upload.single('avatar'), asyncHandler(uploadProfileAvatar));
router.post('/fcm-token', validateBody(fcmTokenSchema), asyncHandler(registerFcmToken));

export default router;
