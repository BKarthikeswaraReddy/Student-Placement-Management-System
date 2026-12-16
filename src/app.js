'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const env = require('./config/env');
const { sessionMiddleware } = require('./config/session');
const { createSameOriginCsrfGuard } = require('./middleware/csrf.middleware');
const apiRoutes = require('./routes');
const { notFoundHandler, errorHandler } = require('./middleware/error.middleware');

const app = express();
const PUBLIC_DIR = path.resolve(__dirname, '../public');

app.disable('x-powered-by');
// Explicitly configured reverse-proxy trust (disabled by default; set TRUST_PROXY=1 in production behind a single proxy)
app.set('trust proxy', env.trustProxy);
app.use(
  helmet({
    frameguard: { action: 'deny' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js',
        ],
        styleSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net', 'data:'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(sessionMiddleware);

// Same-origin CSRF defense-in-depth for mutating /api/* routes
app.use('/api', createSameOriginCsrfGuard());

// Backend REST API routes
app.use('/api', apiRoutes);

// Serve static frontend files from `public/` ONLY (private `uploads/` is never exposed)
app.use(
  express.static(PUBLIC_DIR, {
    index: 'index.html',
    dotfiles: 'ignore',
  })
);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
