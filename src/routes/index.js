'use strict';

const express = require('express');
const referenceRoutes = require('./reference.routes');
const publicRoutes = require('./public.routes');
const authRoutes = require('./auth.routes');
const studentRoutes = require('./student.routes');
const jobsRoutes = require('./jobs.routes');
const filesRoutes = require('./files.routes');
const recruiterRoutes = require('./recruiter.routes');
const adminApprovalRoutes = require('./adminApproval.routes');
const notificationsRoutes = require('./notifications.routes');

const router = express.Router();

router.use('/', referenceRoutes);
router.use('/public', publicRoutes);
router.use('/auth', authRoutes);
router.use('/student', studentRoutes);
router.use('/jobs', jobsRoutes);
router.use('/files', filesRoutes);
router.use('/recruiter', recruiterRoutes);
router.use('/admin', adminApprovalRoutes);
router.use('/notifications', notificationsRoutes);

module.exports = router;
