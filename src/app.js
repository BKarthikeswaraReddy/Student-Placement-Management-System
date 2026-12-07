'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { sessionMiddleware } = require('./config/session');
const apiRoutes = require('./routes');
const { notFoundHandler, errorHandler } = require('./middleware/error.middleware');

const app = express();
const PUBLIC_DIR = path.resolve(__dirname, '../public');

app.disable('x-powered-by');
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'],
        styleSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net', 'data:'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(sessionMiddleware);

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
