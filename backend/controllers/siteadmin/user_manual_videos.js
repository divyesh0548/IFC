const multer = require('multer');
const { prisma } = require('../../lib/prisma');
const { uploadFileToS3, deleteFileFromS3, getPresignedUrl } = require('../../utils/s3Upload');

const ROLES = {
  welcome: 'Welcome Explainer Video',
  company_admin: 'Company Admin',
  company_co: 'Company Coordinator',
  user: 'Process Owner',
  approver: 'Approver',
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/\.mp4$/i.test(file.originalname || '') && (!file.mimetype || file.mimetype === 'video/mp4' || file.mimetype === 'application/octet-stream')) {
      cb(null, true);
      return;
    }
    cb(new Error('Only MP4 video files are allowed'));
  },
});

function handleUpload(req, res, next) {
  upload.single('file')(req, res, (error) => {
    if (error) return res.status(400).json({ success: false, message: error.message || 'Video upload failed' });
    next();
  });
}

function safeName(name) {
  return String(name || 'manual.mp4').replace(/[\\/]/g, '_').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-200);
}

async function list(_req, res) {
  try {
    const videos = await prisma.$queryRaw`SELECT id, role, title, original_file_name AS "originalFileName", s3_key AS "s3Key", mime_type AS "mimeType", file_size AS "fileSize", uploaded_by AS "uploadedBy", created_at AS "createdAt", updated_at AS "updatedAt" FROM user_manual_videos ORDER BY role`;
    const videosWithPlayback = await Promise.all(videos.map(async (v) => ({
      ...v,
      fileSize: Number(v.fileSize),
      title: ROLES[v.role] || v.title,
      viewUrl: await getPresignedUrl(v.s3Key, 3600, {
        responseContentType: v.mimeType,
        responseContentDisposition: `inline; filename="${(ROLES[v.role] || v.title).replace(/["\\\r\n]/g, '')}.mp4"`,
      }),
    })));
    return res.json({ success: true, videos: videosWithPlayback });
  } catch (error) {
    console.error('List user manual videos failed:', error);
    return res.status(500).json({ success: false, message: 'Unable to load user manual videos' });
  }
}

async function save(req, res) {
  const role = String(req.body?.role || '');
  if (!ROLES[role]) return res.status(400).json({ success: false, message: 'Select a supported user type' });
  if (!req.file) return res.status(400).json({ success: false, message: 'Choose an MP4 video file' });

  let newKey;
  let recordSaved = false;
  try {
    const existingRows = await prisma.$queryRaw`SELECT s3_key AS "s3Key" FROM user_manual_videos WHERE role = ${role} LIMIT 1`;
    const existing = existingRows[0];
    const originalFileName = safeName(req.file.originalname);
    newKey = await uploadFileToS3(req.file.buffer, originalFileName, `User Manual Videos/${role}`);
    const recordRows = await prisma.$queryRaw`
      INSERT INTO user_manual_videos (role, title, original_file_name, s3_key, mime_type, file_size, uploaded_by, created_at, updated_at)
      VALUES (${role}, ${ROLES[role]}, ${originalFileName}, ${newKey}, 'video/mp4', ${BigInt(req.file.size)}, ${req.user?.email_id || 'siteadmin'}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT (role) DO UPDATE SET title = EXCLUDED.title, original_file_name = EXCLUDED.original_file_name,
        s3_key = EXCLUDED.s3_key, mime_type = EXCLUDED.mime_type, file_size = EXCLUDED.file_size,
        uploaded_by = EXCLUDED.uploaded_by, updated_at = CURRENT_TIMESTAMP
      RETURNING id, role, title, original_file_name AS "originalFileName", s3_key AS "s3Key", mime_type AS "mimeType", file_size AS "fileSize", uploaded_by AS "uploadedBy", created_at AS "createdAt", updated_at AS "updatedAt"
    `;
    const record = recordRows[0];
    recordSaved = Boolean(record);
    if (existing?.s3Key && existing.s3Key !== record?.s3Key) {
      try {
        await deleteFileFromS3(existing.s3Key);
      } catch (cleanupError) {
        console.warn('Replaced user manual video remains in S3 and could not be removed:', cleanupError.message);
      }
    }
    return res.json({ success: true, video: { ...record, fileSize: Number(record.fileSize) } });
  } catch (error) {
    if (newKey && !recordSaved) await deleteFileFromS3(newKey).catch(() => {});
    console.error('Save user manual video failed:', error);
    return res.status(500).json({ success: false, message: 'Unable to save user manual video' });
  }
}

