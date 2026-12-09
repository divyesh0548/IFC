const express = require('express');
const controller = require('../../controllers/siteadmin/siteadmin');
const controlsLibraryController = require('../../controllers/siteadmin/controls_library');
const userQueryController = require('../../controllers/user_query');
const userManualVideosController = require('../../controllers/siteadmin/user_manual_videos');
const { verifySiteadminAuth } = require('../../modules/auth/auth.middleware');

const router = express.Router();

router.get('/companies', verifySiteadminAuth, controller.getCompanies);
router.get('/companies/delete-enabled', verifySiteadminAuth, controller.getCompanyDeleteEnabled);
router.get('/companies/:company_identifier/delete-preview', verifySiteadminAuth, controller.getCompanyDeletePreview);
router.delete('/companies/:company_identifier', verifySiteadminAuth, controller.deleteCompany);
router.post('/business-processes', verifySiteadminAuth, controller.createBusinessProcessManagementEntry);
router.get('/auditors', verifySiteadminAuth, controller.getAuditors);
router.post('/auditors', verifySiteadminAuth, controller.createAuditor);
router.get('/users/search-email', verifySiteadminAuth, controller.searchUsersByEmail);
router.patch('/users/change-email', verifySiteadminAuth, controller.changeUserEmail);
router.post('/companies/:company_identifier/company-admins', verifySiteadminAuth, controller.createCompanyAdmin);
router.get('/companies/:company_identifier', verifySiteadminAuth, controller.getCompanyByIdentifier);
router.post('/companies/create', verifySiteadminAuth, controller.createCompany);

router.get(
  '/controls-library/template',
  verifySiteadminAuth,
  controlsLibraryController.downloadControlsLibraryTemplate
);
router.get(
  '/controls-library/summary',
  verifySiteadminAuth,
  controlsLibraryController.getControlsLibrarySummary
);
router.get(
  '/controls-library/sub-processes',
  verifySiteadminAuth,
  controlsLibraryController.listControlsLibrarySubProcesses
);
router.get(
  '/controls-library',
  verifySiteadminAuth,
  controlsLibraryController.listControlsLibrary
);
router.get(
  '/controls-library/:id',
  verifySiteadminAuth,
  controlsLibraryController.getControlsLibraryById
);
router.put(
  '/controls-library/:id',
  verifySiteadminAuth,
  controlsLibraryController.updateControlsLibrary
);
router.post(
  '/controls-library/upload',
  verifySiteadminAuth,
  controlsLibraryController.handleControlsLibraryUpload,
  controlsLibraryController.uploadControlsLibrary
);

router.get('/user-queries', verifySiteadminAuth, userQueryController.getUserQueries);
router.patch('/user-queries/:id/reviewed', verifySiteadminAuth, userQueryController.markUserQueryReviewed);

router.get('/user-manual-videos', verifySiteadminAuth, userManualVideosController.list);
router.post('/user-manual-videos', verifySiteadminAuth, userManualVideosController.handleUpload, userManualVideosController.save);
router.delete('/user-manual-videos/:role', verifySiteadminAuth, userManualVideosController.remove);

module.exports = router;
