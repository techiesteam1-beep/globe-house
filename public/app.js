// Globe House — public site
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => /^(https?:\/\/|\/uploads\/)/i.test(u || "") ? u.replace(/["'()\\]/g, encodeURIComponent) : "";
const money = (n, cur = "USD") => { try { return new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(n || 0); } catch { return `${cur} ${Number(n || 0).toLocaleString()}`; } };
const priceHTML = (h) => esc(money(h.price, h.currency)) + (h.status === "rent" ? ` <small>/ ${esc(h.rentPeriod || "month")}</small>` : "");
const unit = (h) => esc(h.areaUnit || "m²");

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || "GET",
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data;
}

let HOUSES = [];
const filters = { status: "", q: "", type: "", beds: 0 };

// ---------- header
const header = $("#header");
const onScroll = () => header.classList.toggle("solid", scrollY > 40);
addEventListener("scroll", onScroll); onScroll();
$("#menuBtn").onclick = () => $("#navLinks").classList.toggle("open");
$$("[data-filter]").forEach((a) => a.addEventListener("click", () => { setStatus(a.dataset.filter); $("#navLinks").classList.remove("open"); }));
$("#year").textContent = new Date().getFullYear();

// ---------- listings
function cardHTML(h) {
  const img = safeUrl((h.images || [])[0]);
  const label = { sale: "For sale", rent: "For rent", sold: "Sold" }[h.status] || "";
  return `<article class="card" data-id="${esc(h.id)}" tabindex="0">
    <div class="card-img" style="${img ? `background-image:url('${img}')` : ""}">
      <span class="badge ${esc(h.status)}">${label}</span>
      ${h.featured ? '<span class="badge feat">Featured</span>' : ""}
    </div>
    <div class="card-body">
      <div class="price">${priceHTML(h)}</div>
      <h3>${esc(h.title)}</h3>
      <div class="loc"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>${esc([h.city, h.country].filter(Boolean).join(", "))}</div>
      <div class="specs"><span><b>${h.beds || 0}</b> bd</span><span><b>${h.baths || 0}</b> ba</span><span><b>${Number(h.area || 0).toLocaleString()}</b> ${unit(h)}</span><span>${esc(h.type || "")}</span></div>
    </div>
  </article>`;
}

function render() {
  const q = filters.q.toLowerCase();
  const list = HOUSES.filter((h) =>
    (!filters.status || h.status === filters.status) &&
    (!filters.type || h.type === filters.type) &&
    (h.beds || 0) >= filters.beds &&
    (!q || [h.title, h.city, h.country, h.address].join(" ").toLowerCase().includes(q)));
  $("#grid").innerHTML = list.length ? list.map(cardHTML).join("")
    : `<div class="empty">No homes match that search yet. <button class="linkbtn" id="resetF">Clear filters</button></div>`;
  $("#resetF")?.addEventListener("click", () => { Object.assign(filters, { q: "", type: "", beds: 0 }); $("#q").value = ""; $("#ptype").value = ""; $("#beds").value = "0"; setStatus(""); });
}

function setStatus(s) {
  filters.status = s;
  $$(".chip").forEach((c) => c.classList.toggle("active", c.dataset.status === s));
  $$(".tab").forEach((c) => c.classList.toggle("active", c.dataset.status === s));
  render();
}

$("#chips").addEventListener("click", (e) => { const c = e.target.closest(".chip"); if (c) setStatus(c.dataset.status); });
$$(".tab").forEach((t) => t.addEventListener("click", () => setStatus(t.dataset.status)));
$("#searchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  filters.q = $("#q").value.trim(); filters.type = $("#ptype").value; filters.beds = +$("#beds").value;
  render(); $("#listings").scrollIntoView();
});
$("#grid").addEventListener("click", (e) => { const c = e.target.closest(".card"); if (c) openDetail(c.dataset.id); });
$("#grid").addEventListener("keydown", (e) => { if (e.key === "Enter") { const c = e.target.closest(".card"); if (c) openDetail(c.dataset.id); } });