async function remove(req, res) {
  const role = String(req.params.role || '');
  if (!ROLES[role]) return res.status(400).json({ success: false, message: 'Unsupported user type' });
  if (role === 'welcome') return res.status(400).json({ success: false, message: 'The shared welcome explainer cannot be removed; upload a replacement instead' });
  try {
    const existingRows = await prisma.$queryRaw`SELECT s3_key AS "s3Key" FROM user_manual_videos WHERE role = ${role} LIMIT 1`;
    const existing = existingRows[0];
    if (existing) {
      await prisma.$executeRaw`DELETE FROM user_manual_videos WHERE role = ${role}`;
      await deleteFileFromS3(existing.s3Key);
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Remove user manual video failed:', error);
    return res.status(500).json({ success: false, message: 'Unable to remove user manual video' });
  }
}

async function forCurrentUser(req, res) {
  const role = req.user?.role;
  if (!ROLES[role]) return res.status(403).json({ success: false, message: 'No manual video is available for this user type' });
  try {
    const videoRows = await prisma.$queryRaw`SELECT title, s3_key AS "s3Key", mime_type AS "mimeType", file_size AS "fileSize", updated_at AS "updatedAt" FROM user_manual_videos WHERE role = ${role} LIMIT 1`;
    const video = videoRows[0];
    if (!video) return res.status(404).json({ success: false, message: 'No user manual video is available yet' });
    const safeTitle = ROLES[role].replace(/["\\\r\n]/g, '');
    const viewUrl = await getPresignedUrl(video.s3Key, 3600, { responseContentType: video.mimeType, responseContentDisposition: `inline; filename="${safeTitle}.mp4"` });
    const downloadUrl = await getPresignedUrl(video.s3Key, 3600, { responseContentType: video.mimeType, responseContentDisposition: `attachment; filename="${safeTitle}.mp4"` });
    return res.json({ success: true, video: { title: ROLES[role], fileSize: Number(video.fileSize), uploadedAt: video.updatedAt, viewUrl, downloadUrl } });
  } catch (error) {
    console.error('Get current user manual video failed:', error);
    return res.status(500).json({ success: false, message: 'Unable to load user manual video' });
  }
}

async function welcomeVideo(_req, res) {
  try {
    const videoRows = await prisma.$queryRaw`SELECT title, s3_key AS "s3Key", mime_type AS "mimeType", file_size AS "fileSize", updated_at AS "updatedAt" FROM user_manual_videos WHERE role = 'welcome' LIMIT 1`;
    const video = videoRows[0];
    if (!video) return res.status(404).json({ success: false, message: 'The introductory video is not available yet' });

    const safeTitle = String(video.title || 'IFC Welcome Video').replace(/["\\\r\n]/g, '');
    const viewUrl = await getPresignedUrl(video.s3Key, 3600, {
      responseContentType: video.mimeType || 'video/mp4',
      responseContentDisposition: `inline; filename="${safeTitle}.mp4"`,
    });
    const downloadUrl = await getPresignedUrl(video.s3Key, 3600, {
      responseContentType: video.mimeType || 'video/mp4',
      responseContentDisposition: `attachment; filename="${safeTitle}.mp4"`,
    });

    return res.json({
      success: true,
      video: {
        title: video.title || 'IFC Welcome Video',
        fileSize: Number(video.fileSize),
        uploadedAt: video.updatedAt,
        viewUrl,
        downloadUrl,
      },
    });
  } catch (error) {
    console.error('Get welcome video failed:', error);
    return res.status(500).json({ success: false, message: 'Unable to load the introductory video' });
  }
}

module.exports = { list, save, remove, handleUpload, forCurrentUser, welcomeVideo };
