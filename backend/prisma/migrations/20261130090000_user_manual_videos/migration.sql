CREATE TABLE "user_manual_videos" (
  "id" SERIAL NOT NULL,
  "role" VARCHAR(50) NOT NULL,
  "title" VARCHAR(255) NOT NULL,
  "original_file_name" VARCHAR(255) NOT NULL,
  "s3_key" VARCHAR(1024) NOT NULL,
  "mime_type" VARCHAR(100) NOT NULL,
  "file_size" BIGINT NOT NULL,
  "uploaded_by" VARCHAR(255) NOT NULL,
  "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(6) NOT NULL,
  CONSTRAINT "user_manual_videos_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_manual_videos_role_key" ON "user_manual_videos"("role");