function renderCities() {
  const map = new Map();
  HOUSES.forEach((h) => { if (!h.city) return; const m = map.get(h.city) || { city: h.city, country: h.country, n: 0, img: "" }; m.n++; m.img ||= safeUrl((h.images || [])[0]); map.set(h.city, m); });
  const cities = [...map.values()].slice(0, 6);
  $("#cityGrid").innerHTML = cities.map((c) => `<button class="city" data-city="${esc(c.city)}" style="${c.img ? `background-image:url('${c.img}')` : "background:var(--ink-2)"}"><span>${esc(c.city)}<small>${c.n} home${c.n > 1 ? "s" : ""} · ${esc(c.country || "")}</small></span></button>`).join("");
  $("#statHomes").textContent = HOUSES.filter((h) => h.status !== "sold").length;
  $("#statCities").textContent = map.size;
}
$("#cityGrid").addEventListener("click", (e) => {
  const c = e.target.closest(".city"); if (!c) return;
  filters.q = c.dataset.city; $("#q").value = c.dataset.city; setStatus(""); $("#listings").scrollIntoView();
});

async function load() {
  try { HOUSES = await api("/api/houses"); } catch { HOUSES = []; }
  render(); renderCities();
}
load();

// ---------- modals
function openModal(id) { $(id).classList.add("open"); document.body.style.overflow = "hidden"; }
function closeModal(el) { el.classList.remove("open"); if (!$(".modal.open")) document.body.style.overflow = ""; }
$$(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) closeModal(m); }));
addEventListener("keydown", (e) => { if (e.key === "Escape") $$(".modal.open").forEach(closeModal); });

function openDetail(id) {
  const h = HOUSES.find((x) => x.id === id); if (!h) return;
  const imgs = (h.images || []).map(safeUrl).filter(Boolean);
  let i = 0;
  $("#detailContent").innerHTML = `
    <div class="gallery" id="gal">
      ${imgs.length > 1 ? '<button class="nav-btn prev" aria-label="Previous">‹</button><button class="nav-btn next" aria-label="Next">›</button>' : ""}
      <span class="count"></span>
    </div>
    <div class="detail">
      <div>
        <span class="eyebrow" style="color:var(--clay)">${{ sale: "For sale", rent: "For rent", sold: "Sold" }[h.status] || ""} · ${esc(h.type || "")}</span>
        <h2>${esc(h.title)}</h2>
        <div class="loc">${esc([h.address, h.city, h.country].filter(Boolean).join(", "))}</div>
        <div class="price" style="margin-top:12px">${priceHTML(h)}</div>
        <div class="specs">
          <div><b>${h.beds || 0}</b><small>Bedrooms</small></div><div><b>${h.baths || 0}</b><small>Bathrooms</small></div>
          <div><b>${Number(h.area || 0).toLocaleString()}</b><small>${unit(h)}</small></div>
        </div>
        <p class="desc">${esc(h.description)}</p>
      </div>
      <form class="tour form" id="tourForm">
        <h3>Request a tour</h3>
        <input class="input" name="name" placeholder="Your name" required>
        <input class="input" name="email" type="email" placeholder="Email" required>
        <input class="input" name="phone" placeholder="Phone (optional)">
        <textarea class="input" name="message" style="min-height:80px">I'd like to know more about ${esc(h.title)}.</textarea>
        <div class="msg"></div>
        <button class="btn btn-primary">Send request</button>
      </form>
    </div>`;
  const gal = $("#gal");
  const show = () => { gal.style.backgroundImage = imgs[i] ? `url('${imgs[i]}')` : ""; $(".count", gal).textContent = imgs.length ? `${i + 1} / ${imgs.length}` : "No photos"; };
  show();
  $(".prev", gal)?.addEventListener("click", () => { i = (i - 1 + imgs.length) % imgs.length; show(); });
  $(".next", gal)?.addEventListener("click", () => { i = (i + 1) % imgs.length; show(); });
  $("#tourForm").addEventListener("submit", (e) => sendInquiry(e, h.id));
  openModal("#detailModal");
}

