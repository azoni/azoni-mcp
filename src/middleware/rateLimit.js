import rateLimit from 'express-rate-limit';

// Global rate limit: 100 requests per minute per IP
export const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' },
});

// Write rate limit: 60 requests per minute per IP (POST/PATCH/DELETE)
export const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many write requests, please try again later' },
  skip: (req) => req.method === 'GET',
});

// Legacy key limit: 300 reads and 300 writes an hour, however many apps use it.
// Page views don't count: they add up in memory and are saved in batches.
export const legacyKeyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'The legacy key has reached its hourly limit' },
  keyGenerator: (req) => (req.method === 'GET' ? 'legacy reads' : 'legacy writes'),
  skip: (req) => req.access !== 'legacy' || req.path === '/launchpad/view',
});
