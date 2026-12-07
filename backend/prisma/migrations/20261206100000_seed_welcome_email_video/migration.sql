INSERT INTO user_manual_videos (
  role,
  title,
  original_file_name,
  s3_key,
  mime_type,
  file_size,
  uploaded_by,
  created_at,
  updated_at
)
VALUES (
  'welcome',
  'IFC Welcome Video',
  'IFC-Explainer.mp4',
  'User Manual Videos/welcome/1796574317872-846568689.mp4',
  'video/mp4',
  22641823,
  'system',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT (role) DO UPDATE SET
  title = EXCLUDED.title,
  original_file_name = EXCLUDED.original_file_name,
  s3_key = EXCLUDED.s3_key,
  mime_type = EXCLUDED.mime_type,
  file_size = EXCLUDED.file_size,
  uploaded_by = EXCLUDED.uploaded_by,
  updated_at = CURRENT_TIMESTAMP;
