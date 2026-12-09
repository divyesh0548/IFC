## Scope

This is a source review of authentication, API routing, RACM access, document handling, and configuration. I did not probe the running site or run an automated dependency scan. The unauthenticated test route in finding 7 has been removed.

## High-priority findings

2. **High — Authenticated document download accepts an arbitrary S3 key.** `GET /api/control-forms/download-document` requires authentication, but accepts a caller-supplied `path` and downloads it with the backend’s S3 credentials without checking which RACM or company owns the file.  
   Evidence: [control_form/index.js](/C:/Divyesh/IFC/IFC_Prisma/backend/routes/control_form/index.js:18), [control_form.js](/C:/Divyesh/IFC/IFC_Prisma/backend/controllers/control_form/control_form.js:1801)

   **Remediation:** Accept a RACM/document ID, authorize access to that RACM, then resolve its S3 key from the database. Never accept an arbitrary S3 key from the client.

## Additional findings

4. **Medium — Excel exports contain seven-day S3 download links.** These are bearer links: anyone who obtains one can download that document until it expires, without signing into the site.  
   Evidence: [racm_export.js](/C:/Divyesh/IFC/IFC_Prisma/backend/utils/racm_export.js:160)

   **Remediation:** Use a much shorter expiry or put an authenticated download endpoint in the export. Treat already-exported workbooks as sensitive.

5. **Medium — Login and password-reset abuse controls are missing.** I found no rate limiting on login or forgot-password routes. Forgot-password changes the stored password before confirming email delivery, and its temporary password generator uses `Math.random`. Password change checks required fields and that the new password differs, but I found no minimum-strength rule.  
   Evidence: [auth.js](/C:/Divyesh/IFC/IFC_Prisma/backend/routes/auth.js:648), [auth_utility.js](/C:/Divyesh/IFC/IFC_Prisma/backend/utils/auth_utility.js:58), [auth.js](/C:/Divyesh/IFC/IFC_Prisma/backend/routes/auth.js:711)

   **Remediation:** Add rate limits and progressive delays; use a cryptographically secure, one-time, expiring reset token; avoid changing the password until the reset is completed; use a CSPRNG for temporary credentials; enforce a password policy. Remove the plaintext-password compatibility path after confirming all stored passwords are hashed.

6. **Medium, configuration-dependent — CORS trusted every localhost port (fixed).** The localhost and `127.0.0.1` origin exceptions have been removed. Requests with an `Origin` header are now allowed only when the exact normalized origin is listed in backend `FRONTEND_URL`. Keep that list limited to trusted frontend origins; when the frontend proxies `/api` on the same origin, browser CORS is not needed.

7. **Low — Unauthenticated test route (fixed).** The `/api/control-forms/test-route` endpoint and its controller were removed. It returned only a status message and timestamp, but was unnecessary public attack surface.

The public welcome-video endpoint appears intentional and returns the shared introductory video, not RACM documents. **The most urgent fixes are the RACM authorization gaps, arbitrary S3 download, and request-body logging.**
