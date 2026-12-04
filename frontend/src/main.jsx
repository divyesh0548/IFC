import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import CssBaseline from '@mui/material/CssBaseline'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs'
import './index.css'
import App from './App.jsx'
import { BrowserRouter } from 'react-router-dom'
import { ThemeProvider } from './contexts/ThemeContext'
import { AuthProvider } from './contexts/AuthContext'

// A deployment can replace hashed Vite chunks while an existing browser tab is
// still open. When a lazy route then requests a chunk from the previous build,
// reload once so the browser gets the current entry point and asset names.
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault()

    const payload = event.payload
    const errorText = typeof payload === 'string'
      ? payload
      : String(payload?.message || payload || '')
    const failedModuleUrl = errorText.match(/https?:\/\/[^\s'"<>]+/)?.[0]
    const recoveryKey = `ifc:chunk-reload:${failedModuleUrl || window.location.pathname}`
    const now = Date.now()

    try {
      const previousAttempt = Number(window.sessionStorage.getItem(recoveryKey) || 0)
      if (now - previousAttempt < 30_000) {
        console.error('A frontend module could not be loaded after the automatic refresh.', payload)
        return
      }
      window.sessionStorage.setItem(recoveryKey, String(now))
    } catch (storageError) {
      // Continue with the recovery reload if browser storage is unavailable.
    }

    window.location.reload()
  })
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ThemeProvider>
      <LocalizationProvider dateAdapter={AdapterDayjs}>
        <CssBaseline />
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </LocalizationProvider>
    </ThemeProvider>
  </StrictMode>
)
