'use strict';

const express = require('express');
const referenceController = require('../controllers/reference.controller');

const router = express.Router();

router.get('/health', referenceController.getHealth);
router.get('/departments', referenceController.listDepartments);
router.get('/skills', referenceController.listSkills);

module.exports = router;
