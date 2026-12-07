import express from 'express';
import { body } from 'express-validator';
import { PublicAuthController } from '../core/controllers/public-auth.controller.js';
import { apiRateLimiter } from '../middleware/rate-limit.middleware.js';

const router = express.Router();

router.use(apiRateLimiter);

router.post(
  '/auth/login',
  [
    body('email').isEmail().withMessage('Valid email is required'),
    body('password').isString().notEmpty().withMessage('Password is required'),
  ],
  PublicAuthController.login
);

router.post(
  '/auth/reset-password',
  [
    body('token').isString().trim().notEmpty().withMessage('Reset token is required'),
    body('password').isString().isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  ],
  PublicAuthController.resetPassword
);

router.get('/auth/signup-status', PublicAuthController.signupStatus);

router.post(
  '/auth/signup',
  [
    body('firstName').isString().trim().notEmpty().withMessage('First name is required'),
    body('lastName').isString().trim().notEmpty().withMessage('Last name is required'),
    body('companyName').isString().trim().notEmpty().withMessage('Company name is required'),
    body('email').isEmail().withMessage('Valid email is required'),
    body('password').isString().isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
    body('phone').isString().trim().notEmpty().withMessage('Phone is required'),
    body('addressLine1').isString().trim().notEmpty().withMessage('Address line 1 is required'),
    body('city').isString().trim().notEmpty().withMessage('City is required'),
    body('state').isString().trim().notEmpty().withMessage('State is required'),
    body('postalCode').isString().trim().notEmpty().withMessage('ZIP / Postal is required'),
    body('country').isString().trim().notEmpty().withMessage('Country is required'),
    body('agreeToTerms').custom((value) => {
      if (value !== true) {
        throw new Error('You must agree to the Terms & Privacy Policy');
      }
      return true;
    }),
  ],
  PublicAuthController.signup
);

router.post(
  '/auth/forgot-password',
  [
    body('email').isEmail().withMessage('Valid email is required'),
  ],
  PublicAuthController.forgotPassword
);

router.post(
  '/auth/invitations/accept',
  [
    body('email').isEmail().withMessage('Valid email is required'),
  ],
  PublicAuthController.acceptInvitation
);

export default router;
