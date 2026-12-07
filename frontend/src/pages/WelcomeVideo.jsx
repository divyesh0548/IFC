import { useEffect, useState } from 'react'
import { apiUrl } from '../config/api'

export default function WelcomeVideo() {
  const [video, setVideo] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    fetch(apiUrl('/api/user-manual-videos/welcome'))
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok || !data.success) throw new Error(data.message || 'Could not load the introductory video')
        if (active) setVideo(data.video)
      })
      .catch((err) => { if (active) setError(err.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  return <main style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
    <h1>IFC Introductory Video</h1>
    <p>Watch this short introduction to the IFC review process.</p>
    {loading && <p>Loading video…</p>}
    {error && <p role="alert" style={{ color: '#b42318' }}>{error}</p>}
    {video && <>
      <video controls playsInline preload="metadata" style={{ display: 'block', width: '100%', maxHeight: '72vh', background: '#111', borderRadius: 8 }} src={video.viewUrl} />
      <p><a href={video.downloadUrl}>Download the introductory video</a></p>
    </>}
  </main>
}
