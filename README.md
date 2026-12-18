# Shanti Sagar Hotel – Food Ordering Website
Node.js 22.5+ app, **no npm packages needed**. Data is stored in SQLite (`data/shop.db`); uploaded photos in `data/uploads`.

## Run locally
```
ADMIN_PASSWORD='your-long-password' npm start
```
Customer site: http://localhost:3000 · Owner dashboard: http://localhost:3000/admin (user `owner`, or set `ADMIN_USER`).

## First-time setup (owner)
1. Log in at `/admin` → **Hotel Info**: add phone, WhatsApp, address, hours and Google Maps embed link.
2. **Food Items**: the 24 starter dishes have **price ₹0 and no photo** – they cannot be ordered until you enter real prices. Upload a photo (or paste an https image link) for each.
3. Edit, hide ("Available" box), add or delete items; **Categories** tab manages categories; **Orders** tab updates status.

## Deploy (free options)
Needs a host that runs Node and keeps a **persistent disk** (the `data/` folder), e.g. Render (free web service + disk may need paid tier), Railway, Fly.io, or any VPS. Set environment variables `ADMIN_PASSWORD`, `SESSION_SECRET`, optional `DATA_DIR` (path on persistent disk), `NODE_ENV=production`. Start command: `npm start`. HTTPS is provided by the host and is required for PWA install. Without persistent disk, orders are lost on restart.

## Google Sheets (optional)
1. New Google Sheet → Extensions → Apps Script. Paste:
```js
function doPost(e){const o=JSON.parse(e.postData.contents);
 SpreadsheetApp.getActiveSheet().appendRow([o.created,o.id,o.name,o.phone,o.address,o.notes,o.items,o.total,o.payment,o.status]);
 return ContentService.createTextOutput('ok')}
```
2. Deploy → New deployment → Web app → Execute as *Me*, access *Anyone* → copy URL.
3. Set env var `GOOGLE_SHEET_WEBHOOK` to that URL and restart. Orders are always saved in the database first; a Sheets failure is only logged.

## Security notes
Owner login uses env-var credentials, rate-limited, HttpOnly SameSite cookie; all `/api/admin/*` routes need it. Prices are always re-read from the database at checkout. Online payment is **not** implemented (no gateway configured) – only Cash on Delivery is offered.
