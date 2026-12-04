# Web Architecture

## Components

| Component | Responsibility |
| --- | --- |
| React + Vite (`frontend/`) | Browser SPA, routing, and role-specific UI. |
| Nginx (frontend container) | Serves the built SPA and proxies API traffic. |
| Express (`backend/`) | REST API under `/api`, authentication, authorization, business logic, and scheduled jobs. |
| PostgreSQL | Application records, including users, companies, RACMs, assignments, and audit logs. |
| AWS S3 / SMTP / AI service | Document storage, email delivery, and optional AI features. |

The browser talks to Express; only the backend accesses PostgreSQL and integrations.

## Browser request flow

1. Nginx serves the SPA. React Router renders the page and loads its route chunk when needed.
2. Frontend API calls use `apiUrl()` (`frontend/src/config/api.js`) and `fetch` with `credentials: 'include'`.
3. With `VITE_BACKEND_URL` empty (the Compose default), API paths are relative, e.g. `/api/auth/login`.
4. Nginx proxies `/api/*` to Express. Express verifies the HttpOnly `authToken` cookie, enforces role/company/unit access, and reads or writes data.
5. Login sets the cookie; subsequent API requests include it. The browser never connects to the database directly.

## Docker Compose and frontend-only ngrok

```text
Browser ──HTTPS──> ngrok ──HTTP──> host:80 ──> Nginx frontend
                                               ├── serves SPA files
                                               └── /api/* ──> backend:3000 ──> PostgreSQL / S3 / SMTP / AI
```

Compose exposes frontend port `80`; backend port `3000` is private to the Compose network. Nginx resolves the backend by its Compose service name, `backend`. Expose only the frontend with `ngrok http 80`: the browser sends both page and `/api` requests to the ngrok origin, then Nginx forwards API requests internally to Express. The backend needs no separate tunnel, and browser CORS does not apply to these same-origin requests.

This flow assumes Express runs as the Compose `backend` service. If Express runs directly on the host, Nginx must proxy to a host-reachable address. The Vite development server on port `5174` currently has no `/api` proxy; exposing that port alone will not forward API requests to the local backend.

## URL, CORS, and deployment settings

- `VITE_BACKEND_URL` is embedded at frontend build time. Leave it empty for Nginx same-origin proxying. A configured localhost URL is ignored when the app is opened from a non-localhost origin, so an ngrok visitor does not call their own localhost.
- Express allows localhost origins and origins listed (comma-separated) in backend `VITE_FRONTEND_URL`. CORS is needed for direct cross-origin API calls, not for the Nginx proxy. Same-origin proxying is preferred for cookie authentication.
- Backend `VITE_FRONTEND_URL` is also used in generated email links; set it to the public frontend origin when needed.
- Vite outputs static files to `frontend/dist`. Nginx serves the SPA fallback for client routes, disables caching for `index.html`, and caches hashed assets as immutable. Missing JS/CSS assets return 404, not HTML.
- Local Vite development needs either `VITE_BACKEND_URL` set to the backend origin or a `/api` proxy added to `vite.config.js`. Restart Vite or rebuild the image after changing `VITE_BACKEND_URL`.

## Backend and data flow

Express starts on `PORT`, checks PostgreSQL connectivity, runs bootstrap logic, and starts scheduled jobs. API handlers use PostgreSQL through Prisma and the shared `pg` pool; document uploads and downloads use S3. Email and AI integrations are called server-side.
