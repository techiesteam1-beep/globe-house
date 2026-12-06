# Globe House

A real-estate website with a hidden staff dashboard. Needs only Python 3 (no installs).

## Start it

1. Copy `.env.example` to `.env` and put **your** email and phone in `ADMIN_EMAIL` / `ADMIN_PHONE`.
2. Run `python server.py`
3. Open http://localhost:8000

## Put it live

See **[DEPLOY.md](DEPLOY.md)** – free hosting on PythonAnywhere, step by step.

## Staff login

- There is no sign-in button. Press **Ctrl+L** anywhere on the website.
- Enter your email **or** phone number.
- First time: you go straight to **Create your password**. Only you know it.
- After that: email/phone → password → dashboard.
- An admin can **Reset password** for a staff member; they then create a new one with Ctrl+L.
- Optional: set `REQUIRE_OTP=true` in `.env` to also require a 6-digit code by email/SMS (needs email set up).

## Roles

| | Superadmin | Admin | Management |
|---|---|---|---|
| Add / edit / delete houses, photos, descriptions | ✅ | ✅ | ✅ |
| See and delete inquiries | ✅ | ✅ | ✅ |
| Create admin / management accounts, reset passwords, remove accounts | ✅ | ✅ | ❌ |
| Create superadmin accounts | ✅ | ❌ | ❌ |
| **Control** page: block staff logins and/or take the website offline (now, or from a date until a date) | ✅ | ❌ | ❌ |

- Superadmins are invisible to admins and are never blocked.
- The superadmin is created from `SUPERADMIN_EMAIL` in `.env` on start; set its password on first login.
- A **Log in** button is in the header, and **Ctrl+L** still works.

## Sending real codes

Fill in the SMTP (email) and Twilio (SMS) settings in `.env`. Until then, codes are printed in the server window so you can test.
Setting `TEST_MODE=true` in `.env` also shows the code on the login screen — only for testing, never on a live site.

## House units

When adding a house you can choose the currency (USD, EUR, RWF, KES, …), the rent period (per day / week / month / year) and the size unit (m², ft², acres, hectares).

## Not in this repository

`.env` (private settings), `data/` (accounts and inquiries) and `public/uploads/` are kept out of Git on purpose. A fresh copy creates sample houses and the first admin from `.env` on first start.

## Files

- `server.py` – backend (login, codes, houses, accounts)
- `public/` – website (`index.html`, `app.js`) and dashboard (`admin.html`, `admin.js`)
- `data/db.json` – saved houses, accounts and inquiries (created automatically)
- `public/uploads/` – uploaded photos
