-- CreateTable
CREATE TABLE "email_send_idempotency" (
    "idempotency_key" VARCHAR(64) NOT NULL,
    "payload_hash" VARCHAR(64) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "message_id" VARCHAR(255) NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(6),

    CONSTRAINT "email_send_idempotency_pkey" PRIMARY KEY ("idempotency_key")
);

-- CreateIndex
CREATE INDEX "email_send_idempotency_status_updated_at_idx" ON "email_send_idempotency"("status", "updated_at");
