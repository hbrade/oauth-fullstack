# oauth-fullstack (BFF variant)

> **Branch `bff`.** This branch implements the **Backend-for-Frontend (BFF)** architecture: the OAuth client role lives on the server, tokens never reach the browser, and the SPA authenticates via an encrypted **httpOnly session cookie**. The public-client variant (tokens in the browser via PKCE) lives on branch `main`.

A full-stack reference implementation of **OAuth 2.0 Authorization Code Flow with PKCE** on a **confidential client**, with **refresh token rotation**, **role-based access control**, and a hardened Node.js API (security headers, strict CSP, CORS allowlisting, rate limiting, input validation, CSRF protection).

The project focuses on security mechanics rather than UI. A full [security audit](./SECURITY_AUDIT.md) with tested controls and documented findings is included.

---

## Why a BFF?

In a classic SPA, the browser holds the access and refresh tokens (e.g. in Local Storage), which makes them readable by JavaScript and therefore stealable via XSS. The BFF moves token **storage and handling** to the server:

- the **browser** only ever holds an encrypted, httpOnly session cookie — no tokens
- the **backend** performs the code exchange, stores the tokens in the session, attaches the Bearer to API calls, and refreshes server-side

This eliminates the XSS-token-theft vector. The trade-off is a new **CSRF** surface (cookies are sent automatically), mitigated with `SameSite` + a double-submit CSRF token.

---

## Features

### Authentication & Authorization
- **Authorization Code Flow with PKCE** (S256) on a **confidential client** (`client_secret` kept server-side)
- **Server-side session**: tokens live in the backend, the browser gets an encrypted **httpOnly** cookie
- **Refresh tokens** with **rotation** and **reuse detection**, refreshed server-side
- **Backend JWT validation** for the resource API: signature (RS256 via JWKS), issuer, audience, expiry
- **RBAC**: permissions embedded in the access token and enforced per endpoint
- Clear separation of **401 Unauthorized** (authentication) and **403 Forbidden** (authorization)

### Security Hardening
- **CSRF protection**: `SameSite=Lax` + double-submit token on state-changing routes
- **Security headers** via `helmet` (CSP, HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy); `X-Powered-By` removed
- **Content Security Policy**: `script-src 'self'` without `unsafe-inline`, `connect-src` allowlist, `frame-ancestors 'none'`
- **Clickjacking protection**: `frame-ancestors` / `X-Frame-Options` as real HTTP headers
- **Strict CORS**: fixed origin allowlist with credentials, no reflection, no `null`, no wildcard
- **Rate limiting**: global limit plus a stricter limit for sensitive endpoints (429 + `Retry-After`)
- **Input validation** with `zod` (allowlist schemas, fail-fast)
- **Central error handler**: generic errors in production, no stacktrace leakage

---

## Architecture

```
┌───────────────┐   httpOnly cookie   ┌───────────────┐   Bearer JWT   ┌───────────────┐
│  React SPA    │ ──────────────────► │  BFF (Express)│ ─────────────► │ Resource API  │
│  (Vite :5173) │ ◄────────────────── │  :3001        │ ◄───────────── │ (/api, :3001) │
│  no tokens    │                     │  session +    │                │ checkJwt +    │
│               │                     │  code exchange│                │ RBAC          │
└───────────────┘                     └──────┬────────┘                └───────────────┘
                                              │ Authorization Code + PKCE + client_secret
                                              ▼
                                       ┌───────────────┐
                                       │     Auth0     │
                                       └───────────────┘
```

The BFF and the resource API run in the same Express process here; conceptually they are two roles (OIDC **Relying Party** vs. **Resource Server**). In production the resource API would typically be reachable only internally.

### Sequence (BFF)

```mermaid
sequenceDiagram
    participant SPA
    participant BFF as BFF (Confidential Client)
    participant Auth0
    participant API as Resource API

    SPA->>BFF: /login
    BFF->>BFF: code_verifier + code_challenge (SHA256)
    BFF->>Auth0: /authorize + code_challenge (S256)
    Auth0-->>BFF: redirect /callback?code=...
    BFF->>Auth0: /oauth/token: code + code_verifier + client_secret
    Auth0-->>BFF: access_token + refresh_token + id_token
    Note over BFF: tokens in server session,<br/>cookie = encrypted session only
    BFF-->>SPA: Set-Cookie: appSession (HttpOnly, Secure, SameSite)

    SPA->>BFF: GET /bff/messages (cookie)
    BFF->>BFF: isExpired() ? refresh() : use
    BFF->>API: GET /api/messages + Bearer JWT
    API->>API: verify signature / iss / aud / exp, check permission
    API-->>BFF: 200
    BFF-->>SPA: 200
```

Full diagram (both variants) in [`docs/bff-sequenzdiagramme.md`](./docs/bff-sequenzdiagramme.md).

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React, Vite, React Router (no Auth0 SDK — auth state via `/auth/me`) |
| BFF / OIDC client | `express-openid-connect`, `cookie-parser` |
| Resource API | `express-oauth2-jwt-bearer`, `helmet`, `express-rate-limit`, `zod` |
| Identity Provider | Auth0 (Regular Web Application, confidential client) |
| Token format | JWT (RS256), JWKS-based key discovery |

