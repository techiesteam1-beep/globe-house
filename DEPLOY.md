# Putting Globe House live (free, on PythonAnywhere)

GitHub stores the code. **PythonAnywhere** runs it 24/7 so everything works:
Ctrl+L login, codes, the dashboard, saving houses, accounts.

Your site address will be: **`https://YOURNAME.pythonanywhere.com`**
(`YOURNAME` = the username you choose in step 1 — e.g. `globehouse`).

---

## 1. Create a free account
1. Go to **https://www.pythonanywhere.com** → **Pricing & signup** → **Create a Beginner account**.
2. Pick a username (this becomes your web address), email and password. Confirm your email.

## 2. Copy the website onto PythonAnywhere
1. On the dashboard open **Consoles → Bash**.
2. Paste these lines (one by one) and press Enter after each:
   ```bash
   git clone https://github.com/techiesteam1-beep/globe-house.git
   cd globe-house
   cp .env.example .env
   ```

## 3. Your private settings
1. Open the **Files** tab → `globe-house` → click **`.env`**.
2. Set:
   - `ADMIN_EMAIL=` your admin email
   - `ADMIN_PHONE=` your phone with country code, e.g. `+250788123456`
   - `SMTP_USER=` the Gmail that sends the codes
   - `SMTP_PASS=` that Gmail's **App password** (Google Account → Security → App passwords)
   - `SMTP_FROM=Globe House <that gmail>`
   - Leave `TEST_MODE=false`
3. Click **Save**.

> Free PythonAnywhere accounts can send email **only through Gmail** — which is what this uses.
> Without the App password nobody can receive login codes, so set it before logging in.

## 4. Create the web app
1. Open the **Web** tab → **Add a new web app** → **Next**.
2. Choose **Manual configuration** (not Flask/Django) → pick the **newest Python 3** → **Next**.
3. On the Web tab, under *Code*, click the link next to **WSGI configuration file**.
4. Delete **everything** in that file and paste this (change `YOURNAME`):
   ```python
   import sys
   sys.path.insert(0, '/home/YOURNAME/globe-house')
   from wsgi import application
   ```
5. Click **Save**.
6. Back on the **Web** tab: turn **Force HTTPS** on.
7. Click the big green **Reload** button.

## 5. Done 🎉
Open `https://YOURNAME.pythonanywhere.com`, press **Ctrl+L**, enter your admin email,
type the code from your Gmail, and set your password.

---

## Later

**Updating the site after changes on GitHub** — Bash console:
```bash
cd globe-house && git pull
```
then **Web → Reload**.

**Keep it running** — free web apps pause after 1 month. Log in once a month and click
**"Run until 1 month from today"** on the Web tab (PythonAnywhere emails you a reminder a week before).
Paid plans stay up without this.

**Your own domain** (e.g. `globehouse.rw`) needs a paid PythonAnywhere plan.