async function sendInquiry(e, houseId = "") {
  e.preventDefault();
  const f = e.target, btn = $("button[type=submit],button:not([type])", f);
  const box = f.id === "contactForm" ? $("#contactNote") : $(".msg", f);
  const body = f.id === "contactForm"
    ? { name: $("#cName").value, email: $("#cEmail").value, phone: $("#cPhone").value, message: $("#cMsg").value }
    : Object.fromEntries(new FormData(f));
  body.houseId = houseId;
  btn.disabled = true;
  try { await api("/api/inquiries", { method: "POST", body }); box.innerHTML = '<div class="note ok">Thanks! An advisor will be in touch soon.</div>'; f.reset(); }
  catch (err) { box.innerHTML = `<div class="note err">${esc(err.message)}</div>`; }
  btn.disabled = false;
}
$("#contactForm").addEventListener("submit", (e) => sendInquiry(e));

// ---------- staff login (header button or Ctrl+L)
let login = {};
async function openLogin() {
  try { await api("/api/me"); location.href = "/admin"; return; } catch {}
  $("#navLinks").classList.remove("open");
  login = {}; openModal("#loginModal"); stepIdentifier();
}
addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "l") { e.preventDefault(); openLogin(); }
});
$("#loginBtn").addEventListener("click", openLogin);
$("#offlineLogin").addEventListener("click", openLogin);

// ---------- website taken offline by the superadmin?
api("/api/status").then((st) => {
  if (!st.siteBlocked) return;
  $("#offlineMsg").textContent = st.siteMessage;
  $("#offline").hidden = false;
  document.title = "Globe House";
}).catch(() => {});

const L = () => $("#loginBody");
const errBox = (m) => `<div class="note err" style="margin-top:12px">${esc(m)}</div>`;
async function busy(btn, fn) { btn.disabled = true; try { await fn(); } catch (err) { $(".err-slot", L()).innerHTML = errBox(err.message); } btn.disabled = false; }

function stepIdentifier() {
  L().innerHTML = `<h2>Staff sign in</h2><p class="sub">Enter the email or phone number on your account.</p>
    <form class="form" id="lf"><div><label class="lbl" for="ident">Email or phone</label><input class="input" id="ident" autocomplete="username" placeholder="you@company.com or +250 7…" required></div>
    <div class="err-slot"></div><button class="btn btn-dark">Continue</button></form>`;
  $("#ident").focus();
  $("#lf").onsubmit = (e) => { e.preventDefault(); busy($("button", e.target), async () => {
    login.identifier = $("#ident").value.trim();
    const r = await api("/api/auth/start", { method: "POST", body: { identifier: login.identifier } });
    afterStep(r);
  }); };
}

// Server decides the next screen: password, create password (first visit), code, or done.
function afterStep(r) {
  if (r.step === "password") return stepPassword();
  if (r.step === "setPassword") { login.setupToken = r.setupToken; return stepSetPassword(r.firstLogin); }
  if (r.step === "otp") return stepOtp(r);
  location.href = "/admin";
}

function stepPassword() {
  L().innerHTML = `<h2>Enter your password</h2><p class="sub">${esc(login.identifier)} · <button class="linkbtn" id="back">change</button></p>
    <form class="form" id="lf"><div><label class="lbl" for="pw">Password</label><input class="input" id="pw" type="password" autocomplete="current-password" required></div>
    <div class="err-slot"></div><button class="btn btn-dark">Log in</button></form>`;
  $("#back").onclick = stepIdentifier; $("#pw").focus();
  $("#lf").onsubmit = (e) => { e.preventDefault(); busy($("button.btn", e.target), async () => {
    afterStep(await api("/api/auth/password", { method: "POST", body: { identifier: login.identifier, password: $("#pw").value } }));
  }); };
}

