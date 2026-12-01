# Security Audit — oauth-fullstack (BFF-Variante)

**Datum:** 2026-12-01
**Branch:** `bff`
**Scope:** React SPA (:5173) · BFF + Resource API (Node.js/Express, :3001) · Auth0 (Authorization Server)
**Methodik:** Manuelle Tests, `curl`, Browser DevTools, Burp (passiv)
**Prüfer:** Selbst-Audit

> Dieses Audit bezieht sich auf die **BFF-Variante** (Branch `bff`). Die Public-Client-Variante (Tokens im Browser via PKCE) liegt auf `main` und hat ein eigenes Risikoprofil (siehe dort Finding „Tokens im LocalStorage").

---

## Zusammenfassung

Die Anwendung implementiert OAuth 2.0 Authorization Code Flow mit PKCE auf einem
**confidential Client (BFF)**: Die Tokens liegen serverseitig in der Session, der
Browser hält nur ein **verschlüsseltes httpOnly-Cookie**. Damit ist der
XSS-Token-Diebstahl strukturell ausgeschlossen. Als Kehrseite entsteht eine
CSRF-Angriffsfläche (automatisch mitgesendetes Cookie), die über `SameSite=Lax`
und einen **double-submit CSRF-Token** auf schreibenden Routen abgewehrt wird.

Die Resource-API ist zusätzlich durch Rate Limiting (global + strikt),
Eingabevalidierung (`zod`), `helmet`-Security-Header und eine explizite
Content-Security-Policy gehärtet; Fehlerantworten geben in Produktion keine
Stacktraces mehr preis (zentraler Error-Handler + `NODE_ENV=production`). Alle
geprüften Angriffsklassen (CORS-Missbrauch, Clickjacking, Token-Fälschung,
Privilege Escalation, Brute Force, Injection, CSRF) werden korrekt abgewehrt. Es
verbleibt **kein offenes Finding**.

---

## Geprüfte Kontrollen & Ergebnisse

### Authentifizierung / OAuth

| Kontrolle | Test | Ergebnis |
|---|---|---|
| PKCE (S256) | `/authorize`-Request: `code_challenge` + `code_challenge_method=S256` | bestanden |
| Confidential Client | Code-Tausch serverseitig mit `client_secret`; Secret nie im Browser | bestanden |
| Refresh Token Rotation | Reuse eines verbrauchten Refresh Tokens | `invalid_grant`, Token-Familie widerrufen |
| JWT-Signaturprüfung | gültiger Token → 200; 1 Zeichen geändert → 401; ohne Token → 401 | bestanden |

### Session & BFF

| Kontrolle | Test | Ergebnis |
|---|---|---|
| Keine Tokens im Browser | LocalStorage leer; kein `access_token`/`id_token` per JS | bestanden |
| httpOnly-Cookie | `appSession` nicht in `document.cookie` sichtbar | bestanden |
| Cookie-Verschlüsselung | Cookie-Inhalt ohne `SESSION_SECRET` nicht lesbar | bestanden |
| Kein Bearer im Browser-Traffic | Network-Tab: `/bff/*` sendet nur `Cookie:`, kein `Authorization: Bearer` | bestanden |

### CSRF (BFF)

| Kontrolle | Test | Ergebnis |
|---|---|---|
| SameSite | Session-Cookie `SameSite=Lax` | cross-site Subrequests ohne Cookie |
| Double-submit Token | `POST /bff/items` **ohne** `X-CSRF-Token` | **403** |
| Double-submit Token | `POST /bff/items` **mit** gültigem Token | **201** |

### Autorisierung (RBAC)

| Kontrolle | Test | Ergebnis |
|---|---|---|
| Permission vorhanden | `/bff/messages` (Token mit `read:messages`) | 200 |
| Permission fehlt | `/bff/test403` (Permission `does:not-exist`, nie vergeben) | 403 |
| 401 vs 403 getrennt | keine Session → 401 (requiresAuth); Token ohne Recht → 403 (requirePermission) | korrekt getrennt |

### CORS

| Kontrolle | Test | Ergebnis |
|---|---|---|
| Keine Origin-Reflection | `curl -H "Origin: https://evil.com" /api/health` | `Access-Control-Allow-Origin: http://localhost:5173` (nicht gespiegelt) |
| Feste Allowlist + Credentials | `cors({ origin: FRONTEND_URL, credentials: true })` | kein `*`, kein `null`, keine Wildcard |

### Security Header (Backend :3001)

| Header | Wert | Status |
|---|---|---|
| Content-Security-Policy | `default-src 'self'; … frame-ancestors 'none'; script-src 'self'; connect-src 'self' <FRONTEND_URL>` | gesetzt |
| Strict-Transport-Security | `max-age=31536000; includeSubDomains` | gesetzt |
| X-Content-Type-Options | `nosniff` | gesetzt |
| X-Frame-Options | `SAMEORIGIN` | gesetzt |
| Referrer-Policy | `no-referrer` | gesetzt |
| X-Powered-By | — | entfernt |

### Clickjacking

| Kontrolle | Test | Ergebnis |
|---|---|---|
| Einbettung verhindert | lokale `iframe`-Testseite gegen `http://localhost:5173` | iframe bleibt leer |
| Header statt Meta-Tag | `frame-ancestors` als echter HTTP-Header | bestanden |

### XSS / CSP

| Kontrolle | Test | Ergebnis |
|---|---|---|
| Keine Inline-Scripts | `script-src 'self'` ohne `'unsafe-inline'` | bestanden |
| Exfiltration blockiert | `fetch('https://example.com/…')` aus der Console | durch `connect-src` blockiert |
| Token-Diebstahl via XSS | Tokens serverseitig, nicht per JS erreichbar | strukturell ausgeschlossen (BFF) |

### Rate Limiting

| Kontrolle | Test | Ergebnis |
|---|---|---|
| Globales Limit | Schleife >100 Requests gegen `/api/health` | `429` + `Retry-After` nach Schwelle |
| Striktes Limit | wiederholte Requests gegen strikt limitierten Endpoint | früherer `429` |
| Proxy-Spoofing bedacht | `trust proxy` nur für bekannte Hops | kein Zählen nach gefälschtem `X-Forwarded-For` |

### Eingabevalidierung (Injection)

| Kontrolle | Test | Ergebnis |
|---|---|---|
| Schema-Validierung | `POST /api/items` mit gültigem Body | `201`, typgeprüft (`zod`) |
| Fail-fast bei Malformed | leerer `name`, negative `quantity`, unbekannte `category` | `400` mit Feld-Fehlern |
| Kein Daten-als-Code | Eingaben nur typgeprüft weiterverwendet | bestanden |

---

## Findings

| # | Schwere | Finding | Status |
|---|---|---|---|
| 1 | Low | **Stacktrace in Fehlerantwort** (Information Disclosure) | **behoben** — zentraler Error-Handler + `NODE_ENV=production` |
| 2 | Low | **`style-src 'unsafe-inline'`** — Inline-Styles erfordern die Direktive; begrenztes CSS-Injection-Risiko | akzeptierter Trade-off |

> Das in der `main`-Variante zentrale Finding „Tokens im LocalStorage" entfällt in der BFF-Variante **by design**: Tokens liegen serverseitig, der Browser hält nur ein httpOnly-Cookie.

### Finding 1 — Behebung (umgesetzt)

```javascript
app.use((err, req, res, next) => {
  console.error(err)                      // intern loggen
  res.status(err.status || 500).json({    // generische Antwort nach außen
    error: 'Internal Server Error',
  })
})
```

Zusätzlich ist `NODE_ENV=production` gesetzt. Verifiziert: ein provozierter Fehler
liefert `{"error":"Internal Server Error"}` ohne Pfade oder `node_modules`-Struktur.

---

## Erledigt (Architektur- und Härtungs-Historie)

- **BFF-Umbau** — Tokens aus dem Browser in die serverseitige Session verlagert; httpOnly-Cookie statt LocalStorage. XSS-Token-Diebstahl eliminiert.
- **CSRF-Schutz** — `SameSite=Lax` + double-submit Token (für die neue Cookie-Angriffsfläche).
- **Finding „Stacktrace" behoben** — zentraler Error-Handler + `NODE_ENV=production`.
- **Rate Limiting** — global + strikt (`429` + `Retry-After`).
- **Eingabevalidierung** — `zod`-Schemas (Injection-Schutz, Fail-fast).

## Offene Punkte / Roadmap

- **DPoP / sender-constrained Tokens** (RFC 9449) — bindet das Bearer-Token (BFF → API) an ein Schlüsselpaar.
- **CSP härten** — `nonce`/`hash` statt `'unsafe-inline'` bei Styles.
- **Produktions-TLS** — echtes HTTPS, HSTS wirksam; `trust proxy`, `SameSite=None; Secure` bei Cross-Site-Deployment, gemeinsamer Session-/Rate-Limit-Store (Redis).

---

## Methodik-Notizen

| Werkzeug | Verwendung |
|---|---|
| Browser DevTools | Application (Cookies/LocalStorage), Network (nur Cookie, kein Bearer), Console (CSP, CSRF-Tests) |
| `curl -I` | Header-Inspektion, CORS-Origin-Test |
| `curl -i` + manipulierter Token | JWT-Signatur- und RBAC-Prüfung (Resource-API direkt) |
| Lokale iframe-Testseite | Clickjacking-Einbettungstest |
| Burp (passiv) | Traffic-Aufzeichnung, Header-Review |

### Reproduktion der Kerntests

```bash
# Header & CORS (Resource-API)
curl -I http://localhost:3001/api/health
curl -I -H "Origin: https://evil.com" http://localhost:3001/api/health

# JWT-Signaturprüfung (Resource-API direkt, mit Bearer)
curl -i http://localhost:3001/api/messages -H "Authorization: Bearer <GÜLTIG>"      # 200
curl -i http://localhost:3001/api/messages -H "Authorization: Bearer <MANIPULIERT>" # 401
curl -i http://localhost:3001/api/messages                                          # 401

# Rate Limiting
for i in $(seq 1 110); do
  curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3001/api/health
done | sort | uniq -c                                                               # 200 … dann 429
```

```js
// BFF-Kette (Browser-Console, per Cookie)
await fetch('http://localhost:3001/bff/messages', { credentials: 'include' }).then(r => r.status) // 200
await fetch('http://localhost:3001/bff/test403',  { credentials: 'include' }).then(r => r.status) // 403

// CSRF: POST ohne Token
await fetch('http://localhost:3001/bff/items', {
  method: 'POST', credentials: 'include',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'x', quantity: 1, category: 'food' }),
}).then(r => r.status)                                                               // 403
```

---

## Fazit

Die BFF-Variante verlagert die Token-Haltung vom Browser auf den Server: Tokens
liegen in einer verschlüsselten, httpOnly-Session, der XSS-Token-Diebstahl ist
damit strukturell ausgeschlossen. Die dadurch entstehende CSRF-Fläche ist mit
`SameSite` + double-submit Token abgedeckt. Alle Kern-Sicherheitskontrollen (PKCE,
confidential Client, Refresh Rotation, JWT-Validierung, RBAC, CORS-Allowlist,
Security Header, Clickjacking-Schutz, Rate Limiting, Eingabevalidierung) sind
implementiert und durch Tests belegt. Es verbleibt kein offenes Finding.