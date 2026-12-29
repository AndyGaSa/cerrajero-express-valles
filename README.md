# García Llaves

Cerrajería de urgencias. Un pequeño equipo local, no una central. Tel 673 252 133.
Web estática es / ca / en con páginas para visitantes en fr, de, it, pt, nl, zh, ja y ko. Marca pública: García Llaves.

Canónico hoy: https://cerrajero-express-valles.vercel.app
Dominio a comprar, libre a 2026-10-08 en DonDominio: **garciallaves.es** (6,95 € + IVA). El `.com` solo si se quiere redirigir. Sin guion, sin ciudad, sin 24h.

Cuando el dominio esté en Vercel, sustituir la URL de vercel.app en canonical, hreflang, Open Graph, JSON-LD, robots.txt y sitemap.xml.

## Contenido

- Home: wordmark GARCÍA LLAVES, H1 «Cerrajero urgente en el Vallès y Badalona», precio antes de salir, llamar y WhatsApp.
- Servicios: apertura de puertas, cambio de bombín, apertura de coche, noche y festivo solo si contesta.
- Zonas: La Llagosta, Mollet, Santa Perpètua, Montcada, Ripollet, Badalona, Sant Adrià, Barcelona norte y zona baja.
- Sin dirección publicada. Sin reseñas. Sin promesa de 24 h ni de minutos cerrados.
- No usar Clau Nord ni Cerrajero Express Vallès.

## Desarrollo

Web estática sin dependencias ni build. Con Bun: `bun run lint` y `bun run check` (oxlint sobre `assets/main.js`, versión fijada vía `bunx`), `bun run fmt` / `bun run fmt:check` (oxfmt). Hay pruebas de integración para el nuevo sistema de solicitudes. El código actual no está formateado con oxfmt; `fmt:check` fallará hasta un formateo dedicado.


## García Llaves Ahora (dispatch MVP)

The online assistance flow runs as a separate Node 24 service in this repository. Existing static pages, canonical URLs, hreflang, redirects, telephone and WhatsApp links remain intact. The Spanish marketing pages add the online request button only when the health endpoint reports an available operator.

Routes: `/solicitar`, `/seguimiento#<private-token>`, `/panel`. 
Operations: availability, request, exclusive assignment, written price proposal, explicit customer acceptance, operator ETA, opt-in GPS, arrival, authorization check, completion and cancellation. The panel prioritizes requests by operating area and supports foreground browser notifications and optional Telegram notifications.

### Local tests

`npm run dispatch:test` runs the API integration tests without external services or dependencies.

### Homelab deployment

1. Copy `.env.dispatch.example` to `.env.dispatch` and restrict it to the host operator (`chmod 600 .env.dispatch`). Set the public site origin exactly (no trailing slash).
2. Generate distinct password hashes for the two operators. With Bash: `read -rsp 'Password: ' PW; printf '%s' "$PW" | node dispatch/hash-password.mjs; unset PW; printf '\\n'`. Store each output in the respective env value using single quotes to preserve literal dollar signs. Never commit passwords or send them in chat. Login usernames: `andy` and `barcelona`. Set the second operator's actual public display name.
3. Optionally add a Telegram bot token and comma-separated private chat IDs. The bot must have been started by each recipient. Notifications contain a reference and the panel URL, never customer data. Browser notifications require supported devices and an open panel.
4. Run `docker compose -f compose.dispatch.yml up -d --build`. The app binds to host loopback port 8086, with a persistent SQLite volume and no exposed database. Configure your existing reverse proxy/tunnel to a public HTTPS backend hostname, keeping direct access to the origin restricted. Configure encrypted, tested backups of the database using SQLite's online backup or a consistent stopped-container snapshot (including WAL if applicable).
5. If keeping the existing Vercel site, run `node dispatch/configure-vercel.mjs https://YOUR-BACKEND-HOST` with the actual origin, review the generated changes to `vercel.json` and deploy the rewrites. The public website origin, not the backend hostname, must be `PUBLIC_ORIGIN`. The app/API remain on the same origin from the browser's perspective. If serving the entire website from the homelab instead, the Node server allows public HTML pages and site assets only; preserve existing redirects at the proxy before migration.
6. Verify `/api/dispatch/health`, login with both accounts, turn availability on, create a test request, confirm the price, simulate GPS consent and complete it. Test on a real iPhone with HTTPS and confirm that cookies, forwarded origin, proxy rewrites and Telegram work before accepting clients. The existing call and WhatsApp actions remain available when dispatch is unavailable.
7. Complete the privacy notice with the actual controller identity and contact information, confirm operating areas/credentials and check applicable retention and billing arrangements before public activation. The dispatch system deletes closed operational requests after 30 days, stores only the most recent consented technician position during travel, rounds it to four decimals and expires it after 90 seconds. Private links contain a high-entropy token in the URL fragment; no analytics are loaded on these pages. Customer address is collected only after price acceptance.

### MVP boundaries

SQLite is intentional for the two-operator pilot: there is no separate database service or external dependency. Keep a single service replica on a persistent volume. The ETA is provided by the operator, not a routing engine. The client polls every five seconds when visible; this avoids persistent connections behind Vercel. Mobile browser GPS may pause when the screen is locked, app is backgrounded or network is lost; never promise uninterrupted tracking. The customer can opt into an OpenStreetMap iframe or keep map providers unloaded. The dispatch UI is Spanish initially; existing site languages remain unchanged. Payments, invoices, marketplace onboarding, background native GPS and automatic turn-by-turn routing are intentionally outside Phase 1. No automatic dispatch without operator and customer consent.

The application has no production credentials, public backend URL or real Telegram settings in Git. Do not enable the online flow before the end-to-end deployment smoke test passes.
