export const ROLE_HOME_ROUTES = {
  user: '/user/home',
  company_co: '/company-co/home',
  company_admin: '/company_admin/home',
  approver: '/approver/home',
  siteadmin: '/siteadmin/dashboard',
  auditor: '/auditor/home',
}

// Only return to a protected workspace. Never decode a URLSearchParams value
// twice or accept absolute URLs, encoded path separators or traversal.
function workspacePath(target, role) {
  if (!target || /[\\\s]/.test(target)) return ''
  const path = target.split(/[?#]/, 1)[0]
  if (!/^\/[a-z_-]+(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(path)) return ''
  const homes = role ? [ROLE_HOME_ROUTES[role]] : Object.values(ROLE_HOME_ROUTES)
  return homes.some(home => home && path.startsWith(home.slice(0, home.lastIndexOf('/') + 1)))
    ? target
    : ''
}

export function returnTarget(location) {
  if (location.pathname === '/update-password') {
    return new URLSearchParams(location.search).get('redirect')
  }
  return location.pathname + location.search + location.hash
}

export function authPath(page, target, email) {
  const params = new URLSearchParams()
  if (email) params.set('email', email)
  if (workspacePath(target)) params.set('redirect', target)
  return params.size ? `${page}?${params}` : page
}

export function afterLogin(role, target, requiresPasswordUpdate = false) {
  if (!Object.hasOwn(ROLE_HOME_ROUTES, role)) return '/login'
  const destination = workspacePath(target, role)
  return requiresPasswordUpdate
    ? authPath('/update-password', destination)
    : destination || ROLE_HOME_ROUTES[role]
}
