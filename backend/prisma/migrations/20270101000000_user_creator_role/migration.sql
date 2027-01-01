-- Existing users have no recorded creator role. Leave those values NULL.
ALTER TABLE "ifc_users" ADD COLUMN "created_by_role" VARCHAR(50);
