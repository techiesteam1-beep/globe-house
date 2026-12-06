// Globe House — staff dashboard
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => /^(https?:\/\/|\/uploads\/)/i.test(u || "") ? u.replace(/["'()\\]/g, encodeURIComponent) : "";
const CURRENCIES = { USD: "US Dollar", EUR: "Euro", GBP: "British Pound", RWF: "Rwandan Franc", KES: "Kenyan Shilling", UGX: "Ugandan Shilling", TZS: "Tanzanian Shilling", ZAR: "South African Rand", AED: "UAE Dirham", INR: "Indian Rupee", CAD: "Canadian Dollar", AUD: "Australian Dollar" };
const AREA_UNITS = { "m²": "Square metres (m²)", "ft²": "Square feet (ft²)", acres: "Acres", hectares: "Hectares" };
const RENT_PERIODS = { month: "per month", week: "per week", day: "per day", year: "per year" };
const money = (n, cur = "USD") => { try { return new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(n || 0); } catch { return `${cur} ${Number(n || 0).toLocaleString()}`; } };
const priceText = (h) => money(h.price, h.currency) + (h.status === "rent" ? ` / ${h.rentPeriod || "month"}` : "");
const opts = (map, sel) => Object.entries(map).map(([v, l]) => `<option value="${esc(v)}" ${v === sel ? "selected" : ""}>${esc(l)}</option>`).join("");
const date = (t) => new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || "GET",
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { location.href = "/"; throw new Error("Logged out"); }
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data;
}

function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600); }
const openModal = () => { $("#editModal").classList.add("open"); document.body.style.overflow = "hidden"; };
const closeModal = () => { $("#editModal").classList.remove("open"); document.body.style.overflow = ""; };
$("#editModal").addEventListener("click", (e) => { if (e.target.id === "editModal" || e.target.closest("[data-close]")) closeModal(); });
addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

let ME, HOUSES = [], view = "houses", search = "";

(async function init() {
  try { ME = await api("/api/me"); } catch { return; }
  document.body.classList.add("ready");
  $("#me").innerHTML = `<span class="role ${ME.role}">${ME.role}</span><div style="margin-top:8px">${esc(ME.email)}</div><div style="opacity:.7">${esc(ME.phone)}</div>`;
  const isAdmin = ME.role === "admin" || ME.role === "superadmin";
  if (isAdmin) $("#navAccounts").hidden = false;
  else $("#navAccounts").remove(); // management never sees Accounts
  if (ME.role === "superadmin") $("#navControl").hidden = false;
  else $("#navControl").remove(); // only the superadmin sees Control
  $$(".side [data-view]").forEach((b) => b.addEventListener("click", () => go(b.dataset.view)));
  $("#logout").onclick = async () => { await api("/api/auth/logout", { method: "POST" }); location.href = "/"; };
  go("houses");
})();

