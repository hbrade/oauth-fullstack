```mermaid
sequenceDiagram
    participant SPA
    participant BFF as Backend (BFF / Confidential Client)
    participant Auth0
    participant API as Resource API

    SPA->>BFF: /login
    BFF->>BFF: code_verifier + code_challenge (SHA256)
    BFF->>Auth0: /authorize + code_challenge (S256)
    Auth0-->>BFF: Redirect /callback?code=...
    BFF->>Auth0: /oauth/token: code + code_verifier + client_secret
    Auth0-->>BFF: access_token + refresh_token + id_token
    Note over BFF: Tokens in Server-Session,<br/>Cookie = nur Session-ID
    BFF-->>SPA: Set-Cookie: sid=... (HttpOnly, Secure, SameSite)

    SPA->>BFF: GET /api/... (Cookie)
    BFF->>BFF: store[sid] -> access_token
    BFF->>API: GET /... + Authorization: Bearer JWT
    API->>API: Signatur / iss / aud / exp prüfen
    API-->>BFF: 200
    BFF-->>SPA: 200

    Note over BFF,Auth0: Refresh (bei Token-Ablauf, serverseitig)
    BFF->>Auth0: /oauth/token: grant_type=refresh_token
    Auth0-->>BFF: neues access_token + neues refresh_token
```