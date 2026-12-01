import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import { auth as jwtAuth } from 'express-oauth2-jwt-bearer'
import pkg from 'express-openid-connect'
const { auth: oidcAuth, requiresAuth } = pkg
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import cookieParser from 'cookie-parser'
import crypto from 'node:crypto'

dotenv.config()

const app = express()
const PORT = process.env.PORT || 3001
const API_BASE = process.env.API_BASE_URL || 'http://localhost:3001'

// Middleware
app.use(express.json())
app.use(
  helmet({
    contentSecurityPolicy: {
      // <- CSP
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        connectSrc: ["'self'", process.env.FRONTEND_URL], // explizit erlaubte fetch/XHR-Ziele
        frameAncestors: ["'none'"], // niemand darf iframen (strenger)
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
      },
    },
  })
)
app.use(
  cors({
    origin: process.env.FRONTEND_URL,
    credentials: true,
  })
)
app.use(cookieParser())

// Globales Rate Limit: 100 Requests pro 15 Minuten pro IP
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Zu viele Anfragen, bitte später erneut versuchen.' },
})

// Strenges Limit: 5 Requests pro Minute pro IP
const strictLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Zu viele Versuche. Bitte in einer Minute erneut versuchen.',
  },
})

app.use(globalLimiter)

const checkJwt = jwtAuth({
  audience: process.env.AUTH0_AUDIENCE,
  issuerBaseURL: `https://${process.env.AUTH0_DOMAIN}`,
})

const requirePermission = (permission) => (req, res, next) => {
  const permissions = req.auth?.payload?.permissions || []

  if (!permissions.includes(permission)) {
    console.log(`🚫 [AUTHZ] ${req.auth?.payload?.sub} fehlt: ${permission}`)
    return res.status(403).json({
      error: 'insufficient_permission',
      required: permission,
    })
  }
  next()
}

// Schema: erwartetes Eingabeformat (Allowlist)
const createItemSchema = z.object({
  name: z.string().min(1).max(100),
  quantity: z.number().int().positive().max(10000),
  category: z.enum(['food', 'medicine', 'other']),
})

// Validierungs-Middleware
function validate(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body)
    if (!result.success) {
      return res.status(400).json({
        error: 'Ungültige Eingabe',
        details: result.error.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        })),
      })
    }
    req.validatedBody = result.data
    next()
  }
}

// Bei POST/DELETE prüfen: Header muss zum Cookie passen
function checkCsrf(req, res, next) {
  if (
    req.cookies.csrfToken &&
    req.get('X-CSRF-Token') === req.cookies.csrfToken
  )
    return next()
  res.status(403).json({ error: 'CSRF token mismatch' })
}

app.use(
  oidcAuth({
    authRequired: false, // SPA darf auch ohne Login laden
    auth0Logout: true,
    secret: process.env.SESSION_SECRET, // Cookie-Verschlüsselung
    baseURL: process.env.BASE_URL,
    clientID: process.env.AUTH0_CLIENT_ID,
    clientSecret: process.env.AUTH0_CLIENT_SECRET, // ← confidential!
    issuerBaseURL: `https://${process.env.AUTH0_DOMAIN}`,
    authorizationParams: {
      response_type: 'code', // Authorization Code Flow
      audience: process.env.AUTH0_AUDIENCE, // damit ein Access Token für die API kommt
      scope: 'openid profile email offline_access read:messages',
    },
  })
)

app.get('/', (req, res) => {
  res.redirect(process.env.FRONTEND_URL || 'http://localhost:5173')
})

app.get('/api/user', checkJwt, (req, res) => {
  console.log('✅ [USER] Token validiert')
  console.log('   Subject (sub):', req.auth.payload.sub)

  res.json({
    message: 'Token ist gültig!',
    sub: req.auth.payload.sub,
    scope: req.auth.payload.scope,
  })
})