function go(v) {
  view = v;
  $$(".side [data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === v));
  ({ houses: viewHouses, inquiries: viewInquiries, accounts: viewAccounts, control: viewControl })[v]();
}

// ================= HOUSES
async function viewHouses() {
  HOUSES = await api("/api/houses");
  const sale = HOUSES.filter((h) => h.status === "sale").length, rent = HOUSES.filter((h) => h.status === "rent").length;
  $("#view").innerHTML = `
    <div class="top"><h1>Houses</h1>
      <div class="tools"><input class="input" id="search" placeholder="Search title or city…" value="${esc(search)}">
      <button class="btn btn-primary" id="addBtn">+ Add house</button></div></div>
    <div class="stat-row">
      <div class="stat"><b>${HOUSES.length}</b><span>Total listings</span></div>
      <div class="stat"><b>${sale}</b><span>For sale</span></div>
      <div class="stat"><b>${rent}</b><span>For rent</span></div>
      <div class="stat"><b>${HOUSES.filter((h) => h.featured).length}</b><span>Featured</span></div>
    </div>
    <div class="panel"><table><thead><tr><th></th><th>Listing</th><th>Status</th><th>Price</th><th>Beds / Baths</th><th>Updated</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>`;
  $("#addBtn").onclick = () => editHouse(null);
  $("#search").oninput = (e) => { search = e.target.value; drawRows(); };
  drawRows();
}

function drawRows() {
  const q = search.toLowerCase();
  const list = HOUSES.filter((h) => !q || `${h.title} ${h.city} ${h.country}`.toLowerCase().includes(q));
  $("#rows").innerHTML = list.length ? list.map((h) => {
    const img = safeUrl((h.images || [])[0]);
    return `<tr>
      <td><div class="thumb" style="${img ? `background-image:url('${img}')` : ""}"></div></td>
      <td><b>${esc(h.title)}</b>${h.featured ? ' <span class="pill" style="background:var(--gold)">Featured</span>' : ""}<div class="hint">${esc([h.city, h.country].filter(Boolean).join(", "))}</div></td>
      <td><span class="pill">${{ sale: "For sale", rent: "For rent", sold: "Sold" }[h.status]}</span></td>
      <td style="white-space:nowrap">${esc(priceText(h))}<div class="hint">${Number(h.area || 0).toLocaleString()} ${esc(h.areaUnit || "m²")}</div></td>
      <td>${h.beds} / ${h.baths}</td>
      <td class="hint">${date(h.updatedAt)}</td>
      <td><div class="actions"><button class="btn btn-ghost btn-sm" data-edit="${esc(h.id)}">Edit</button><button class="btn btn-danger btn-sm" data-del="${esc(h.id)}">Delete</button></div></td></tr>`;
  }).join("") : `<tr><td colspan="7" style="text-align:center;padding:40px;color:var(--muted)">No houses found.</td></tr>`;
  $$("[data-edit]").forEach((b) => (b.onclick = () => editHouse(HOUSES.find((h) => h.id === b.dataset.edit))));
  $$("[data-del]").forEach((b) => (b.onclick = async () => {
    const h = HOUSES.find((x) => x.id === b.dataset.del);
    if (!confirm(`Delete "${h.title}"? This cannot be undone.`)) return;
    try { await api(`/api/houses/${h.id}`, { method: "DELETE" }); toast("House deleted"); viewHouses(); } catch (e) { toast(e.message); }
  }));
}

function editHouse(h) {
  const isNew = !h;
  h = h || { title: "", status: "sale", price: "", address: "", city: "", country: "", beds: 3, baths: 2, area: "", type: "House", description: "", images: [], featured: false,
    currency: localStorage.gh_currency || "USD", areaUnit: localStorage.gh_areaUnit || "m²", rentPeriod: "month" };
  let images = [...(h.images || [])];
  const types = ["House", "Apartment", "Villa", "Penthouse", "Townhouse", "Land"];
  $("#editBody").innerHTML = `
    <h2>${isNew ? "Add a new house" : "Edit house"}</h2>
    <form class="form" id="hf">
      <div><label class="lbl">Title</label><input class="input" name="title" value="${esc(h.title)}" required></div>
      <div class="g2">
        <div><label class="lbl">Status</label><select class="input" name="status" id="statusSel">${[["sale", "For sale"], ["rent", "For rent"], ["sold", "Sold"]].map(([v, l]) => `<option value="${v}" ${h.status === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div><label class="lbl">Type</label><select class="input" name="type">${types.map((t) => `<option ${h.type === t ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      </div>
      <div><label class="lbl">Price</label>
        <div class="combo">
          <input class="input" name="price" type="number" min="0" step="any" value="${esc(h.price)}" placeholder="Amount" required>
          <select class="input" name="currency" title="Currency">${opts(Object.fromEntries(Object.entries(CURRENCIES).map(([c, n]) => [c, `${c} — ${n}`])), h.currency || "USD")}</select>
          <select class="input" name="rentPeriod" id="periodSel" title="Rent period">${opts(RENT_PERIODS, h.rentPeriod || "month")}</select>
        </div>
      </div>
      <div><label class="lbl">Address</label><input class="input" name="address" value="${esc(h.address)}"></div>
      <div class="g2">
        <div><label class="lbl">City</label><input class="input" name="city" value="${esc(h.city)}" required></div>
        <div><label class="lbl">Country</label><input class="input" name="country" value="${esc(h.country)}"></div>
      </div>
      <div class="g3">
        <div><label class="lbl">Bedrooms</label><input class="input" name="beds" type="number" min="0" value="${esc(h.beds)}"></div>
        <div><label class="lbl">Bathrooms</label><input class="input" name="baths" type="number" min="0" value="${esc(h.baths)}"></div>
        <div><label class="lbl">Size</label><div class="combo combo-sm">
          <input class="input" name="area" type="number" min="0" step="any" value="${esc(h.area)}" placeholder="Size">
          <select class="input" name="areaUnit" title="Unit">${opts(AREA_UNITS, h.areaUnit || "m²")}</select></div></div>
      </div>
      <div><label class="lbl">Description</label><textarea class="input" name="description" style="min-height:140px">${esc(h.description)}</textarea></div>
      <div>
        <label class="lbl">Photos <span class="hint">— the first photo is the cover</span></label>
        <div class="imgs" id="imgs"></div>
        <div class="tools" style="margin-top:10px">
          <label class="btn btn-ghost btn-sm" style="cursor:pointer">Upload photos<input type="file" id="file" accept="image/*" multiple hidden></label>
          <input class="input" id="imgUrl" placeholder="…or paste an image URL" style="flex:1;min-width:200px">
          <button type="button" class="btn btn-ghost btn-sm" id="addUrl">Add URL</button>
        </div>
      </div>
      <label class="check"><input type="checkbox" name="featured" ${h.featured ? "checked" : ""}> Feature this house on the homepage</label>
      <div id="hfErr"></div>
      <div class="tools" style="justify-content:flex-end"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" id="saveBtn">${isNew ? "Add house" : "Save changes"}</button></div>
    </form>`;

  const drawImgs = () => {
    $("#imgs").innerHTML = images.map((u, i) => `<div class="im" style="background-image:url('${safeUrl(u)}')">${i === 0 ? '<span class="cover">Cover</span>' : ""}<button type="button" data-rm="${i}" title="Remove">×</button></div>`).join("") || '<p class="hint" style="margin:0">No photos yet.</p>';
    $$("[data-rm]").forEach((b) => (b.onclick = () => { images.splice(+b.dataset.rm, 1); drawImgs(); }));
  };
  drawImgs();
  const syncPeriod = () => { $("#periodSel").hidden = $("#statusSel").value !== "rent"; };
  $("#statusSel").onchange = syncPeriod; syncPeriod();
  $("#addUrl").onclick = () => { const u = $("#imgUrl").value.trim(); if (!safeUrl(u)) return toast("Enter a valid http(s) image URL"); images.push(u); $("#imgUrl").value = ""; drawImgs(); };
  $("#file").onchange = async (e) => {
    for (const f of e.target.files) {
      if (f.size > 8 * 1024 * 1024) { toast(`${f.name} is over 8 MB`); continue; }
      const dataUrl = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
      try { const { url } = await api("/api/upload", { method: "POST", body: { dataUrl } }); images.push(url); drawImgs(); } catch (err) { toast(err.message); }
    }
    e.target.value = "";
  };
  $("#hf").onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const body = { ...fd, price: +fd.price, beds: +fd.beds, baths: +fd.baths, area: +fd.area, featured: !!fd.featured, images };
    localStorage.gh_currency = fd.currency; localStorage.gh_areaUnit = fd.areaUnit; // remember for the next new house
    $("#saveBtn").disabled = true;
    try {
      await api(isNew ? "/api/houses" : `/api/houses/${h.id}`, { method: isNew ? "POST" : "PUT", body });
      closeModal(); toast(isNew ? "House added" : "Changes saved"); viewHouses();
    } catch (err) { $("#hfErr").innerHTML = `<div class="note err">${esc(err.message)}</div>`; }
    $("#saveBtn").disabled = false;
  };
  openModal();
}

// ================= INQUIRIES
async function viewInquiries() {
  const [list, houses] = await Promise.all([api("/api/inquiries"), api("/api/houses")]);
  const name = (id) => houses.find((h) => h.id === id)?.title || "";
  $("#view").innerHTML = `<div class="top"><h1>Inquiries</h1><span class="hint">Messages from the website contact and tour forms</span></div>
    <div class="panel"><table><thead><tr><th>Date</th><th>From</th><th>About</th><th>Message</th><th></th></tr></thead><tbody>
    ${list.length ? list.map((i) => `<tr><td class="hint" style="white-space:nowrap">${date(i.createdAt)}</td>
      <td><b>${esc(i.name)}</b><div class="hint"><a href="mailto:${esc(i.email)}">${esc(i.email)}</a>${i.phone ? " · " + esc(i.phone) : ""}</div></td>
      <td>${esc(name(i.houseId)) || '<span class="hint">General</span>'}</td>
      <td style="max-width:380px">${esc(i.message)}</td>
      <td><button class="btn btn-danger btn-sm" data-di="${esc(i.id)}">Delete</button></td></tr>`).join("")
      : '<tr><td colspan="5" style="text-align:center;padding:40px;color:var(--muted)">No inquiries yet.</td></tr>'}
    </tbody></table></div>`;
  $$("[data-di]").forEach((b) => (b.onclick = async () => { if (!confirm("Delete this inquiry?")) return; await api(`/api/inquiries/${b.dataset.di}`, { method: "DELETE" }); toast("Inquiry deleted"); viewInquiries(); }));
}

// ================= ACCOUNTS (admin only)
async function viewAccounts() {
  if (ME.role !== "admin" && ME.role !== "superadmin") return go("houses");
  const users = await api("/api/users");
  $("#view").innerHTML = `<div class="top"><h1>Accounts</h1></div>
    <form class="create-card" id="uf">
      <h3>Create a new staff account</h3>
      <p class="hint" style="margin:0">Tell the person: go to the website, press <b>Ctrl+L</b>, type this email or phone, and create their own password. Only they will know it.</p>
      <div class="create-row">
        <div><label class="lbl">Email</label><input class="input" name="email" type="email" placeholder="name@company.com" required></div>
        <div><label class="lbl">Phone (with country code)</label><input class="input" name="phone" placeholder="+250 788 123 456" required></div>
        <div><label class="lbl">Role</label><select class="input" name="role"><option value="management">Management</option><option value="admin">Admin</option>${ME.role === "superadmin" ? '<option value="superadmin">Superadmin</option>' : ""}</select></div>
        <button class="btn btn-primary">Create account</button>
      </div>
      <div id="ufErr"></div>
      <p class="hint" style="margin:12px 0 0"><b>Admin</b>: everything, including creating accounts. <b>Management</b>: manage houses and inquiries, but cannot create or remove accounts.</p>
    </form>
    <div class="panel"><table><thead><tr><th>Email</th><th>Phone</th><th>Role</th><th>Password</th><th>Created</th><th></th></tr></thead><tbody>
    ${users.map((u) => `<tr><td><b>${esc(u.email)}</b>${u.id === ME.id ? ' <span class="hint">(you)</span>' : ""}</td><td>${esc(u.phone)}</td>
      <td><span class="role ${u.role}">${u.role}</span></td>
      <td>${u.passwordSet ? '<span class="pill ok">Set</span>' : '<span class="pill wait">Waiting for first login</span>'}</td>
      <td class="hint">${date(u.createdAt)}<br>by ${esc(u.createdBy)}</td>
      <td>${u.id === ME.id ? "" : `<div class="actions">${u.passwordSet ? `<button class="btn btn-ghost btn-sm" data-rp="${esc(u.id)}">Reset password</button>` : ""}<button class="btn btn-danger btn-sm" data-du="${esc(u.id)}">Remove</button></div>`}</td></tr>`).join("")}
    </tbody></table></div>`;
  $("#uf").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("button", e.target); btn.disabled = true;
    try { await api("/api/users", { method: "POST", body: Object.fromEntries(new FormData(e.target)) }); toast("Account created — tell them to press Ctrl+L and create a password"); viewAccounts(); }
    catch (err) { $("#ufErr").innerHTML = `<div class="note err" style="margin-top:12px">${esc(err.message)}</div>`; btn.disabled = false; }
  };
  $$("[data-rp]").forEach((b) => (b.onclick = async () => {
    const u = users.find((x) => x.id === b.dataset.rp);
    if (!confirm(`Reset the password for ${u.email}? They will be signed out and must create a new password with Ctrl+L.`)) return;
    try { await api(`/api/users/${u.id}/reset-password`, { method: "POST" }); toast("Password reset — tell them to create a new one"); viewAccounts(); } catch (err) { toast(err.message); }
  }));
  $$("[data-du]").forEach((b) => (b.onclick = async () => {
    const u = users.find((x) => x.id === b.dataset.du);
    if (!confirm(`Remove the account ${u.email}? They will be signed out immediately.`)) return;
    try { await api(`/api/users/${u.id}`, { method: "DELETE" }); toast("Account removed"); viewAccounts(); } catch (err) { toast(err.message); }
  }));
}

// ================= CONTROL (superadmin only)
const toLocalInput = (t) => { if (!t) return ""; const d = new Date(t * 1000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromLocalInput = (v) => (v ? Math.floor(new Date(v).getTime() / 1000) : null);
const when = (t) => new Date(t * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function blockState(b) {
  if (!b.enabled) return '<span class="pill ok">Open</span>';
  if (b.active) return `<span class="pill bad">Blocked now</span>${b.end ? `<span class="hint">until ${esc(when(b.end))}</span>` : ""}`;
  if (b.start && b.start * 1000 > Date.now()) return `<span class="pill wait">Scheduled</span><span class="hint">blocks on ${esc(when(b.start))}</span>`;
  return '<span class="pill ok">Open</span><span class="hint">block period has ended</span>';
}

async function viewControl() {
  if (ME.role !== "superadmin") return go("houses");
  const st = await api("/api/settings");
  const card = (key, title, desc, defMsg) => {
    const b = st[key], mode = !b.enabled ? "open" : b.start ? "date" : "now";
    return `<form class="ctl" data-key="${key}">
      <div><h3>${title}</h3><p class="hint" style="margin:4px 0 0">${desc}</p></div>
      <div class="state">${blockState(b)}</div>
      <div class="modes">
        <label><input type="radio" name="mode" value="open" ${mode === "open" ? "checked" : ""}> Open — working normally</label>
        <label><input type="radio" name="mode" value="now" ${mode === "now" ? "checked" : ""}> Block now</label>
        <label><input type="radio" name="mode" value="date" ${mode === "date" ? "checked" : ""}> Block from a date</label>
      </div>
      <div class="dates">
        <div class="d-start"><label class="lbl">Block from</label><input class="input" type="datetime-local" name="start" value="${toLocalInput(b.start)}"></div>
        <div class="d-end"><label class="lbl">Until <span class="hint">(optional — leave empty to stay blocked)</span></label><input class="input" type="datetime-local" name="end" value="${toLocalInput(b.end)}"></div>
      </div>
      <div><label class="lbl">Message people will see</label><textarea class="input" name="message" style="min-height:70px" placeholder="${esc(defMsg)}">${esc(b.message)}</textarea></div>
      <div class="err"></div>
      <button class="btn btn-dark">Save</button>
    </form>`;
  };
  $("#view").innerHTML = `<div class="top"><h1>Control</h1><span class="hint">Only superadmins can see this page. Superadmins are never blocked.</span></div>
    ${st.loginBlock.active || st.siteBlock.active ? `<div class="banner">${st.siteBlock.active ? "The public website is offline. " : ""}${st.loginBlock.active ? "Admin and management logins are blocked." : ""}</div>` : ""}
    <div class="ctl-grid">
      ${card("loginBlock", "Staff logins", "Blocks every admin and management login. Anyone already logged in is signed out.", "Staff logins are currently blocked by the site owner.")}
      ${card("siteBlock", "Public website", "Takes the whole website offline for visitors and shows your message instead.", "This website is temporarily unavailable.")}
    </div>`;
  $$(".ctl").forEach((f) => {
    const sync = () => { const m = f.mode.value; $(".dates", f).hidden = m !== "date"; };
    f.addEventListener("change", sync); sync();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const m = f.mode.value, start = fromLocalInput(f.start.value), end = fromLocalInput(f.end.value);
      if (m === "date" && !start) { $(".err", f).innerHTML = '<div class="note err">Choose the date and time to block from.</div>'; return; }
      const body = { [f.dataset.key]: { enabled: m !== "open", start: m === "date" ? start : null, end: m === "date" ? end : null, message: f.message.value } };
      try { await api("/api/settings", { method: "PUT", body }); toast("Saved"); viewControl(); }
      catch (err) { $(".err", f).innerHTML = `<div class="note err">${esc(err.message)}</div>`; }
    };
  });
}
