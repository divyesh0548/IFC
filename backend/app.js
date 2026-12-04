const express = require('express');
const dotenv = require('dotenv');
const cors = require('cors');
const cookieParser = require('cookie-parser');

// Load environment variables first
dotenv.config();

const { assertAllowedNodeEnv } = require('./utils/node_env');
assertAllowedNodeEnv();

const { runReminderEmails } = require('./scripts/reminder_emails/reminder_emails');
const { runApproverReminderEmails } = require('./scripts/reminder_emails/approver_reminder_emails');
const { runIneffectiveReminderEmails } = require('./scripts/reminder_emails/ineffective_reminder_emails');
const { runDeficiencyReviewReminderEmails } = require('./scripts/reminder_emails/deficiency_review_reminder_emails');
const { runPendingLoginEmails } = require('./scripts/login_email_sender');
const { runPendingRacmActiveUserEmails } = require('./scripts/racm_active_user_email_sender');
const { runPendingRacmInactiveUserEmails } = require('./scripts/racm_inactive_user_email_sender');
const { runPendingUserQueryEmails } = require('./scripts/user_query_email_sender');
const {
  runPendingChangeRequestCoordinatorEmails,
  runPendingChangeRequestReviewEmails,
} = require('./utils/change_request_coordinator_email');
const { runBootstrap } = require('./config/bootstrap');
const { checkDatabaseConnectivity, formatDbConnectionError, isPgConnectionError,} = require('./utils/db');

function logScheduledJobError(jobName, error) {
  if (isPgConnectionError(error)) {
    console.warn(`[${jobName}] skipped: ${formatDbConnectionError(error)}`);
    return;
  }
  console.error(`Error in ${jobName}:`, error);
}

const app = express();
const PORT = process.env.PORT;

const allowedOrigins = (process.env.VITE_FRONTEND_URL || '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

// CORS configuration
app.use(cors({
  origin(origin, callback) {
    if (!origin) {
      return callback(null, true);
    }

    const normalizedOrigin = String(origin).replace(/\/+$/, '');
    const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalizedOrigin);
    if (allowedOrigins.includes(normalizedOrigin) || isLocalhost) {
      return callback(null, true);
    }

    return callback(new Error(`CORS blocked origin: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization'],
}));

// Middleware (large limit for client-parsed Excel row payloads)
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Request logging middleware (after body parsing so req.body is available)
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  console.log(`\n[${timestamp}] ${req.method} ${req.path}`);
  
  if (req.body && Object.keys(req.body).length > 0 && !req.path.includes('/bulk-import-rows')) {
    console.log('Body:', JSON.stringify(req.body, null, 2));
  }
  if (Object.keys(req.query).length > 0) {
    console.log('Query:', req.query);
  }
  
  // Log response status when it finishes
  const originalSend = res.send;
  res.send = function(data) {
    console.log(`[${timestamp}] ${req.method} ${req.path} - Status: ${res.statusCode}`);
    return originalSend.call(this, data);
  };
  
  next();
});


app.use('/api', require('./routes'));

const path = require('path');

// Then static files
app.use(express.static(path.join(__dirname, "../frontend/dist")));

// Then catch-all for React
// app.get(/.*/, (req, res) => {
//   res.sendFile(path.join(__dirname, "../frontend/dist/index.html"));
// });


// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'OK', message: 'Server is running' });
});


function startScheduledJobs() {
  const { runAutomaticRacmFailure } = require('./utils/racm_failure');
  setInterval(() => { runAutomaticRacmFailure().catch((error) => logScheduledJobError('automatic RACM failure', error)); }, 60 * 1000);

  const { runNextRiskAnalysisJob } = require('./utils/risk_analysis_jobs');
  setInterval(() => { void runNextRiskAnalysisJob(); }, 5000).unref();
  void runNextRiskAnalysisJob();

  const companyCoController = require('./controllers/company_co/company_co');
  const designGapController = require('./controllers/company_co/design_gap_insights');
  setInterval(() => {
    void companyCoController.runNextKeyManualInsightJob();
    void designGapController.runNextDesignGapJob();
  }, 5000).unref();
  void companyCoController.runNextKeyManualInsightJob();
  void designGapController.runNextDesignGapJob();

  console.log('Starting change-request coordinator email scheduler (runs every 1 minute)...');
  setInterval(() => {
    Promise.all([
      runPendingChangeRequestCoordinatorEmails(),
      runPendingChangeRequestReviewEmails(),
    ]).catch((error) => logScheduledJobError('change-request email job', error));
  }, 60 * 1000);
  void Promise.all([
    runPendingChangeRequestCoordinatorEmails(),
    runPendingChangeRequestReviewEmails(),
  ]).catch((error) => logScheduledJobError('change-request email job', error));

  console.log('Starting reminder emails scheduler (runs every 1 minute)...');
  setInterval(async () => {
    try {
      await runReminderEmails();
    } catch (error) {
      logScheduledJobError('reminder emails job', error);
    }
  }, 60 * 1000);

  console.log('Starting approver reminder emails scheduler (runs every 1 minute)...');
  setInterval(async () => {
    try {
      await runApproverReminderEmails();
    } catch (error) {
      logScheduledJobError('approver reminder emails job', error);
    }
  }, 60 * 1000);

  console.log('Starting ineffective RACM reminder emails scheduler (runs every 1 minute)...');
  setInterval(async () => {
    try {
      await runIneffectiveReminderEmails();
    } catch (error) {
      logScheduledJobError('ineffective reminder emails job', error);
    }
  }, 60 * 1000);

  console.log('Starting deficiency review reminder emails scheduler (runs every 1 minute)...');
  setInterval(async () => {
    try {
      await runDeficiencyReviewReminderEmails();
    } catch (error) {
      logScheduledJobError('deficiency review reminder emails job', error);
    }
  }, 60 * 1000);

  console.log('Starting login email scheduler (runs every 1 minute)...');
  setInterval(async () => {
    try {
      await runPendingLoginEmails();
    } catch (error) {
      logScheduledJobError('login email job', error);
    }
  }, 60 * 1000);

  console.log('Starting active RACM user email scheduler (runs every 1 minute)...');
  setInterval(async () => {
    try {
      await runPendingRacmActiveUserEmails();
    } catch (error) {
      logScheduledJobError('active RACM user email job', error);
    }
  }, 60 * 1000);

  console.log('Starting inactive RACM user email scheduler (runs every 1 minute)...');
  setInterval(async () => {
    try {
      await runPendingRacmInactiveUserEmails();
    } catch (error) {
      logScheduledJobError('inactive RACM user email job', error);
    }
  }, 60 * 1000);

  console.log('Starting user query email scheduler (runs every 1 minute)...');
  setInterval(async () => {
    try {
      await runPendingUserQueryEmails();
    } catch (error) {
      logScheduledJobError('user query email job', error);
    }
  }, 60 * 1000);
}

// Probe DB, run bootstrap, then start HTTP + schedulers.
(async () => {
  const connectivity = await checkDatabaseConnectivity();
  if (connectivity.ok) {
    console.log(`[db] ${connectivity.message}`);
  } else {
    console.warn(`[db] ${connectivity.message}`);
  }

  try {
    await runBootstrap();
  } catch (error) {
    console.error('Server bootstrap failed. Starting anyway.', error);
  }

  if (connectivity.ok) {
    try {
      const { recoverInterruptedAiInsightJobs } = require('./utils/ai_insight_jobs');
      await recoverInterruptedAiInsightJobs();
    } catch (error) {
      console.error('[AI insight jobs] Could not recover interrupted jobs:', error.message || error);
    }
  }

  startScheduledJobs();

  app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
})();

