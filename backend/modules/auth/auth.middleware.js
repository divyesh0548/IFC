const jwt = require('jsonwebtoken');
const { decryptToken } = require('../../utils/auth_utility');
const { pool, queryWithRetry, isPgConnectionError } = require('../../utils/db');
const { clearAuthCookies } = require('./auth.cookies');
function clearCookiesAndRespondAuthError(res, statusCode, message) {
  clearAuthCookies(res);
  return res.status(statusCode).json({
    success: false,
    message,
  });
}

function readSessionClaims(req) {
  const token = req.cookies.authToken || req.cookies.userAuthToken || req.cookies.approverAuthToken
    || req.cookies.auditorAuthToken || req.cookies.siteadminAuthToken;
  if (!token) return null;
  try {
    const claims = jwt.verify(decryptToken(token), process.env.JWT_SECRET);
    if (!Number.isInteger(claims.id) || typeof claims.auth_version !== 'string'
      || !/^[1-9][0-9]{0,18}$/.test(claims.auth_version)) return null;
    return claims;
  } catch {
    return null;
  }
}

async function ensurePrivilegedUserHasAssignment(user) {
  const normalizedRole = String(user?.role || '').trim().toLowerCase();
  const companyIdentifier = user?.company_identifier || null;
  const emailId = String(user?.email_id || '').trim().toLowerCase();

  if (!companyIdentifier || !emailId || normalizedRole !== 'company_co') {
    return true;
  }

  const assignmentQuery = `
    SELECT 1 FROM coordinator_unit_assignments
    WHERE company_identifier = $1 AND LOWER(TRIM(coordinator_email_id)) = $2
    LIMIT 1
  `;
  const result = await pool.query(assignmentQuery, [companyIdentifier, emailId]);

  return result.rows.length > 0;
}

function requireSession(role, checkAssignment = false) {
  return async function authenticate(req, res, next) {
    const claims = readSessionClaims(req);
    if (!claims) return clearCookiesAndRespondAuthError(res, 401, 'Please sign in again');
    try {
      const { rows } = await queryWithRetry(
        `SELECT id, email_id, role, company_identifier, emp_name, temp_login
         FROM ifc_users WHERE id = $1 AND email_id = $2 AND auth_version = $3::bigint`,
        [claims.id, claims.email_id, claims.auth_version]
      );
      const user = rows[0];
      if (!user) return clearCookiesAndRespondAuthError(res, 401, 'This session has ended. Please sign in again.');
      if (role && user.role !== role) return res.status(403).json({ success: false, message: 'Access denied' });
      if (checkAssignment && !(await ensurePrivilegedUserHasAssignment(user))) {
        return res.status(403).json({ success: false, message: 'Your account is not yet assigned' });
      }
      req.user = user;
      req.authVersion = claims.auth_version;
      if (role === 'approver') req.approver = { id: user.id, email_id: user.email_id };
    } catch (error) {
      console.error('Authentication lookup failed:', error.message);
      return res.status(isPgConnectionError(error) ? 503 : 500).json({
        success: false, message: 'Authentication service unavailable',
      });
    }
    return next();
  };
}

module.exports = {
  clearCookiesAndRespondAuthError,
  readSessionClaims,
  verifySession: requireSession(),
  verifyCompanyAdmin: requireSession('company_admin'),
  verifyCompanyCoordinator: requireSession('company_co', true),
  verifyApproverAuth: requireSession('approver'),
  verifyUserAuth: requireSession('user'),
  verifySiteadminAuth: requireSession('siteadmin'),
  verifyAuditorAuth: requireSession('auditor'),
  verifyAuthenticatedUser: requireSession(null, true),
};
