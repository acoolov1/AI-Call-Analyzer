export const RATE_LIMITS = {
  API: {
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 1000, // requests per window
  },
  WEBHOOK: {
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 100, // requests per window
  },
};