---

## Security Concepts

| Threat | Mitigation |
|---|---|
| Token theft via XSS | Tokens kept **server-side**; browser holds only an httpOnly session cookie → JS can't reach tokens |
| CSRF (new surface from cookie auth) | `SameSite=Lax` + **double-submit CSRF token** on writes |
| Client-secret exposure | **Confidential client**: `client_secret` stays on the server, never in the browser |
| Session-cookie tampering | Cookie **encrypted** (`SESSION_SECRET`) + `HttpOnly` + `Secure` (prod) |
| Authorization code interception | PKCE (`code_challenge` / `code_verifier`, S256) |
| Stolen refresh token | Refresh token rotation with reuse detection (server-side) |
| Forged or tampered tokens | RS256 signature verification against Auth0 JWKS |
| Token issued for another service | `aud` claim validated against the API identifier |
| Expired tokens | `exp` / `nbf` validation |
| Privilege escalation | RBAC permissions in the JWT, checked per route |
| Open redirect / code leakage | Exact `redirect_uri` allowlist in the authorization server |
| Cross-origin data theft | Strict CORS (fixed origin + credentials, no reflection / `null` / wildcard) |
| XSS → data exfiltration | CSP (`script-src 'self'`, `connect-src` allowlist) |
| Clickjacking | `frame-ancestors 'none'` / `X-Frame-Options` (HTTP header) |
| Brute force / credential stuffing | Rate limiting (429 + `Retry-After`) |
| Injection (SQL / command / NoSQL) | Input validation (`zod`) + parameterised/typed usage |
| Information disclosure | Central error handler, no stacktrace in production |

### Authentication vs. Authorization

```
401 Unauthorized  → no / invalid session or token   (who are you?)
403 Forbidden     → authenticated, permission missing (what may you do?)
```

---

## API Endpoints

**BFF (browser-facing, session cookie):**

| Method | Endpoint     | Auth           | Purpose                              |
|--------|--------------|----------------|--------------------------------------|
| GET    | `/login`     | —              | start server-side login              |
| GET    | `/logout`    | —              | end session                          |
| GET    | `/auth/me`   | session cookie | current user (from id_token)         |
| GET    | `/bff/csrf`  | session cookie | issue CSRF token (double-submit)     |
| GET    | `/bff/*`     | session cookie | proxy → `/api/*` with Bearer         |
| POST   | `/bff/*`     | cookie + CSRF  | proxy → `/api/*` (writes)            |

**Resource API (Bearer JWT — internal proxy targets):**

| Method | Endpoint        | Auth                      | Purpose                |
|--------|-----------------|---------------------------|------------------------|
| GET    | `/api/health`   | — (rate-limited)          | service status         |
| GET    | `/api/messages` | JWT + `read:messages`     | sample data            |
| GET    | `/api/admin`    | JWT + `admin:access`      | admin-only data        |
| POST   | `/api/items`    | JWT + `zod` validation    | create item            |

---

## Project Structure

```
backend/
  server.js          # oidcAuth (BFF) + /bff proxy + CSRF + checkJwt resource routes + cookie-parser
  .env.example       # AUTH0_* , AUTH0_CLIENT_SECRET, SESSION_SECRET, BASE_URL, FRONTEND_URL
frontend/src/
  hook/useHook.js    # useAuth() → fetches /auth/me (auth state lives on the server)
  lib/auth.js        # login() / logout() → redirect to the BFF
  components/
    AuthButton.jsx   # uses useAuth()
    ProtectedRoute.jsx
  pages/
    Dashboard.jsx    # calls /bff/* with credentials:'include', no tokens
    Profile.jsx
  main.jsx           # no Auth0Provider
docs/
  bff-sequenzdiagramme.md
```

> The frontend `Callback` page from the public-client variant is **not used** here — the OAuth callback goes to the backend (`:3001/callback`), handled by `express-openid-connect`.

---

## Setup

### 1. Auth0 configuration

**Application** (type: **Regular Web Application** — confidential client)

| Setting | Value |
|---|---|
| Allowed Callback URLs | `http://localhost:3001/callback` |
| Allowed Logout URLs | `http://localhost:5173` |
| Grant Types | Authorization Code, Refresh Token |
| Refresh Token Rotation | enabled, overlap period `0` |

**API**

| Setting | Value |
|---|---|
| Identifier (audience) | e.g. `https://oauth-fullstack-api` |
| Signing Algorithm | RS256 |
| Allow Offline Access | enabled (required for `offline_access`) |
| Enable RBAC | enabled |
| Add Permissions in the Access Token | enabled |
| Permissions | `read:messages`, `admin:access` |
| **Application authorized for this API** | the Regular Web Application must be authorized (API → *Machine To Machine Applications* → toggle on) |

**Roles** (User Management → Roles)

| Role | Permissions |
|---|---|
| `user` | `read:messages` |
| `admin` | `admin:access` |

### 2. Environment variables

Generate the session secret (encrypts the cookie):

