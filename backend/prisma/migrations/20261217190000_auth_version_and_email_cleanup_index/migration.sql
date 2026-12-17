-- DropIndex
DROP INDEX "email_send_idempotency_status_updated_at_idx";

-- AlterTable
ALTER TABLE "ifc_users" ADD COLUMN "auth_version" BIGINT NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "email_send_idempotency_updated_at_idx" ON "email_send_idempotency"("updated_at");
