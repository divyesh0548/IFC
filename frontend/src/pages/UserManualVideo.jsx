import { useEffect, useState } from 'react'
import { apiUrl } from '../config/api'

export default function UserManualVideo() {
  const [video, setVideo] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    fetch(apiUrl('/api/user-manual-videos/me'), { credentials: 'include' })
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok || !data.success) throw new Error(data.message || 'Could not load your user guide')
        if (active) setVideo(data.video)
      })
      .catch((err) => { if (active) setError(err.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  return <main style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
    <h1>User Manual</h1>
    <p>Your role specific guide is available to watch here or download for later.</p>
    {loading && <p>Loading video…</p>}
    {error && <p role="alert" style={{ color: '#b42318' }}>{error}</p>}
    {video && <>
      <h2>{video.title}</h2>
      <video controls playsInline preload="metadata" style={{ display: 'block', width: '100%', maxHeight: '72vh', background: '#111', borderRadius: 8 }} src={video.viewUrl} />
      <p><a href={video.downloadUrl}>Download {video.title} manual</a></p>
    </>}
  </main>
}