function stepOtp(r) {
  login.challenge = r.challenge;
  L().innerHTML = `<h2>Verify it's you</h2>
    <p class="sub">${r.firstLogin ? "Welcome! First-time setup. " : ""}We sent a 6-digit code to<br><b>${esc(r.sentTo.email)}</b> and <b>${esc(r.sentTo.phone)}</b></p>
    <form class="form" id="lf"><div class="otp">${'<input inputmode="numeric" maxlength="6" autocomplete="one-time-code">'.repeat(6)}</div>
    ${r.sentTo.testCode ? `<div class="note ok" style="text-align:center">Test mode — your code is <b style="letter-spacing:.15em">${esc(r.sentTo.testCode)}</b></div>` : ""}
    <div class="err-slot"></div><button class="btn btn-dark">Verify</button>
    <p class="small">Didn't get it? <button type="button" class="linkbtn" id="resend">Resend code</button></p></form>`;
  const boxes = $$(".otp input");
  boxes[0].focus();
  boxes.forEach((b, i) => {
    b.addEventListener("input", () => {
      const d = b.value.replace(/\D/g, "");
      if (d.length > 1) { d.slice(0, 6 - i).split("").forEach((c, j) => (boxes[i + j].value = c)); }
      else b.value = d;
      const next = boxes.find((x) => !x.value);
      if (next) { if (b.value) next.focus(); } else $("#lf").requestSubmit();
    });
    b.addEventListener("focus", () => b.select());
    b.addEventListener("keydown", (e) => { if (e.key === "Backspace" && !b.value && boxes[i - 1]) boxes[i - 1].focus(); });
    b.addEventListener("paste", (e) => { const d = (e.clipboardData.getData("text") || "").replace(/\D/g, "").slice(0, 6); if (!d) return; e.preventDefault(); d.split("").forEach((c, j) => boxes[j] && (boxes[j].value = c)); boxes[Math.min(d.length, 5)].focus(); if (d.length === 6) $("#lf").requestSubmit(); });
  });
  $("#resend").onclick = (e) => busy(e.target, async () => { const n = await api("/api/auth/resend", { method: "POST", body: { challenge: login.challenge } }); login.challenge = n.challenge; $(".err-slot", L()).innerHTML = '<div class="note ok" style="margin-top:12px">New code sent.</div>'; });
  $("#lf").onsubmit = (e) => { e.preventDefault(); busy($("button.btn", e.target), async () => {
    try {
      const v = await api("/api/auth/verify", { method: "POST", body: { challenge: login.challenge, code: boxes.map((b) => b.value).join("") } });
      if (v.step === "setPassword") { login.setupToken = v.setupToken; stepSetPassword(); } else location.href = "/admin";
    } catch (err) { boxes.forEach((b) => (b.value = "")); boxes[0].focus(); throw err; }
  }); };
}

function stepSetPassword(firstLogin) {
  L().innerHTML = `<h2>Create your password</h2><p class="sub">${firstLogin ? `Welcome! This is your first time signing in as <b>${esc(login.identifier)}</b>.` : "You're verified."} Choose a password for future sign-ins.</p>
    <form class="form" id="lf">
      <div><label class="lbl" for="np">New password</label><input class="input" id="np" type="password" autocomplete="new-password" minlength="8" required></div>
      <div><label class="lbl" for="np2">Confirm password</label><input class="input" id="np2" type="password" autocomplete="new-password" required></div>
      <p class="small" style="text-align:left;margin:0">At least 8 characters, with letters and numbers.</p>
      <div class="err-slot"></div><button class="btn btn-dark">Save &amp; open dashboard</button></form>`;
  $("#np").focus();
  $("#lf").onsubmit = (e) => { e.preventDefault(); busy($("button.btn", e.target), async () => {
    if ($("#np").value !== $("#np2").value) throw new Error("Passwords don't match");
    await api("/api/auth/set-password", { method: "POST", body: { setupToken: login.setupToken, password: $("#np").value } });
    location.href = "/admin";
  }); };
}
