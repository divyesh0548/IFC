import { Navigate, useLocation } from 'react-router-dom'
import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import Typography from '@mui/material/Typography'
import { useSyncGlobalLoading } from '../contexts/GlobalLoadingContext'
import { useAuth } from '../contexts/AuthContext'
import { afterLogin, authPath, returnTarget, ROLE_HOME_ROUTES } from '../utils/authRedirect'

function RoleBasedProtectedRoute({ children, allowedRoles = [] }) {
  const location = useLocation()
  const {
    loading,
    isAuthenticated,
    role: userRole,
    requiresPasswordUpdate,
  } = useAuth()

  useSyncGlobalLoading(loading)

  if (loading) {
    return (
      <Box
        sx={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 1.5,
          bgcolor: 'background.default',
          color: 'text.secondary',
        }}
      >
        <CircularProgress color="secondary" />
        <Typography variant="body2">Loading your workspace…</Typography>
      </Box>
    )
  }

  if (!isAuthenticated) {
    return <Navigate to={authPath('/login', returnTarget(location))} replace />
  }

  if (requiresPasswordUpdate && location.pathname !== '/update-password') {
    return <Navigate to={afterLogin(userRole, returnTarget(location), true)} replace />
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(userRole)) {
    const redirectPath = ROLE_HOME_ROUTES[userRole] || '/login'
    return <Navigate to={redirectPath} replace />
  }

  return children
}

export default RoleBasedProtectedRoute
