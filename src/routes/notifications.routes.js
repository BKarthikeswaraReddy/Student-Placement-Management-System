'use strict';

const express = require('express');
const notificationsController = require('../controllers/notifications.controller');
const { requireAuth } = require('../middleware/auth.middleware');
const { handleValidationErrors } = require('../middleware/validate.middleware');
const { positiveIdParam } = require('../validators/student.validator');

const router = express.Router();

router.use(requireAuth);

router.get('/', notificationsController.listNotifications);
router.patch('/read-all', notificationsController.markAllNotificationsRead);
router.patch(
  '/:notificationId/read',
  positiveIdParam('notificationId'),
  handleValidationErrors,
  notificationsController.markNotificationRead
);

module.exports = router;
