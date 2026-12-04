ALTER TABLE "risk_analysis_jobs"
    ADD COLUMN "payload" JSONB NOT NULL DEFAULT '{}'::jsonb;
