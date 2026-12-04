import express from 'express';
import apiRoutes from './api.routes.js';
import adminRoutes from './admin.routes.js';
import publicRoutes from './public.routes.js';

const router = express.Router();

// Admin routes (require authentication + admin role)
router.use('/api/v1/admin', adminRoutes);

// Public auth/onboarding routes
router.use('/api/v1/public', publicRoutes);

// API v1 routes (require authentication)
router.use('/api/v1', apiRoutes);

export default router;
