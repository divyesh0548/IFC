import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import {
  DOCUMENT_EXTENSION_GROUPS,
  DOCUMENT_UPLOAD_MAX_FILES,
  DOCUMENT_UPLOAD_MAX_FILE_SIZE_MB,
  DOCUMENT_UPLOAD_MAX_REQUEST_MB,
} from '../../lib/documentUploadRestrictions'

export default function DocumentUploadGuide({ files }) {
  const totalMB = files.reduce((sum, file) => sum + file.size, 0) / (1024 * 1024)
  const overLimit = files.length > DOCUMENT_UPLOAD_MAX_FILES || totalMB >= DOCUMENT_UPLOAD_MAX_REQUEST_MB

  return (
    <Box sx={{ width: '100%', minWidth: 0, bgcolor: 'action.hover', borderRadius: 1.5, p: 1.5 }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        Up to {DOCUMENT_UPLOAD_MAX_FILES} files per upload
      </Typography>
      <Typography variant="body2">
        Keep each file under {DOCUMENT_UPLOAD_MAX_FILE_SIZE_MB} MB and the total below {DOCUMENT_UPLOAD_MAX_REQUEST_MB} MB.
      </Typography>
      {files.length > 0 && (
        <Typography role="status" variant="body2" color={overLimit ? 'error' : 'text.secondary'}>
          {files.length} selected · {totalMB.toFixed(2)} MB total
          {overLimit && ' — Remove files to stay within the upload limits.'}
        </Typography>
      )}
      <Typography component="h4" variant="body2" sx={{ mt: 1, fontWeight: 600 }}>
        Accepted file types
      </Typography>
      <Box
        component="dl"
        sx={{
          m: 0, display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)',
          columnGap: 1.5, rowGap: 0.25, typography: 'caption',
        }}
      >
        {Object.entries(DOCUMENT_EXTENSION_GROUPS).map(([label, extensions]) => (
          <Box key={label} sx={{ display: 'contents' }}>
            <Box component="dt" sx={{ fontWeight: 600 }}>{label}</Box>
            <Box component="dd" sx={{ m: 0, color: 'text.secondary' }}>{extensions.join(', ')}</Box>
          </Box>
        ))}
      </Box>
    </Box>
  )
}
