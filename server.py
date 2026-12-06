"""
Globe House - real estate website + staff dashboard.
Pure Python standard library (no pip installs needed).

Run:   python server.py
Open:  http://localhost:8000
Staff login: press Ctrl+L on the website.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import smtplib
import ssl
import threading
import time
import urllib.parse
import urllib.request
import uuid
from email.message import EmailMessage
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")
DATA_DIR = os.path.join(ROOT, "data")
UPLOADS = os.path.join(PUBLIC, "uploads")
DB_FILE = os.path.join(DATA_DIR, "db.json")


# ---------------------------------------------------------------- config
def load_env():
    path = os.path.join(ROOT, ".env")
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env()
PORT = int(os.environ.get("PORT", "8000"))
SITE_NAME = "Globe House"
OTP_TTL = 10 * 60
SESSION_TTL = 12 * 60 * 60
MAX_OTP_ATTEMPTS = 5
TEST_MODE = os.environ.get("TEST_MODE", "").lower() in ("1", "true", "yes")
# REQUIRE_OTP=true turns the email/SMS codes back on (needs SMTP/Twilio set up).
REQUIRE_OTP = os.environ.get("REQUIRE_OTP", "").lower() in ("1", "true", "yes")

# ---------------------------------------------------------------- storage
lock = threading.RLock()


def now():
    return int(time.time())


def load_db():
    if not os.path.exists(DB_FILE):
        return {"users": [], "houses": [], "inquiries": [], "settings": {}}
    with open(DB_FILE, encoding="utf-8") as f:
        db = json.load(f)
    db.setdefault("inquiries", [])
    db.setdefault("settings", {})
    return db


def save_db(db):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = DB_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(db, f, indent=2)
    os.replace(tmp, DB_FILE)


DB = None
CHALLENGES = {}   # challenge_id -> {...}
SETUP_TOKENS = {}  # token -> {user_id, expires}
SESSIONS = {}     # token -> {user_id, expires}
RATE = {}         # key -> [timestamps]


# ---------------------------------------------------------------- helpers
def hash_password(pw):
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1)
    return base64.b64encode(salt).decode() + "$" + base64.b64encode(h).decode()


def check_password(pw, stored):
    try:
        s, h = stored.split("$")
        calc = hashlib.scrypt(pw.encode(), salt=base64.b64decode(s), n=2**14, r=8, p=1)
        return hmac.compare_digest(calc, base64.b64decode(h))
    except Exception:
        return False


def hash_code(code):
    return hashlib.sha256(code.encode()).hexdigest()


def norm_email(e):
    return (e or "").strip().lower()


def norm_phone(p):
    p = (p or "").strip()
    plus = p.startswith("+")
    digits = re.sub(r"\D", "", p)
    return ("+" if plus else "") + digits


def valid_email(e):
    return bool(re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", e))


def valid_phone(p):
    return bool(re.fullmatch(r"\+?\d{7,15}", p))


def mask_email(e):
    name, _, dom = e.partition("@")
    return (name[:2] + "***@" + dom) if dom else e


def mask_phone(p):
    return p[:3] + "****" + p[-3:] if len(p) > 6 else p


def find_user(identifier):
    ident = identifier.strip()
    if "@" in ident:
        e = norm_email(ident)
        return next((u for u in DB["users"] if u["email"] == e), None)
    p = norm_phone(ident)
    return next((u for u in DB["users"] if u["phone"] == p), None)


BLOCK_KEYS = ("loginBlock", "siteBlock")


def block_info(key):
    """A block is active when switched on and now is inside its optional start/end window."""
    b = DB.get("settings", {}).get(key) or {}
    t = now()
    on = bool(b.get("enabled"))
    start, end = b.get("start"), b.get("end")
    active = on and (not start or t >= start) and (not end or t < end)
    return {"enabled": on, "start": start, "end": end, "message": b.get("message", ""), "active": active}


def blocked_for(u, key):
    return block_info(key)["active"] and not (u and u["role"] == "superadmin")


def public_user(u):
    return {k: u[k] for k in ("id", "email", "phone", "role", "createdAt", "createdBy")} | {
        "passwordSet": bool(u.get("passwordHash"))
    }


def rate_limited(key, limit, window):
    t = now()
    hits = [x for x in RATE.get(key, []) if t - x < window]
    if len(hits) >= limit:
        RATE[key] = hits
        return True
    hits.append(t)
    RATE[key] = hits
    return False


# ---------------------------------------------------------------- delivery
def send_email(to, subject, body):
    host = os.environ.get("SMTP_HOST")
    if not host or not os.environ.get("SMTP_PASS"):
        print(f"\n[EMAIL not configured] To: {to}\nSubject: {subject}\n{body}\n", flush=True)
        return False
    msg = EmailMessage()
    msg["From"] = os.environ.get("SMTP_FROM") or os.environ.get("SMTP_USER")
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    port = int(os.environ.get("SMTP_PORT", "587"))
    user, pw = os.environ.get("SMTP_USER"), os.environ.get("SMTP_PASS")
    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, context=ssl.create_default_context(), timeout=20) as s:
                if user:
                    s.login(user, pw)
                s.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=20) as s:
                s.starttls(context=ssl.create_default_context())
                if user:
                    s.login(user, pw)
                s.send_message(msg)
        return True
    except Exception as ex:
        print(f"[EMAIL ERROR] {ex}", flush=True)
        return False


def send_sms(to, body):
    sid, token, frm = (os.environ.get(k) for k in ("TWILIO_SID", "TWILIO_TOKEN", "TWILIO_FROM"))
    if not (sid and token and frm):
        print(f"\n[SMS not configured] To: {to}\n{body}\n", flush=True)
        return False
    data = urllib.parse.urlencode({"To": to, "From": frm, "Body": body}).encode()
    req = urllib.request.Request(
        f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json", data=data, method="POST")
    req.add_header("Authorization", "Basic " + base64.b64encode(f"{sid}:{token}".encode()).decode())
    try:
        urllib.request.urlopen(req, timeout=20).read()
        return True
    except Exception as ex:
        print(f"[SMS ERROR] {ex}", flush=True)
        return False


# Hosts like PythonAnywhere don't allow background threads, so there we send right away.
USE_THREADS = True


def background(fn, *args):
    if USE_THREADS:
        threading.Thread(target=fn, args=args, daemon=True).start()
    else:
        fn(*args)


def issue_otp(user):
    code = f"{secrets.randbelow(1_000_000):06d}"
    cid = secrets.token_urlsafe(24)
    CHALLENGES[cid] = {"user_id": user["id"], "code": hash_code(code),
                       "expires": now() + OTP_TTL, "attempts": 0}
    text = f"Your {SITE_NAME} verification code is {code}. It expires in 10 minutes. Never share this code."
    background(send_email, user["email"], f"{SITE_NAME} code: {code}", text)
    background(send_sms, user["phone"], text)
    sent = {"email": mask_email(user["email"]), "phone": mask_phone(user["phone"])}
    if TEST_MODE:
        sent["testCode"] = code  # shown on screen - turn TEST_MODE off before going live!
    return cid, sent


def create_session(user):
    tok = secrets.token_urlsafe(32)
    SESSIONS[tok] = {"user_id": user["id"], "expires": now() + SESSION_TTL}
    return tok


# ---------------------------------------------------------------- seed
SEED_HOUSES = [
    ("Cliffside Glass Villa", "sale", 4250000, "Rua das Flores 18", "Lisbon", "Portugal", 5, 4, 420, "Villa",
     "Floor-to-ceiling glass frames sweeping Atlantic views from every room. A cantilevered infinity pool, "
     "a chef's kitchen in honed limestone, and a private wine cellar carved into the rock.",
     ["https://images.unsplash.com/photo-1613490493576-7fde63acd811?w=1600&q=80",
      "https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?w=1600&q=80"], True),
    ("Harbour Light Penthouse", "sale", 3100000, "88 Waterfront Drive", "Cape Town", "South Africa", 3, 3, 260, "Penthouse",
     "Top-floor living with a wraparound terrace overlooking the harbour and Table Mountain. "
     "Private lift, smart-home controls and two secure parking bays.",
     ["https://images.unsplash.com/photo-1600585154340-be6161a56a0c?w=1600&q=80",
      "https://images.unsplash.com/photo-1600566753190-17f0baa2a6c3?w=1600&q=80"], True),
    ("Cedar Ridge Family Home", "sale", 1650000, "412 Cedar Ridge Rd", "Vancouver", "Canada", 4, 3, 310, "House",
     "Warm cedar interiors, a double-height living room and a landscaped garden backing onto forest trails. "
     "Walking distance to top-rated schools.",
     ["https://images.unsplash.com/photo-1568605114967-8130f3a36994?w=1600&q=80",
      "https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?w=1600&q=80"], False),
    ("Marina View Apartment", "rent", 6500, "Tower 3, Marina Walk", "Dubai", "UAE", 2, 2, 140, "Apartment",
     "Fully furnished two-bedroom with marina views, resident gym, pool and 24/7 concierge. Available now.",
     ["https://images.unsplash.com/photo-1512917774080-9991f1c4c750?w=1600&q=80",
      "https://images.unsplash.com/photo-1600121848594-d8644e57abab?w=1600&q=80"], True),
    ("Bondi Beach Cottage", "rent", 4800, "7 Ocean Lane", "Sydney", "Australia", 3, 2, 165, "House",
     "A bright coastal cottage two minutes from the sand. Timber floors, a sunny courtyard and outdoor shower.",
     ["https://images.unsplash.com/photo-1570129477492-45c003edd2be?w=1600&q=80"], False),
    ("Karen Garden Estate", "sale", 890000, "21 Karen Road", "Nairobi", "Kenya", 5, 5, 540, "Villa",
     "Set on a mature acre of gardens with a heated pool, staff quarters and a separate guest cottage.",
     ["https://images.unsplash.com/photo-1580587771525-78b9dba3b914?w=1600&q=80",
      "https://images.unsplash.com/photo-1600047509807-ba8f99d2cdde?w=1600&q=80"], False),
]


def seed():
    global DB
    DB = load_db()
    changed = False
    if not DB["houses"]:
        for (t, st, pr, ad, ci, co, be, ba, ar, ty, de, im, fe) in SEED_HOUSES:
            DB["houses"].append({"id": uuid.uuid4().hex[:10], "title": t, "status": st, "price": pr,
                                 "address": ad, "city": ci, "country": co, "beds": be, "baths": ba,
                                 "area": ar, "type": ty, "description": de, "images": im,
                                 "featured": fe, "createdAt": now(), "updatedAt": now()})
        changed = True
    for h in DB["houses"]:  # older listings: fill in default units
        for k, allowed in UNIT_CHOICES.items():
            if h.get(k) not in allowed:
                h[k] = allowed[0]
                changed = True
    if not DB["users"]:
        email = norm_email(os.environ.get("ADMIN_EMAIL", "admin@globehouse.test"))
        phone = norm_phone(os.environ.get("ADMIN_PHONE", "+10000000000"))
        DB["users"].append({"id": uuid.uuid4().hex[:10], "email": email, "phone": phone, "role": "admin",
                            "passwordHash": None, "createdAt": now(), "createdBy": "system"})
        print(f"[setup] First admin account created: {email} / {phone} (set password on first login)")
        changed = True
    sa_email = norm_email(os.environ.get("SUPERADMIN_EMAIL", ""))
    if sa_email and not any(u["email"] == sa_email for u in DB["users"]):
        sa_phone = norm_phone(os.environ.get("SUPERADMIN_PHONE", "+10000000001"))
        while any(u["phone"] == sa_phone for u in DB["users"]):
            sa_phone = "+1" + str(int(sa_phone[2:]) + 1)
        DB["users"].append({"id": uuid.uuid4().hex[:10], "email": sa_email, "phone": sa_phone, "role": "superadmin",
                            "passwordHash": None, "createdAt": now(), "createdBy": "system"})
        print(f"[setup] Superadmin account created: {sa_email} (set password on first login)")
        changed = True
    if changed:
        save_db(DB)


# ---------------------------------------------------------------- HTTP
MIME = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
        ".js": "application/javascript; charset=utf-8", ".svg": "image/svg+xml",
        ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
        ".gif": "image/gif", ".ico": "image/x-icon", ".json": "application/json"}

HOUSE_FIELDS = {"title": str, "status": str, "price": float, "address": str, "city": str, "country": str,
                "beds": int, "baths": int, "area": float, "type": str, "description": str,
                "images": list, "featured": bool,
                "currency": str, "areaUnit": str, "rentPeriod": str}

# Allowed unit choices (first one is the default)
CURRENCIES = ["USD", "EUR", "GBP", "RWF", "KES", "UGX", "TZS", "ZAR", "AED", "INR", "CAD", "AUD"]
AREA_UNITS = ["m²", "ft²", "acres", "hectares"]
RENT_PERIODS = ["month", "week", "day", "year"]
UNIT_CHOICES = {"currency": CURRENCIES, "areaUnit": AREA_UNITS, "rentPeriod": RENT_PERIODS}


class ApiError(Exception):
    def __init__(self, status, msg):
        self.status, self.msg = status, msg


def clean_house(data, partial=False):
    out = {}
    for k, typ in HOUSE_FIELDS.items():
        if k not in data:
            if not partial and k in ("title", "price", "city"):
                raise ApiError(400, f"'{k}' is required")
            continue
        v = data[k]
        try:
            if typ is list:
                v = [str(x).strip() for x in (v or []) if str(x).strip()][:20]
            elif typ is bool:
                v = bool(v)
            elif typ in (int, float):
                v = typ(v or 0)
                if v < 0:
                    raise ValueError
                if isinstance(v, float) and v.is_integer():
                    v = int(v)
            else:
                v = str(v or "").strip()[:5000]
        except (TypeError, ValueError):
            raise ApiError(400, f"Invalid value for '{k}'")
        out[k] = v
    for k, allowed in UNIT_CHOICES.items():
        if k in out and out[k] not in allowed:
            raise ApiError(400, f"Choose a valid {k}: {', '.join(allowed)}")
    if "status" in out and out["status"] not in ("sale", "rent", "sold"):
        raise ApiError(400, "Status must be sale, rent or sold")
    if "title" in out and not out["title"]:
        raise ApiError(400, "Title cannot be empty")
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = "GlobeHouse"

    def log_message(self, fmt, *args):
        pass

    # ---- utils
    def send_json(self, status, obj, extra_headers=None):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra_headers or []):
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 12 * 1024 * 1024:
            raise ApiError(413, "Request too large")
        raw = self.rfile.read(n) if n else b"{}"
        try:
            return json.loads(raw or b"{}")
        except json.JSONDecodeError:
            raise ApiError(400, "Invalid JSON")

    def session_token(self):
        c = cookies.SimpleCookie(self.headers.get("Cookie", ""))
        return c["gh_session"].value if "gh_session" in c else None

    def current_user(self):
        tok = self.session_token()
        s = SESSIONS.get(tok) if tok else None
        if not s or s["expires"] < now():
            return None
        u = next((x for x in DB["users"] if x["id"] == s["user_id"]), None)
        if u and blocked_for(u, "loginBlock"):
            return None  # staff are signed out while logins are blocked
        return u

    def require(self, *roles):
        u = self.current_user()
        if not u:
            raise ApiError(401, "Please log in")
        if roles and u["role"] not in roles and u["role"] != "superadmin":
            raise ApiError(403, "You do not have permission to do that")
        return u

    def cookie_header(self, tok, max_age=SESSION_TTL):
        secure = "; Secure" if getattr(self, "is_https", False) else ""
        return ("Set-Cookie", f"gh_session={tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age={max_age}{secure}")

    def check_origin(self):
        origin = self.headers.get("Origin")
        if origin and urllib.parse.urlparse(origin).netloc != self.headers.get("Host"):
            raise ApiError(403, "Cross-origin request blocked")

    # ---- dispatch
    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def do_PUT(self):
        self.route("PUT")

    def do_DELETE(self):
        self.route("DELETE")

    def route(self, method):
        path = urllib.parse.urlparse(self.path).path
        try:
            if path.startswith("/api/"):
                if method != "GET":
                    self.check_origin()
                with lock:
                    return self.api(method, path)
            if method != "GET":
                raise ApiError(405, "Method not allowed")
            return self.static(path)
        except ApiError as e:
            self.send_json(e.status, {"error": e.msg})
        except Exception as e:
            print("[ERROR]", repr(e), flush=True)
            self.send_json(500, {"error": "Server error"})

    def static(self, path):
        if path in ("/", ""):
            path = "/index.html"
        if path == "/admin":
            path = "/admin.html"
        full = os.path.normpath(os.path.join(PUBLIC, path.lstrip("/")))
        if not full.startswith(PUBLIC) or not os.path.isfile(full):
            full = os.path.join(PUBLIC, "index.html") if "." not in os.path.basename(path) else None
            if not full:
                raise ApiError(404, "Not found")
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", MIME.get(os.path.splitext(full)[1].lower(), "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    # ---- API
    def api(self, method, path):
        parts = path.strip("/").split("/")[1:]  # drop 'api'
        ip = self.client_address[0]

        # ----- public
        if parts == ["status"] and method == "GET":
            site, login = block_info("siteBlock"), block_info("loginBlock")
            viewer = self.current_user()
            return self.send_json(200, {
                "siteBlocked": site["active"] and not viewer,
                "siteMessage": site["message"] or "This website is temporarily unavailable.",
                "loginBlocked": login["active"],
            })
        if parts and parts[0] in ("houses", "inquiries") and blocked_for(self.current_user(), "siteBlock")                 and not self.current_user():
            raise ApiError(503, block_info("siteBlock")["message"] or "This website is temporarily unavailable.")
        if parts == ["houses"] and method == "GET":
            houses = sorted(DB["houses"], key=lambda h: (not h.get("featured"), -h["createdAt"]))
            return self.send_json(200, houses)
        if len(parts) == 2 and parts[0] == "houses" and method == "GET":
            h = next((x for x in DB["houses"] if x["id"] == parts[1]), None)
            if not h:
                raise ApiError(404, "Listing not found")
            return self.send_json(200, h)
        if parts == ["inquiries"] and method == "POST":
            if rate_limited("inq:" + ip, 10, 3600):
                raise ApiError(429, "Too many requests, try later")
            d = self.body()
            name, email, msg = (str(d.get(k, "")).strip()[:2000] for k in ("name", "email", "message"))
            if not name or not valid_email(norm_email(email)):
                raise ApiError(400, "Please enter your name and a valid email")
            DB["inquiries"].insert(0, {"id": uuid.uuid4().hex[:10], "name": name, "email": email,
                                       "phone": str(d.get("phone", ""))[:40], "message": msg,
                                       "houseId": str(d.get("houseId", ""))[:20], "createdAt": now()})
            save_db(DB)
            return self.send_json(200, {"ok": True})

        # ----- auth
        if parts == ["auth", "start"] and method == "POST":
            d = self.body()
            ident = str(d.get("identifier", "")).strip()
            if not ident:
                raise ApiError(400, "Enter your email or phone number")
            if rate_limited("start:" + ip, 20, 900):
                raise ApiError(429, "Too many attempts. Wait 15 minutes.")
            u = find_user(ident)
            if not u:
                raise ApiError(404, "No staff account found for that email or phone")
            if blocked_for(u, "loginBlock"):
                raise ApiError(403, block_info("loginBlock")["message"] or "Staff logins are currently blocked by the site owner.")
            if u.get("passwordHash"):
                return self.send_json(200, {"step": "password"})
            if not REQUIRE_OTP:  # simple mode: first visit goes straight to "create your password"
                tok = secrets.token_urlsafe(24)
                SETUP_TOKENS[tok] = {"user_id": u["id"], "expires": now() + OTP_TTL}
                return self.send_json(200, {"step": "setPassword", "setupToken": tok, "firstLogin": True})
            if rate_limited("otp:" + u["id"], 5, 900):
                raise ApiError(429, "Too many codes requested. Wait 15 minutes.")
            cid, sent = issue_otp(u)
            return self.send_json(200, {"step": "otp", "challenge": cid, "sentTo": sent, "firstLogin": True})

        if parts == ["auth", "password"] and method == "POST":
            d = self.body()
            u = find_user(str(d.get("identifier", "")))
            if rate_limited("pw:" + ip, 10, 900):
                raise ApiError(429, "Too many attempts. Wait 15 minutes.")
            if not u or not u.get("passwordHash") or not check_password(str(d.get("password", "")), u["passwordHash"]):
                raise ApiError(401, "Incorrect password")
            if blocked_for(u, "loginBlock"):
                raise ApiError(403, block_info("loginBlock")["message"] or "Staff logins are currently blocked by the site owner.")
            if not REQUIRE_OTP:  # simple mode: correct password = logged in
                return self.send_json(200, {"step": "done", "user": public_user(u)}, [self.cookie_header(create_session(u))])
            if rate_limited("otp:" + u["id"], 5, 900):
                raise ApiError(429, "Too many codes requested. Wait 15 minutes.")
            cid, sent = issue_otp(u)
            return self.send_json(200, {"step": "otp", "challenge": cid, "sentTo": sent})

        if parts == ["auth", "resend"] and method == "POST":
            d = self.body()
            ch = CHALLENGES.pop(str(d.get("challenge", "")), None)
            if not ch:
                raise ApiError(400, "Session expired. Start again.")
            u = next((x for x in DB["users"] if x["id"] == ch["user_id"]), None)
            if not u or rate_limited("otp:" + u["id"], 5, 900):
                raise ApiError(429, "Too many codes requested. Wait 15 minutes.")
            cid, sent = issue_otp(u)
            return self.send_json(200, {"step": "otp", "challenge": cid, "sentTo": sent})

        if parts == ["auth", "verify"] and method == "POST":
            d = self.body()
            cid = str(d.get("challenge", ""))
            ch = CHALLENGES.get(cid)
            if not ch or ch["expires"] < now():
                CHALLENGES.pop(cid, None)
                raise ApiError(400, "Code expired. Request a new one.")
            ch["attempts"] += 1
            if ch["attempts"] > MAX_OTP_ATTEMPTS:
                CHALLENGES.pop(cid, None)
                raise ApiError(400, "Too many wrong codes. Start again.")
            code = re.sub(r"\D", "", str(d.get("code", "")))
            if not hmac.compare_digest(hash_code(code), ch["code"]):
                raise ApiError(400, f"Wrong code ({MAX_OTP_ATTEMPTS - ch['attempts']} tries left)")
            CHALLENGES.pop(cid, None)
            u = next((x for x in DB["users"] if x["id"] == ch["user_id"]), None)
            if not u:
                raise ApiError(400, "Account no longer exists")
            if blocked_for(u, "loginBlock"):
                raise ApiError(403, block_info("loginBlock")["message"] or "Staff logins are currently blocked by the site owner.")
            if not u.get("passwordHash"):
                tok = secrets.token_urlsafe(24)
                SETUP_TOKENS[tok] = {"user_id": u["id"], "expires": now() + OTP_TTL}
                return self.send_json(200, {"step": "setPassword", "setupToken": tok})
            stok = create_session(u)
            return self.send_json(200, {"step": "done", "user": public_user(u)}, [self.cookie_header(stok)])

        if parts == ["auth", "set-password"] and method == "POST":
            d = self.body()
            st = SETUP_TOKENS.get(str(d.get("setupToken", "")))
            if not st or st["expires"] < now():
                raise ApiError(400, "Setup expired. Log in again.")
            pw = str(d.get("password", ""))
            if len(pw) < 8 or not re.search(r"[A-Za-z]", pw) or not re.search(r"\d", pw):
                raise ApiError(400, "Password needs at least 8 characters with letters and numbers")
            u = next((x for x in DB["users"] if x["id"] == st["user_id"]), None)
            if not u:
                raise ApiError(400, "Account no longer exists")
            if blocked_for(u, "loginBlock"):
                raise ApiError(403, block_info("loginBlock")["message"] or "Staff logins are currently blocked by the site owner.")
            u["passwordHash"] = hash_password(pw)
            save_db(DB)
            SETUP_TOKENS.pop(str(d.get("setupToken")), None)
            stok = create_session(u)
            return self.send_json(200, {"step": "done", "user": public_user(u)}, [self.cookie_header(stok)])

        if parts == ["auth", "logout"] and method == "POST":
            SESSIONS.pop(self.session_token() or "", None)
            return self.send_json(200, {"ok": True}, [self.cookie_header("", 0)])

        if parts == ["me"] and method == "GET":
            u = self.current_user()
            if not u:
                raise ApiError(401, "Not logged in")
            return self.send_json(200, public_user(u))

        # ----- staff: houses (admin + management)
        if parts == ["houses"] and method == "POST":
            self.require("admin", "management")
            h = clean_house(self.body())
            h.setdefault("images", [])
            h.update({"id": uuid.uuid4().hex[:10], "createdAt": now(), "updatedAt": now()})
            for k, typ in HOUSE_FIELDS.items():
                h.setdefault(k, UNIT_CHOICES[k][0] if k in UNIT_CHOICES else typ())
            DB["houses"].append(h)
            save_db(DB)
            return self.send_json(201, h)
        if len(parts) == 2 and parts[0] == "houses" and method in ("PUT", "DELETE"):
            self.require("admin", "management")
            h = next((x for x in DB["houses"] if x["id"] == parts[1]), None)
            if not h:
                raise ApiError(404, "Listing not found")
            if method == "DELETE":
                DB["houses"].remove(h)
                save_db(DB)
                return self.send_json(200, {"ok": True})
            h.update(clean_house(self.body(), partial=True))
            h["updatedAt"] = now()
            save_db(DB)
            return self.send_json(200, h)

        if parts == ["upload"] and method == "POST":
            self.require("admin", "management")
            d = self.body()
            m = re.match(r"data:image/(png|jpe?g|webp|gif);base64,(.+)", str(d.get("dataUrl", "")), re.S)
            if not m:
                raise ApiError(400, "Upload a PNG, JPG, WEBP or GIF image")
            data = base64.b64decode(m.group(2))
            if len(data) > 8 * 1024 * 1024:
                raise ApiError(413, "Image must be under 8 MB")
            ext = "jpg" if m.group(1).startswith("jp") else m.group(1)
            name = f"{uuid.uuid4().hex}.{ext}"
            os.makedirs(UPLOADS, exist_ok=True)
            with open(os.path.join(UPLOADS, name), "wb") as f:
                f.write(data)
            return self.send_json(200, {"url": f"/uploads/{name}"})

        if parts == ["inquiries"] and method == "GET":
            self.require("admin", "management")
            return self.send_json(200, DB["inquiries"])
        if len(parts) == 2 and parts[0] == "inquiries" and method == "DELETE":
            self.require("admin", "management")
            DB["inquiries"] = [i for i in DB["inquiries"] if i["id"] != parts[1]]
            save_db(DB)
            return self.send_json(200, {"ok": True})

        # ----- accounts (admin only)
        if parts == ["users"] and method == "GET":
            me = self.require("admin")
            # superadmin accounts are invisible to normal admins
            return self.send_json(200, [public_user(u) for u in DB["users"]
                                        if me["role"] == "superadmin" or u["role"] != "superadmin"])
        if parts == ["users"] and method == "POST":
            me = self.require("admin")
            d = self.body()
            email, phone, role = norm_email(d.get("email")), norm_phone(d.get("phone")), d.get("role")
            if not valid_email(email):
                raise ApiError(400, "Enter a valid email")
            if not valid_phone(phone):
                raise ApiError(400, "Enter a valid phone number with country code, e.g. +250788123456")
            allowed = ("superadmin", "admin", "management") if me["role"] == "superadmin" else ("admin", "management")
            if role not in allowed:
                raise ApiError(400, "Role must be " + " or ".join(allowed))
            if any(u["email"] == email for u in DB["users"]):
                raise ApiError(409, "That email already has an account")
            if any(u["phone"] == phone for u in DB["users"]):
                raise ApiError(409, "That phone already has an account")
            u = {"id": uuid.uuid4().hex[:10], "email": email, "phone": phone, "role": role,
                 "passwordHash": None, "createdAt": now(), "createdBy": me["email"]}
            DB["users"].append(u)
            save_db(DB)
            host = self.headers.get("Host", f"localhost:{PORT}")
            invite = (f"You have been given a {role} account on {SITE_NAME}. "
                      f"Go to {'https' if getattr(self, 'is_https', False) else 'http'}://{host}, press Ctrl+L, enter this email or phone, "
                      + ("verify the code we send you, and set your password." if REQUIRE_OTP else "and create your password."))
            background(send_email, email, f"Your {SITE_NAME} {role} account", invite)
            background(send_sms, phone, invite)
            return self.send_json(201, public_user(u))
        if len(parts) == 3 and parts[0] == "users" and parts[2] == "reset-password" and method == "POST":
            me = self.require("admin")
            u = next((x for x in DB["users"] if x["id"] == parts[1]), None)
            if not u or (u["role"] == "superadmin" and me["role"] != "superadmin"):
                raise ApiError(404, "Account not found")
            if u["id"] == me["id"]:
                raise ApiError(400, "You cannot reset your own password here")
            u["passwordHash"] = None
            for k in [k for k, s in SESSIONS.items() if s["user_id"] == u["id"]]:
                SESSIONS.pop(k, None)
            save_db(DB)
            return self.send_json(200, public_user(u))
        if len(parts) == 2 and parts[0] == "users" and method == "DELETE":
            me = self.require("admin")
            if parts[1] == me["id"]:
                raise ApiError(400, "You cannot delete your own account")
            u = next((x for x in DB["users"] if x["id"] == parts[1]), None)
            if not u or (u["role"] == "superadmin" and me["role"] != "superadmin"):
                raise ApiError(404, "Account not found")
            DB["users"].remove(u)
            for k in [k for k, s in SESSIONS.items() if s["user_id"] == u["id"]]:
                SESSIONS.pop(k, None)
            save_db(DB)
            return self.send_json(200, {"ok": True})

        # ----- control panel (superadmin only)
        if parts == ["settings"] and method == "GET":
            self.require("superadmin")
            return self.send_json(200, {k: block_info(k) for k in BLOCK_KEYS} | {"now": now()})
        if parts == ["settings"] and method == "PUT":
            self.require("superadmin")
            d = self.body()
            for k in BLOCK_KEYS:
                if k not in d:
                    continue
                b = d[k] or {}
                def ts(v):
                    if v in (None, "", 0):
                        return None
                    try:
                        return int(v)
                    except (TypeError, ValueError):
                        raise ApiError(400, "Invalid date")
                start, end = ts(b.get("start")), ts(b.get("end"))
                if start and end and end <= start:
                    raise ApiError(400, "The end date must be after the start date")
                DB["settings"][k] = {"enabled": bool(b.get("enabled")), "start": start, "end": end,
                                     "message": str(b.get("message", ""))[:500].strip()}
            save_db(DB)
            return self.send_json(200, {k: block_info(k) for k in BLOCK_KEYS} | {"now": now()})

        raise ApiError(404, "Not found")


if __name__ == "__main__":
    seed()
    if TEST_MODE:
        print("[WARNING] TEST_MODE is ON - login codes are shown on screen. Turn it off before going live.")
    if not os.environ.get("SMTP_HOST") or not os.environ.get("TWILIO_SID"):
        print("[note] Email and/or SMS not configured in .env - codes will be printed in this window.")
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"{SITE_NAME} running at http://localhost:{PORT}  (press Ctrl+L on the site to log in)")
    srv.serve_forever()
