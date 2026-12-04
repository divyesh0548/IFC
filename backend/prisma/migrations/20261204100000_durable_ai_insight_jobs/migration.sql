CREATE TABLE "ai_insight_jobs" (
    "id" UUID NOT NULL,
    "job_type" VARCHAR(32) NOT NULL,
    "company_identifier" VARCHAR(255) NOT NULL,
    "requested_by_email" VARCHAR(255) NOT NULL,
    "unit_id" VARCHAR(255),
    "status" VARCHAR(32) NOT NULL DEFAULT 'queued',
    "payload" JSONB NOT NULL,
    "total" INTEGER NOT NULL DEFAULT 0,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "generated" INTEGER NOT NULL DEFAULT 0,
    "skipped_existing" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "current_form_id" VARCHAR(255),
    "current_control_number" VARCHAR(255),
    "message" TEXT,
    "dry_run" BOOLEAN NOT NULL DEFAULT false,
    "dry_run_text" TEXT,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_insight_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ai_insight_jobs_pending_idx"
    ON "ai_insight_jobs"("job_type", "status", "created_at");
CREATE INDEX "ai_insight_jobs_owner_idx"
    ON "ai_insight_jobs"("company_identifier", "requested_by_email", "created_at");
