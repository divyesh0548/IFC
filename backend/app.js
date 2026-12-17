const express = require('express');
const dotenv = require('dotenv');
const cors = require('cors');
const cookieParser = require('cookie-parser');

// Load environment variables first
dotenv.config();

const {
  configureRuntimeLogging,
  logProductionApiRequest,
} = require('./utils/logger');
configureRuntimeLogging();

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
const { runExclusiveEmailJob } = require('./utils/email_job_runner');
const { runEmailIdempotencyCleanup } = require('./utils/send_email');
const {
  runPendingChangeRequestCoordinatorEmails,
  runPendingChangeRequestReviewEmails,
} = require('./utils/change_request_coordinator_email');
const { runBootstrap } = require('./config/bootstrap');
const { checkDatabaseConnectivity, formatDbConnectionError, isPgConnectionError,} = require('./utils/db');

function logScheduledJobError(jobName, error) {
  if (isPgConnectionError(error)) {
    if (isDevelopmentLoggingEnabled) {
      console.warn(`[${jobName}] skipped: ${formatDbConnectionError(error)}`);
    } else {
      console.warn(`[${jobName}] skipped because the database is unavailable.`);
    }
    return;
  }
  if (isDevelopmentLoggingEnabled) {
    console.error(`Error in ${jobName}:`, error);
  } else {
    console.error(`Scheduled job failed: ${jobName}`);
  }
}

const app = express();
const PORT = process.env.PORT;
const isDevelopmentLoggingEnabled = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'development';

const allowedOrigins = [process.env.FRONTEND_URL]
  .filter(Boolean)
  .flatMap((origins) => origins.split(','))
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

// CORS configuration
app.use(cors({
  origin(origin, callback) {
    if (!origin) {
      return callback(null, true);
    }

    const normalizedOrigin = String(origin).replace(/\/+$/, '');
    if (allowedOrigins.includes(normalizedOrigin)) {
      return callback(null, true);
    }

    return callback(new Error(`CORS blocked origin: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization'],
}));

// Middleware (large limit for client-parsed Excel row payloads)
app.use('/api/control-forms/bulk-import-rows', express.json({ limit: '500mb' }));
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Detailed API request logging is enabled only in development. Production logs
// contain the method and response status only; no paths, query strings, or bodies.
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  const isApiRequest = req.path === '/api' || req.path.startsWith('/api/');
  if (isDevelopmentLoggingEnabled) {
    console.log(`\n[${timestamp}] ${req.method} ${req.path}`);
    if (req.body && Object.keys(req.body).length > 0 && !req.path.includes('/bulk-import-rows')) {
      console.log('Body:', JSON.stringify(req.body, null, 2));
    }
    if (Object.keys(req.query).length > 0) {
      console.log('Query:', req.query);
    }
  }

  res.once('finish', () => {
    if (isDevelopmentLoggingEnabled) {
      console.log(`[${timestamp}] ${req.method} ${req.path} - Status: ${res.statusCode}`);
    } else if (isApiRequest) {
      logProductionApiRequest(req.method, res.statusCode, timestamp);
    }
  });
  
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
  const cleanupEmailIdempotency = () => {
    void runEmailIdempotencyCleanup().catch((error) => {
      logScheduledJobError('email idempotency cleanup', error);
    });
  };
  cleanupEmailIdempotency();
  setInterval(cleanupEmailIdempotency, 5 * 60 * 1000).unref();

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

  const emailJobs = [
    // Coordinator-facing assignment/change work runs before owner notifications.
    ['change-request coordinator email job', () => runPendingChangeRequestCoordinatorEmails()],
    ['RACM submission reminder email job', runReminderEmails],
    ['ineffective RACM reminder email job', runIneffectiveReminderEmails],
    ['approver reminder email job', runApproverReminderEmails],
    ['deficiency review reminder email job', runDeficiencyReviewReminderEmails],
    ['change-request process-owner email job', () => runPendingChangeRequestReviewEmails()],
    ['login email job', runPendingLoginEmails],
    ['active RACM user email job', runPendingRacmActiveUserEmails],
    ['inactive RACM user email job', runPendingRacmInactiveUserEmails],
    ['user query email job', runPendingUserQueryEmails],
  ];

  function scheduleEmailJobs() {
    for (const [jobName, job] of emailJobs) {
      void runExclusiveEmailJob(jobName, job).catch((error) => logScheduledJobError(jobName, error));
    }
  }

  for (const [jobName] of emailJobs) {
    console.log(`Starting ${jobName} scheduler (runs every 1 minute, serialized).`);
  }
  scheduleEmailJobs();
  setInterval(scheduleEmailJobs, 60 * 1000);
}

// Probe DB, run bootstrap, then start HTTP + schedulers.
(async () => {
  const connectivity = await checkDatabaseConnectivity();
  if (connectivity.ok) {
    console.log(isDevelopmentLoggingEnabled ? `[db] ${connectivity.message}` : '[db] connected');
  } else {
    console.warn(isDevelopmentLoggingEnabled ? `[db] ${connectivity.message}` : '[db] unavailable');
  }

  try {
    await runBootstrap();
  } catch (error) {
    if (isDevelopmentLoggingEnabled) {
      console.error('Server bootstrap failed. Starting anyway.', error);
    } else {
      console.error('Server bootstrap failed. Starting anyway.');
    }
  }

  if (connectivity.ok) {
    try {
      const { recoverInterruptedAiInsightJobs } = require('./utils/ai_insight_jobs');
      await recoverInterruptedAiInsightJobs();
    } catch (error) {
      if (isDevelopmentLoggingEnabled) {
        console.error('[AI insight jobs] Could not recover interrupted jobs:', error.message || error);
      } else {
        console.error('[AI insight jobs] Could not recover interrupted jobs.');
      }
    }
  }

  startScheduledJobs();

  app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
})();

