import React, { useState } from 'react'
import { useTheme } from '@mui/material/styles'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Paper from '@mui/material/Paper'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import SearchRoundedIcon from '@mui/icons-material/SearchRounded'
import { toast } from 'react-hot-toast'
import ManagementPageHeader from '../../components/ManagementPageHeader'
import { apiUrl } from '../../config/api'
import { useSyncGlobalLoading } from '../../contexts/GlobalLoadingContext'
import { TABLE_HEADER_BG, TABLE_ROW_HOVER_BG } from '../../uiConstants'

const ROLE_LABELS = {
  company_co: 'Company Coordinator',
  approver: 'Approver',
  user: 'Process Owner',
  company_admin: 'Company Admin',
}

function UserEmailManagement() {
  const theme = useTheme()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [selectedUser, setSelectedUser] = useState(null)
  const [newEmail, setNewEmail] = useState('')
  const [searching, setSearching] = useState(false)
  const [saving, setSaving] = useState(false)
  const [searched, setSearched] = useState(false)
  const [error, setError] = useState('')

  useSyncGlobalLoading(searching || saving)

  const searchUsers = async (event) => {
    event?.preventDefault()
    const normalizedQuery = query.trim()
    if (normalizedQuery.length < 3) {
      setError('Enter at least 3 characters of the current email ID.')
      return
    }

    setSearching(true)
    setError('')
    setSelectedUser(null)
    setResults([])
    setSearched(true)
    try {
      const response = await fetch(
        apiUrl(`/api/siteadmin/users/search-email?email_id=${encodeURIComponent(normalizedQuery)}`),
        { credentials: 'include' }
      )
      const data = await response.json()
      if (!response.ok || !data?.success) throw new Error(data?.message || 'Failed to search users.')
      setResults(Array.isArray(data.data) ? data.data : [])
    } catch (fetchError) {
      setError(fetchError.message || 'Network error while searching users.')
    } finally {
      setSearching(false)
    }
  }

  const selectUser = (user) => {
    setSelectedUser(user)
    setNewEmail('')
    setError('')
  }

  const changeEmail = async (event) => {
    event.preventDefault()
    if (!selectedUser) return
    const normalizedEmail = newEmail.trim().toLowerCase()
    if (!normalizedEmail) {
      setError('Enter the new email ID.')
      return
    }
    if (normalizedEmail === String(selectedUser.email_id || '').trim().toLowerCase()) {
      setError('Enter an email ID different from the current one.')
      return
    }

    setSaving(true)
    setError('')
    try {
      const response = await fetch(apiUrl('/api/siteadmin/users/change-email'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ user_id: selectedUser.id, new_email_id: normalizedEmail }),
      })
      const data = await response.json()
      if (!response.ok || !data?.success) throw new Error(data?.message || 'Failed to change the email ID.')

      toast.success(data.message || 'Email ID updated successfully.')
      const updatedUser = { ...selectedUser, email_id: normalizedEmail }
      setSelectedUser(updatedUser)
      setResults((current) => current.map((user) => user.id === updatedUser.id ? updatedUser : user))
      setQuery(normalizedEmail)
      setNewEmail('')
      setSearched(false)
    } catch (saveError) {
      setError(saveError.message || 'Network error while changing the email ID.')
    } finally {
      setSaving(false)
    }
  }

  const borderColor = theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(15,35,60,0.12)'
  const cellSx = { px: 2, py: 1.5, borderBottom: `1px solid ${borderColor}`, verticalAlign: 'middle' }

  return (
    <ManagementPageHeader
      title="User Email Management"
      subtitle="Find an account by its current email ID and update its login email."
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
        <Paper component="form" onSubmit={searchUsers} variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
          <Box sx={{ display: 'flex', gap: 1.25, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <TextField
              label="Current email ID"
              type="text"
              inputProps={{ inputMode: 'email' }}
              size="small"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Enter all or part of an email address"
              helperText="Search requires at least 3 characters."
              sx={{ width: { xs: '100%', sm: 420 } }}
              disabled={searching || saving}
            />
            <Button type="submit" variant="contained" startIcon={searching ? <CircularProgress size={17} color="inherit" /> : <SearchRoundedIcon />} disabled={searching || saving} sx={{ minHeight: 40, textTransform: 'none', fontWeight: 700 }}>
              Search users
            </Button>
          </Box>
        </Paper>

        {error && <Alert severity="error">{error}</Alert>}

        {(searching || results.length > 0 || searched) && (
          <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
            <TableContainer>
              <Table size="small" sx={{ minWidth: 650 }}>
                <TableHead>
                  <TableRow sx={{ backgroundColor: TABLE_HEADER_BG }}>
                    {['Name', 'Current email ID', 'User type', 'Company', 'Action'].map((label) => (
                      <TableCell key={label} sx={{ ...cellSx, fontWeight: 700, color: 'text.secondary' }}>{label}</TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {searching ? (
                    <TableRow><TableCell colSpan={5} align="center" sx={{ py: 4 }}><CircularProgress size={24} /></TableCell></TableRow>
                  ) : results.length === 0 ? (
                    <TableRow><TableCell colSpan={5} align="center" sx={{ py: 4, borderBottom: 0 }}>No matching users found.</TableCell></TableRow>
                  ) : results.map((user) => (
                    <TableRow key={user.id} hover sx={{ '&:hover': { backgroundColor: TABLE_ROW_HOVER_BG } }}>
                      <TableCell sx={cellSx}>{user.emp_name || '—'}</TableCell>
                      <TableCell sx={cellSx}>{user.email_id}</TableCell>
                      <TableCell sx={cellSx}>{ROLE_LABELS[user.role] || user.role}</TableCell>
                      <TableCell sx={cellSx}>{user.company_identifier || '—'}</TableCell>
                      <TableCell sx={cellSx}>
                        <Button size="small" variant={selectedUser?.id === user.id ? 'contained' : 'outlined'} onClick={() => selectUser(user)} disabled={saving} sx={{ textTransform: 'none' }}>
                          {selectedUser?.id === user.id ? 'Selected' : 'Select'}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            {results.length === 25 && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2, py: 1 }}>Showing the first 25 matches. Refine the email search to narrow the results.</Typography>}
          </Paper>
        )}

        {selectedUser && (
          <Paper component="form" onSubmit={changeEmail} variant="outlined" sx={{ p: 2.5, borderRadius: 2, maxWidth: 760 }}>
            <Typography variant="h6" sx={{ mb: 0.5, fontWeight: 700 }}>Change selected user email</Typography>
            <Typography color="text.secondary" variant="body2" sx={{ mb: 2 }}>Selected: {selectedUser.emp_name || selectedUser.email_id} ({ROLE_LABELS[selectedUser.role] || selectedUser.role})</Typography>
            <Box sx={{ display: 'flex', gap: 1.25, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <TextField label="New email ID" type="email" size="small" value={newEmail} onChange={(event) => setNewEmail(event.target.value)} required disabled={saving} sx={{ width: { xs: '100%', sm: 420 } }} />
              <Button type="submit" variant="contained" color="secondary" disabled={saving || !newEmail.trim()} sx={{ minHeight: 40, textTransform: 'none', fontWeight: 700 }}>
                {saving ? 'Updating...' : 'Update email ID'}
              </Button>
            </Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
              The user will sign in with the new email and their existing password. They may need to sign in again.
            </Typography>
          </Paper>
        )}
      </Box>
    </ManagementPageHeader>
  )
}

export default UserEmailManagement