app.get('/auth/me', (req, res) => {
  if (req.oidc.isAuthenticated()) {
    res.json({ loggedIn: true, user: req.oidc.user })
  } else {
    res.status(401).json({ loggedIn: false })
  }
})

app.get('/api/health', (req, res) => {
  res.json({ status: 'Backend läuft auf Port ' + PORT })
})

app.get(
  '/api/messages',
  checkJwt,
  requirePermission('read:messages'),
  (req, res) => {
    console.log('✅ [MESSAGES] Zugriff erlaubt für', req.auth.payload.sub)
    res.json({
      messages: ['Nachricht 1', 'Nachricht 2'],
      permissions: req.auth.payload.permissions,
    })
  }
)

// 1. CSRF-Token ausgeben (nicht-httpOnly, damit JS es lesen kann)
app.get('/bff/csrf', requiresAuth(), (req, res) => {
  const token = crypto.randomBytes(32).toString('hex')
  res.cookie('csrfToken', token, { sameSite: 'lax', secure: false }) // secure:true in Prod
  res.json({ csrfToken: token })
})

// Smoke test
// In der Console testen mit:
// await fetch('http://localhost:3001/bff/test403', { credentials: 'include' })
//   .then(async r => ({ status: r.status, body: await r.json() }))
app.get(
  '/api/test403',
  checkJwt,
  requirePermission('does:not-exist'),
  (req, res) => res.json({ ok: true })
)

// GET: nur weiterreichen, kein Body, kein CSRF
app.get('/bff/*splat', requiresAuth(), async (req, res, next) => {
  try {
    let t = req.oidc.accessToken
    if (t.isExpired()) t = await req.oidc.accessToken.refresh()
    const apiPath = req.path.replace(/^\/bff/, '/api')
    const r = await fetch(`${API_BASE}${apiPath}`, {
      headers: { Authorization: `Bearer ${t.access_token}` },
    })
    res
      .status(r.status)
      .type('application/json')
      .send(await r.text())
  } catch (e) {
    next(e)
  }
})

// POST: + checkCsrf, + Methode, + Body, + Content-Type
app.post('/bff/*splat', requiresAuth(), checkCsrf, async (req, res, next) => {
  try {
    let t = req.oidc.accessToken
    if (t.isExpired()) t = await req.oidc.accessToken.refresh()
    const apiPath = req.path.replace(/^\/bff/, '/api')
    const r = await fetch(`${API_BASE}${apiPath}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${t.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(req.body),
    })
    res
      .status(r.status)
      .type('application/json')
      .send(await r.text())
  } catch (e) {
    next(e)
  }
})

// ============================================
// ROUTE: Admin (braucht admin:access)
// ============================================
app.get(
  '/api/admin',
  checkJwt,
  requirePermission('admin:access'),
  (req, res) => {
    console.log('✅ [ADMIN] Zugriff erlaubt für', req.auth.payload.sub)
    res.json({ message: 'Willkommen im Admin-Bereich' })
  }
)

app.get('/api/sensitive', strictLimiter, checkJwt, (req, res) => {
  res.json({ data: 'streng limitiert' })
})

app.post('/api/items', checkJwt, validate(createItemSchema), (req, res) => {
  const item = req.validatedBody
  console.log('✅ [ITEMS] validiert:', item)
  res.status(201).json({ created: item })
})

// 404 für unbekannte Routes
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' })
})

// Zentraler Error-Handler (4 Parameter!)
app.use((err, req, res, next) => {
  console.error('❌ [ERROR]', err.stack || err.message)

  const status = err.status || err.statusCode || 500
  const isDev = process.env.NODE_ENV !== 'production'

  res.status(status).json({
    error: err.message || 'Internal Server Error',
    ...(isDev && { stack: err.stack }),
  })
})

// Server starten
app.listen(PORT, () => {
  console.log(`Backend läuft auf http://localhost:${PORT}`)
  console.log(`Frontend erreichbar auf ${process.env.FRONTEND_URL}`)
})
