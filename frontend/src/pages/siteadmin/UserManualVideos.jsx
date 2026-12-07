import { useCallback, useEffect, useState } from 'react'
import { apiUrl } from '../../config/api'
import ManagementPageHeader from '../../components/ManagementPageHeader'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import CloudUploadIcon from '@mui/icons-material/CloudUpload'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'

const ROLES = [
  ['welcome', 'Welcome Explainer Video'],
  ['company_admin', 'Company Admin'],
  ['company_co', 'Company Coordinator'],
  ['user', 'Process Owner'],
  ['approver', 'Approver'],
]

export default function UserManualVideos() {
  const [videos, setVideos] = useState([])
  const [files, setFiles] = useState({})
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    try {
      const response = await fetch(apiUrl('/api/siteadmin/user-manual-videos'), { credentials: 'include' })
      const data = await response.json()
      if (!response.ok || !data.success) throw new Error(data.message || 'Unable to load videos')
      setVideos(data.videos || [])
    } catch (err) { setError(err.message) }
  }, [])

  useEffect(() => { load() }, [load])

  async function upload(role) {
    if (!files[role]) return
    setBusy(role); setError(''); setNotice('')
    const body = new FormData()
    body.append('role', role)
    body.append('file', files[role])
    try {
      const response = await fetch(apiUrl('/api/siteadmin/user-manual-videos'), { method: 'POST', credentials: 'include', body })
      const data = await response.json()
      if (!response.ok || !data.success) throw new Error(data.message || 'Upload failed')
      setFiles((current) => ({ ...current, [role]: null }))
      setNotice(role === 'welcome' ? 'Welcome explainer video saved.' : `${ROLES.find(([key]) => key === role)?.[1]} video saved.`)
      await load()
    } catch (err) { setError(err.message) } finally { setBusy('') }
  }

  async function remove(role) {
    setBusy(role); setError(''); setNotice('')
    try {
      const response = await fetch(apiUrl(`/api/siteadmin/user-manual-videos/${role}`), { method: 'DELETE', credentials: 'include' })
      const data = await response.json()
      if (!response.ok || !data.success) throw new Error(data.message || 'Delete failed')
      setNotice(`${ROLES.find(([key]) => key === role)?.[1]} video removed.`)
      await load()
    } catch (err) { setError(err.message) } finally { setBusy('') }
  }

  return <ManagementPageHeader
    title="User Manual Videos"
    subtitle="Upload user role manuals and one shared explainer video for welcome emails."
  >
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    {notice && <Alert severity="success" sx={{ mb: 2 }}>{notice}</Alert>}
    <Box sx={{ display: 'grid', gap: 2 }}>
      {ROLES.map(([role, title]) => {
        const current = videos.find((item) => item.role === role)
        return <Paper component="section" key={role} variant="outlined" sx={{ p: 2.5, textAlign: 'left', borderRadius: 2 }}>
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>{title}</Typography>
          {role === 'welcome' && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            This video is shared with everyone who receives a welcome email. Replacing it keeps the same welcome video link.
          </Typography>}
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {current ? `Current video: ${current.originalFileName} · ${(current.fileSize / 1024 / 1024).toFixed(1)} MB` : 'No video uploaded yet.'}
          </Typography>
          {current?.viewUrl && <Box sx={{ mb: 2, maxWidth: 720 }}>
            <video controls playsInline preload="metadata" src={current.viewUrl} style={{ display: 'block', width: '100%', maxHeight: 420, background: '#111', borderRadius: 8 }} />
          </Box>}
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 1.5, flexWrap: 'wrap' }}>
            <input aria-label={`${title} MP4 video`} type="file" accept="video/mp4,.mp4" onChange={(event) => setFiles((items) => ({ ...items, [role]: event.target.files?.[0] || null }))} />
            <Button variant="contained" startIcon={<CloudUploadIcon />} disabled={!files[role] || Boolean(busy)} onClick={() => upload(role)}>
              {busy === role ? 'Saving…' : role === 'welcome' ? (current ? 'Replace explainer video' : 'Upload explainer video') : (current ? 'Replace video' : 'Upload video')}
            </Button>
            {current && role !== 'welcome' && <Button variant="outlined" color="error" startIcon={<DeleteOutlineIcon />} disabled={Boolean(busy)} onClick={() => remove(role)}>Remove</Button>}
          </Box>
        </Paper>
      })}
    </Box>
  </ManagementPageHeader>
}
