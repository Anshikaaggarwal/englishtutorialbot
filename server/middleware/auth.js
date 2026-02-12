module.exports = function requireAuth(req, res, next) {
  const publicPaths = [
    '/',
    '/auth/google',
    '/auth/google/callback',
    '/api/auth/login',
    '/api/auth/logout',
    '/api/auth/me'
  ];

  const original = req.originalUrl || req.url || '';
  for (const p of publicPaths) {
    if (original === p || original.startsWith(p + '/') || original.startsWith(p)) {
      return next();
    }
  }

  if (typeof req.isAuthenticated === 'function') {
    if (req.isAuthenticated()) return next();
  }

  if (req.user) return next();

  return res.status(401).json({ error: 'Authentication required' });
};
