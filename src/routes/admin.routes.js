'use strict';

const express = require('express');
const adminApprovalController = require('../controllers/adminApproval.controller');
const adminGovernanceController = require('../controllers/adminGovernance.controller');
const adminContentController = require('../controllers/adminContent.controller');
const adminAnalyticsController = require('../controllers/adminAnalytics.controller');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const { handleValidationErrors } = require('../middleware/validate.middleware');
const { positiveIdParam } = require('../validators/student.validator');
const { adminDriveApprovalValidation } = require('../validators/recruiter.validator');
const {
  paginationQueryValidation,
  listCompaniesValidation,
  verifyCompanyValidation,
  listRecruitersValidation,
  verifyRecruiterValidation,
  createCampusDriveValidation,
  createDepartmentValidation,
  updateDepartmentValidation,
  listStudentsValidation,
  updateStudentAcademicValidation,
  listAnnouncementsValidation,
  announcementPayloadValidation,
  updateAnnouncementValidation,
  publishAnnouncementValidation,
  listResourcesValidation,
  resourcePayloadValidation,
  updateResourceValidation,
  publishResourceValidation,
  listInquiriesValidation,
  updateInquiryStatusValidation,
  updateInstitutionSettingsValidation,
} = require('../validators/admin.validator');

const router = express.Router();

// Strict global Admin RBAC across every /api/admin/* endpoint
router.use(requireAuth, requireRole('admin'));

// ----------------------------------------------------------------------------
// 1. Executive Dashboard & Governance (adminGovernance.controller.js)
// ----------------------------------------------------------------------------
router.get('/dashboard', adminGovernanceController.getDashboard);

router.get(
  '/companies',
  listCompaniesValidation,
  handleValidationErrors,
  adminGovernanceController.listCompanies
);
router.patch(
  '/companies/:companyId/verify',
  verifyCompanyValidation,
  handleValidationErrors,
  adminGovernanceController.verifyCompany
);

router.get(
  '/recruiters',
  listRecruitersValidation,
  handleValidationErrors,
  adminGovernanceController.listRecruiters
);
router.patch(
  '/recruiters/:recruiterId/verify',
  verifyRecruiterValidation,
  handleValidationErrors,
  adminGovernanceController.verifyRecruiter
);

router.get('/departments', adminGovernanceController.listDepartments);
router.post(
  '/departments',
  createDepartmentValidation,
  handleValidationErrors,
  adminGovernanceController.createDepartment
);
router.put(
  '/departments/:departmentId',
  updateDepartmentValidation,
  handleValidationErrors,
  adminGovernanceController.updateDepartment
);

router.get(
  '/students',
  listStudentsValidation,
  handleValidationErrors,
  adminGovernanceController.listStudents
);
router.put(
  '/students/:studentId',
  updateStudentAcademicValidation,
  handleValidationErrors,
  adminGovernanceController.updateStudentAcademics
);

// ----------------------------------------------------------------------------
// 2. Placement Drives & Approvals (reuses existing adminApproval.controller.js)
// ----------------------------------------------------------------------------
router.get('/jobs', adminApprovalController.listDrivesForAdmin);
router.post(
  '/jobs',
  createCampusDriveValidation,
  handleValidationErrors,
  adminGovernanceController.createCampusDrive
);
router.patch(
  '/jobs/:driveId/approval',
  adminDriveApprovalValidation,
  handleValidationErrors,
  adminApprovalController.reviewDriveApproval
);

// ----------------------------------------------------------------------------
// 3. Content, Inquiries & Institution Settings (adminContent.controller.js)
// ----------------------------------------------------------------------------
router.get(
  '/announcements',
  listAnnouncementsValidation,
  handleValidationErrors,
  adminContentController.listAnnouncements
);
router.post(
  '/announcements',
  announcementPayloadValidation,
  handleValidationErrors,
  adminContentController.createAnnouncement
);
router.put(
  '/announcements/:announcementId',
  updateAnnouncementValidation,
  handleValidationErrors,
  adminContentController.updateAnnouncement
);
router.patch(
  '/announcements/:announcementId/publish',
  publishAnnouncementValidation,
  handleValidationErrors,
  adminContentController.setAnnouncementPublishState
);
router.delete(
  '/announcements/:announcementId',
  positiveIdParam('announcementId'),
  handleValidationErrors,
  adminContentController.deleteAnnouncement
);

router.get(
  '/resources',
  listResourcesValidation,
  handleValidationErrors,
  adminContentController.listResources
);
router.post(
  '/resources',
  resourcePayloadValidation,
  handleValidationErrors,
  adminContentController.createResource
);
router.put(
  '/resources/:resourceId',
  updateResourceValidation,
  handleValidationErrors,
  adminContentController.updateResource
);
router.patch(
  '/resources/:resourceId/publish',
  publishResourceValidation,
  handleValidationErrors,
  adminContentController.setResourcePublishState
);
router.delete(
  '/resources/:resourceId',
  positiveIdParam('resourceId'),
  handleValidationErrors,
  adminContentController.deleteResource
);

router.get(
  '/inquiries',
  listInquiriesValidation,
  handleValidationErrors,
  adminContentController.listInquiries
);
router.patch(
  '/inquiries/:inquiryId/status',
  updateInquiryStatusValidation,
  handleValidationErrors,
  adminContentController.updateInquiryStatus
);

router.get('/settings', adminContentController.listInstitutionSettings);
router.put(
  '/settings',
  updateInstitutionSettingsValidation,
  handleValidationErrors,
  adminContentController.updateInstitutionSettings
);

// ----------------------------------------------------------------------------
// 4. Monitoring, Analytics, Reports, CSV Export & Audit Logs
// ----------------------------------------------------------------------------
router.get(
  '/applications',
  paginationQueryValidation,
  handleValidationErrors,
  adminAnalyticsController.listApplications
);
router.get(
  '/interviews',
  paginationQueryValidation,
  handleValidationErrors,
  adminAnalyticsController.listInterviews
);
router.get(
  '/offers',
  paginationQueryValidation,
  handleValidationErrors,
  adminAnalyticsController.listOffers
);

router.get('/analytics/overview', adminAnalyticsController.getAnalyticsOverview);
router.get('/reports/departments', adminAnalyticsController.getDepartmentReport);
router.get('/reports/companies', adminAnalyticsController.getCompanyReport);
router.get('/reports/trends', adminAnalyticsController.getTrendsReport);
router.get('/reports/export', adminAnalyticsController.exportReportCsv);

router.get(
  '/audit-logs',
  paginationQueryValidation,
  handleValidationErrors,
  adminAnalyticsController.listAuditLogs
);

module.exports = router;