```bash
openssl rand -hex 32
```

Then create the env files. There are **two secrets** — don't confuse them: `AUTH0_CLIENT_SECRET` authenticates the client against Auth0; `SESSION_SECRET` encrypts the session cookie. Both live in `backend/.env` (git-ignored). Rotating `SESSION_SECRET` invalidates all active sessions.

`backend/.env`
```
AUTH0_DOMAIN=<tenant>.auth0.com
AUTH0_CLIENT_ID=<regular-web-app-id>
AUTH0_CLIENT_SECRET=<regular-web-app-secret>   # confidential client
AUTH0_AUDIENCE=https://oauth-fullstack-api
SESSION_SECRET=<32+ random bytes>              # encrypts the session cookie
BASE_URL=http://localhost:3001
FRONTEND_URL=http://localhost:5173
```

`frontend/.env.local`
```
VITE_BACKEND_URL=http://localhost:3001
# no VITE_AUTH0_* — the frontend never talks to Auth0 directly
```

### 3. Run

```bash
# backend
cd backend && npm install && npm start

# frontend (second terminal)
cd frontend && npm install && npm run dev
```

Open `http://localhost:5173`, click **Login** → you are redirected to the BFF (`:3001/login`) → Auth0 → back to the app.

---

## Verifying the Security Mechanisms

### No tokens in the browser
- DevTools → Application → Local Storage: **empty** (no `access_token` / `id_token`)
- Console: `document.cookie` shows no `appSession` (it is `HttpOnly`)
- DevTools → Application → Cookies → `localhost:3001`: `appSession` with **HttpOnly ✓** (Secure is set over HTTPS in production)

### Only the cookie is sent, never a token
DevTools → Network → a `/bff/*` request → Request Headers:
- `Cookie:` present with `appSession` ✓
- `Authorization: Bearer …` **absent** ✓
- The browser never calls `/api/*` directly — that happens server-to-server, invisible to the browser.

### RBAC (401 vs 403) through the BFF
```js
// in the browser console
await fetch('http://localhost:3001/bff/messages', { credentials: 'include' }).then(r => r.status) // 200
await fetch('http://localhost:3001/bff/test403',  { credentials: 'include' }).then(r => r.status) // 403
```
(`/api/test403` requires a permission nobody holds → the deny path.)

### CSRF (double-submit)
```js
// WITHOUT the token → 403
await fetch('http://localhost:3001/bff/items', {
  method: 'POST', credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'x', quantity: 1, category: 'food' }),
}).then(r => r.status)   // 403
```
With the token (fetched from `/bff/csrf` and sent as `X-CSRF-Token`) → **201**. The cookie is sent automatically either way; only the matching header — readable only by same-origin JS — makes the difference.

### Input validation (zod) still applies
A POST with an invalid body (`{ "name": "", "quantity": -5 }`, valid CSRF token) → **400** with field errors.

### Server-side refresh
Access-token refresh and rotation happen inside the BFF (`isExpired()` → `refresh()`), transparent to the browser — no token ever crosses to the client.

---

## Known Trade-offs

- **CSRF surface.** Cookie auth is sent automatically, so writes require a CSRF token. Mitigated with `SameSite=Lax` + double-submit token. In a cross-site deployment (SPA and BFF on different sites) the cookie needs `SameSite=None; Secure`, making the CSRF token essential.
- **Bearer tokens (BFF → API).** Between BFF and resource API a bearer JWT is still used. Sender-constrained tokens (DPoP, RFC 9449) would bind it to a key pair.
- **`style-src 'unsafe-inline'`.** Inline styles require this directive; CSS-injection risk is limited but not zero. A `nonce`/`hash` approach would remove it.
- **Permission changes are not instant.** Permissions are embedded in the JWT and only change when a new token is issued.

---

## Roadmap

- [ ] DPoP / sender-constrained tokens (RFC 9449)
- [ ] CSP `nonce`/`hash` instead of `style-src 'unsafe-inline'`
- [ ] Server-side session store (Redis) for multi-instance deployments
- [ ] Production deployment with real HTTPS (HSTS effective), `trust proxy`, `SameSite=None; Secure`

---

## References

- [RFC 6749 – OAuth 2.0](https://datatracker.ietf.org/doc/html/rfc6749)
- [RFC 7636 – PKCE](https://datatracker.ietf.org/doc/html/rfc7636)
- [RFC 6750 – Bearer Token Usage](https://datatracker.ietf.org/doc/html/rfc6750)
- [RFC 9449 – DPoP](https://datatracker.ietf.org/doc/html/rfc9449)
- [OAuth 2.0 for Browser-Based Apps (IETF draft)](https://datatracker.ietf.org/doc/draft-ietf-oauth-browser-based-apps/) — recommends the BFF pattern
- [Auth0 – Regular Web App / Authorization Code Flow](https://auth0.com/docs/get-started/authentication-and-authorization-flow/authorization-code-flow)
- [OWASP Top 10](https://owasp.org/Top10/)
- [PortSwigger Web Security Academy](https://portswigger.net/web-security)

---

## License

MIT
