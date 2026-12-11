"use strict";
const VERSION = "v12";
window.addEventListener("DOMContentLoaded", () => { const v = document.getElementById("ver"); if (v) v.textContent = "সংস্করণ " + VERSION; });
const $ = (s, e = document) => e.querySelector(s);
const $$ = (s, e = document) => [...e.querySelectorAll(s)];
const ICON = { image: "🖼️", video: "🎬", audio: "🎵", pdf: "📕", file: "📄" };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtSize = n => { const u = ["B", "KB", "MB", "GB"]; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return n.toFixed(i ? 1 : 0) + " " + u[i]; };
const fmtDate = ts => new Date(ts * 1000).toLocaleDateString("en-GB");

const S = {
  chat: "me", chatName: "Saved Messages", type: "files", path: "", shown: 200, q: "",
  next: 0, done: false, busy: false, gen: 0,
  items: [], seen: new Set(), chats: [], list: [], cur: -1,
  sort: "date-desc", view: "grid",
};

async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, ...opts });
  let d = null;
  try { d = await r.json(); } catch (_) {}
  if (!r.ok) {
    const e = new Error(Array.isArray(d?.detail) ? "ইনপুট ঠিক নেই" : (d?.detail || r.statusText));
    e.status = r.status;
    throw e;
  }
  return d;
}

/* ---------------------------------------------------------- login */
function showLogin() {
  $("#app").hidden = true;
  $("#login").hidden = false;
  step(1);
}
function showApp() {
  $("#login").hidden = true;
  $("#app").hidden = false;
}
function step(n) {
  [1, 2, 3].forEach(i => ($("#f" + i).hidden = i !== n));
  $("#err").textContent = "";
}
function submitter(formId, fn) {
  $(formId).addEventListener("submit", async e => {
    e.preventDefault();
    const b = $("button[type=submit]", $(formId));
    b.disabled = true;
    $("#err").textContent = "";
    try { await fn(); } catch (x) { $("#err").textContent = x.message; }
    b.disabled = false;
  });
}
submitter("#f1", async () => {
  const body = JSON.stringify({
    api_id: Number($("#api_id").value),
    api_hash: $("#api_hash").value.trim(),
    phone: $("#phone").value.trim(),
  });
  // কোডের ঘর সাথে সাথেই দেখাও, যাতে অ্যাপ বদলালেও আটকে না যায়
  step(2);
  $("#codehint").textContent = "কোড পাঠানো হচ্ছে… Telegram এ কোড এলে এখানে বসাও।";
  $("#code").focus();
  try {
    await api("/api/login/send", { method: "POST", body });
    $("#codehint").textContent = "Telegram অ্যাপে (বা SMS এ) যাওয়া কোডটি দাও।";
  } catch (x) {
    if (x.status) { step(1); throw x; }   // সার্ভারের সত্যিকারের error
    $("#codehint").textContent = "কোড এসে থাকলে বসাও। না এলে নিচের ‘আবার শুরু করো’ চাপো।";
  }
});
submitter("#f2", async () => {
  const d = await api("/api/login/verify", { method: "POST", body: JSON.stringify({ code: $("#code").value.trim(), phone: $("#phone").value.trim() }) });
  if (d.need_password) { step(3); $("#pw").focus(); return; }
  $("#api_hash").value = ""; $("#code").value = "";
  boot();
});
submitter("#f3", async () => {
  await api("/api/login/verify", { method: "POST", body: JSON.stringify({ password: $("#pw").value, phone: $("#phone").value.trim() }) });
  $("#api_hash").value = ""; $("#pw").value = "";
  boot();
});
$("#back").onclick = () => step(1);
$("#logout").onclick = async () => {
  if (!confirm("লগআউট করবে?")) return;
  try { await api("/api/logout", { method: "POST" }); } catch (_) {}
  showLogin();
};

/* ---------------------------------------------------------- chats */
async function loadChats() {
  S.chats = await api("/api/chats");
  renderChats();
}
function renderChats() {
  const f = $("#chatq").value.trim().toLowerCase();
  const groups = [["channel", "📢 চ্যানেল"], ["group", "👥 গ্রুপ"], ["user", "👤 চ্যাট"]];
  let h = `<button class="chat" data-id="me" data-name="Saved Messages">⭐ Saved Messages</button>`;
  for (const [t, label] of groups) {
    const list = S.chats.filter(c => c.type === t && c.name.toLowerCase().includes(f));
    if (list.length) {
      h += `<div class="grp">${label} (${list.length})</div>` +
           list.map(c => `<button class="chat" data-id="${c.id}" data-name="${esc(c.name)}">${esc(c.name)}</button>`).join("");
    }
  }
  $("#chats").innerHTML = h;
  markChat();
}
function markChat() {
  $$("#chats .chat").forEach(b => b.classList.toggle("on", b.dataset.id === S.chat));
}
$("#chats").addEventListener("click", e => {
  const b = e.target.closest(".chat");
  if (!b) return;
  S.chat = b.dataset.id;
  S.chatName = b.dataset.name;
  S.path = "";
  $("#title").textContent = S.chatName;
  $("#side").classList.remove("open");
  markChat();
  loadFiles();
});
$("#chatq").addEventListener("input", renderChats);
$("#menu").onclick = () => $("#side").classList.toggle("open");

/* ---------------------------------------------------------- files */
function setType(t) {
  S.type = t; S.shown = 200;
  $$("#types .chip").forEach(x => x.classList.toggle("on", x.dataset.t === t));
  render();
}
$("#types").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (b) setType(b.dataset.t);
});
let qt;
$("#q").addEventListener("input", e => {
  clearTimeout(qt);
  qt = setTimeout(() => { S.q = e.target.value.trim().toLowerCase(); S.shown = 200; render(); }, 450);
});
$("#sort").onchange = e => { S.sort = e.target.value; render(); };
$("#vt").onclick = () => {
  S.view = S.view === "grid" ? "list" : "grid";
  $("#main").classList.toggle("list", S.view === "list");
  $("#vt").textContent = S.view === "list" ? "▦ গ্রিড" : "☰ লিস্ট";
};

function sorted(items) {
  const [k, d] = S.sort.split("-");
  const m = d === "asc" ? 1 : -1;
  return [...items].sort((x, y) =>
    k === "name" ? m * x.name.localeCompare(y.name, "bn") :
    k === "size" ? m * (x.size - y.size) : m * (x.ts - y.ts));
}
function card(f, i) {
  const th = (f.kind === "image" || f.kind === "video")
    ? `<img loading="lazy" src="/api/thumb/${encodeURIComponent(f.chat)}/${f.id}" data-i="${ICON[f.kind]}" onerror="this.parentNode.textContent=this.dataset.i">`
    : ICON[f.kind];
  const where = f.chat_name ? " · " + esc(f.chat_name) : "";
  return `<div class="item" data-i="${i}"><div class="th">${th}</div><div class="meta">` +
         `<div class="nm" title="${esc(f.name)}">${esc(f.name)}</div>` +
         `<div class="sub">${fmtSize(f.size)} · ${fmtDate(f.ts)}${where}</div></div></div>`;
}
function visible() {
  const prefix = S.path ? S.path + "/" : "";
  const folders = new Map();   // নাম -> ভেতরের মোট ফাইল
  let files = [];
  for (const f of S.items) {
    if (trash.has(fkey(f)) !== (S.type === "trash")) continue;
    if (S.q && !(f.name + " " + (tags[fkey(f)] || "")).toLowerCase().includes(S.q)) continue;
    if (S.type === "trash" || (S.type.startsWith("tag:") && (tags[fkey(f)] || "").split(",").includes(S.type.slice(4)))) { files.push(f); continue; }
    if (S.type === "files" && !S.q) {
      if (f.path === S.path) files.push(f);
      else if (f.path.startsWith(prefix)) {
        const n = f.path.slice(prefix.length).split("/")[0];
        folders.set(n, (folders.get(n) || 0) + 1);
      }
    } else if (S.type === "files" ||
               (S.type === "fav" ? isFav(f) : S.type === "other" ? f.kind !== "image" && f.kind !== "video" : f.kind === S.type)) {
      files.push(f);
    }
  }
  if (S.type === "files" && !S.q)
    for (const p of load("td_dirs:" + S.chat, []))
      if (p.startsWith(prefix)) { const n = p.slice(prefix.length).split("/")[0]; if (!folders.has(n)) folders.set(n, 0); }
  return { folders: [...folders].sort((a, b) => a[0].localeCompare(b[0])), files };
}
function render() {
  const { folders, files } = visible();
  S.list = sorted(files);
  const parts = S.path ? S.path.split("/") : [];
  $("#crumbs").hidden = S.type !== "files" || !!S.q;
  $("#crumbs").innerHTML = ["🏠 হোম", ...parts].map((n, i) =>
    `<button class="chip" data-p="${esc(parts.slice(0, i).join("/"))}">${esc(n)}</button>`).join(" › ");
  $("#grid").innerHTML =
    folders.map(([n, c]) => `<div class="item" data-dir="${esc(n)}"><div class="th">📁</div><div class="meta">` +
      `<div class="nm">${esc(n)}</div><div class="sub">${c}টি ফাইল</div></div></div>`).join("") +
    S.list.slice(0, S.shown).map(card).join("");
  if (!S.busy) setStatus(folders.length || files.length ? `${S.items.length}টি ফাইল লোড হয়েছে` : "কোনো ফাইল পাওয়া যায়নি");
}
function go(path) { S.path = path; S.shown = 200; render(); $("#main").scrollTop = 0; }
$("#crumbs").addEventListener("click", e => {
  const b = e.target.closest("[data-p]");
  if (b) go(b.dataset.p);
});
$("#grid").addEventListener("click", e => {
  const c = e.target.closest(".item");
  if (!c) return;
  if (c.dataset.dir !== undefined) go(S.path ? S.path + "/" + c.dataset.dir : c.dataset.dir);
  else openAt(Number(c.dataset.i));
});

function setStatus(t) { $("#status").textContent = t; }

async function loadFiles() {
  const gen = ++S.gen;
  S.items = []; S.path = ""; S.shown = 200; S.busy = true;
  render();
  setStatus("লোড হচ্ছে…");
  let next = 0, done = false;
  try {
    while (!done) {
      const d = await api(`/api/files?chat=${encodeURIComponent(S.chat)}&limit=500&next=${next}`);
      if (gen !== S.gen) return;
      S.items.push(...d.items);
      next = d.next; done = d.done;
      render();
      if (!done) setStatus(`লোড হচ্ছে… ${S.items.length}টি ফাইল`);
    }
    S.busy = false;
    render();
  } catch (e) {
    if (gen !== S.gen) return;
    S.busy = false;
    if (e.status === 401) return showLogin();
    setStatus("ত্রুটি: " + e.message);
  }
}
function maybeMore() {
  if (S.shown >= S.list.length) return;
  const m = $("#main");
  if (m.scrollTop + m.clientHeight > m.scrollHeight - 400) { S.shown += 200; render(); }
}
$("#main").addEventListener("scroll", maybeMore);

/* ---------------------------------------------------------- preview */
function openAt(i) {
  const f = S.list[i];
  if (!f) return;
  S.cur = i;
  const u = `/api/file/${encodeURIComponent(f.chat)}/${f.id}`;
  $("#mt").textContent = f.name;
  $("#dl").href = u + "?dl=1";
  let h;
  if (f.kind === "image") h = `<img src="${u}" alt="">`;
  else if (f.kind === "video") h = `<video src="${u}" controls autoplay playsinline></video>`;
  else if (f.kind === "audio") h = `<audio src="${u}" controls autoplay></audio>`;
  else if (f.kind === "pdf") h = `<iframe src="${u}"></iframe>`;
  else h = `<div class="nofile">${ICON.file} ${esc(f.name)}<br>${fmtSize(f.size)}<br>এই ফাইলের প্রিভিউ নেই, উপরের ডাউনলোড চাপো।</div>`;
  $("#view").innerHTML = h;
  $("#modal").hidden = false;
}
function closeView() { $("#modal").hidden = true; $("#view").innerHTML = ""; }
$("#cx").onclick = closeView;
$("#prev").onclick = () => openAt(S.cur - 1);
$("#next").onclick = () => openAt(S.cur + 1);
addEventListener("keydown", e => {
  if ($("#modal").hidden) return;
  if (e.key === "Escape") closeView();
  if (e.key === "ArrowLeft") openAt(S.cur - 1);
  if (e.key === "ArrowRight") openAt(S.cur + 1);
});

/* ---------------------------------------------------------- boot */
async function boot() {
  try {
    const me = await api("/api/me");
    $("#who").textContent = me.name;
    showApp();
    try { await loadChats(); } catch (_) {}
    // "TeleDrive" নামের চ্যানেল থাকলে সেটাই প্রথমে খুলবে
    const td = S.chats.find(c => c.name.trim().toLowerCase() === "teledrive");
    if (td) { S.chat = String(td.id); S.chatName = td.name; markChat(); }
    $("#title").textContent = S.chatName;
    loadFiles();
  } catch (e) {
    showLogin();
  }
}
boot();

/* ---------------------------------------------------------- v5: অ্যাকশন ও থিম */
function load(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } }
function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }
var favs = new Set(load("td_fav", []));
var sel = new Set();
var trash = new Set(load("td_trash", []));
var tags = load("td_tags", {});
const fkey = f => S.chat + ":" + f.id;
function isFav(f) { return favs.has(fkey(f)); }
const fileUrl = f => `/api/file/${encodeURIComponent(f.chat)}/${f.id}`;

const baseCard = card;
card = (f, i) => baseCard(f, i).replace('class="item"', `class="item${sel.has(f.id) ? " sel" : ""}"`)
  .replace('<div class="th">', `<button class="more" aria-label="অপশন">⋮</button>${isFav(f) ? '<span class="star">⭐</span>' : ""}<div class="th">`);

function sheet(html) { $("#panel").innerHTML = html; $("#sheet").hidden = false; }
const closeSheet = () => ($("#sheet").hidden = true);
function menu(title, list) {
  sheet(`<h3>${esc(title)}</h3>` + list.map((x, i) => `<button class="row" data-x="${i}">${esc(x[0])}</button>`).join(""));
  $$("#panel .row").forEach(b => (b.onclick = () => { closeSheet(); list[b.dataset.x][1](); }));
}
$("#sheet").onclick = e => { if (e.target.id === "sheet") closeSheet(); };

async function act(op, files, value = "", revoke = false) {
  const ids = files.map(f => f.id), chat = S.chat;
  setStatus("কাজ চলছে…");
  try {
    for (let i = 0; i < ids.length; i += 100)
      await api("/api/action", { method: "POST", body: JSON.stringify({ chat, op, value, revoke, ids: ids.slice(i, i + 100) }) });
    if (op === "delete") S.items = S.items.filter(f => !ids.includes(f.id));
    if (op === "rename") files[0].name = value;
    if (op === "move") files.forEach(f => (f.path = value.trim().replace(/^\/+|\/+$/g, "")));
    sel.clear(); selbar(); render(); setStatus("✅ হয়ে গেছে");
  } catch (e) { alert(e.message); render(); }
}
function remove(files) {
  const n = files.length, type = S.chats.find(c => String(c.id) === S.chat)?.type;
  const go = (text, revoke) => { if (confirm(`${n}টি মেসেজ: ${text}\nফেরত আনা যাবে না।`)) act("delete", files, "", revoke); };
  if (S.chat === "me") menu("ডিলেট", [["🗑️ Saved Messages থেকে মুছো", () => go("Saved Messages থেকে মুছবে", true)]]);
  else if (type === "channel") menu("ডিলেট", [["🗑️ সবার জন্য মুছো", () => go("চ্যানেল/গ্রুপের সবার জন্য মুছবে", true)]]);
  else menu("কার জন্য মুছবে?", [["শুধু আমার জন্য", () => go("শুধু তোমার কাছ থেকে মুছবে", false)],
    ["সবার জন্য (অনুমতি থাকলে)", () => go("সবার জন্য মুছবে", true)]]);
}
function move(files) {
  const dirs = [...new Set(S.items.map(f => f.path))].filter(Boolean).sort();
  menu("কোন ফোল্ডারে?", [
    ["➕ নতুন ফোল্ডার", () => { const p = prompt("ফোল্ডারের পথ (যেমন Pictures/College)"); if (p) act("move", files, p); }],
    ["🏠 হোম", () => act("move", files, "")],
    ...dirs.map(d => ["📁 " + d, () => act("move", files, d)])]);
}
function forward(files) {
  menu("কোথায় পাঠাবে?", [["⭐ Saved Messages", () => act("forward", files, "me")],
    ...S.chats.map(c => [c.name, () => { if (confirm(c.name + " এ পাঠাবে?")) act("forward", files, String(c.id)); }])]);
}
function download(files) {
  files.forEach((f, i) => setTimeout(() => {
    const a = document.createElement("a"); a.href = fileUrl(f) + "?dl=1"; a.download = f.name;
    document.body.append(a); a.click(); a.remove();
  }, i * 800));
}
async function share(f) {
  if (!navigator.share || f.size > 50 * 1048576) return alert("সরাসরি শেয়ার করা যাচ্ছে না (সর্বোচ্চ 50 MB)। ডাউনলোড বা ফরওয়ার্ড করো।");
  sheet("<h3>ফাইল প্রস্তুত হচ্ছে…</h3>");
  try {
    const blob = await (await fetch(fileUrl(f))).blob();
    const data = { files: [new File([blob], f.name, { type: f.mime })] };
    if (!navigator.canShare(data)) throw new Error();
    menu(f.name, [["📤 এখন শেয়ার করো", () => navigator.share(data).catch(() => {})]]);
  } catch (_) { closeSheet(); alert("এই ফাইল শেয়ার করা যাচ্ছে না"); }
}
function toggleFav(files) {
  const all = files.every(isFav);
  files.forEach(f => favs[all ? "delete" : "add"](fkey(f)));
  save("td_fav", [...favs]); render();
}
function toggleSel(f) { sel.has(f.id) ? sel.delete(f.id) : sel.add(f.id); selbar(); render(); }
function selbar() {
  $("#selbar").hidden = !sel.size;
  $("#selbar").innerHTML = `<b>${sel.size}</b>` + [["all", "☑️"], ["dl", "⬇️"], ["mv", "📁"], ["fw", "↪️"], ["fv", "⭐"], ["rm", "🗑️"], ["x", "✕"]]
    .map(([k, v]) => `<button data-k="${k}">${v}</button>`).join("");
}
$("#selbar").onclick = e => {
  const k = e.target.dataset.k, files = S.items.filter(f => sel.has(f.id));
  if (!k) return;
  if (k === "all") { S.list.forEach(f => sel.add(f.id)); selbar(); render(); }
  if (k === "x") { sel.clear(); selbar(); render(); }
  ({ dl: download, mv: move, fw: forward, fv: toggleFav, rm: remove })[k]?.(files);
};
function options(i) {
  const f = S.list[i];
  menu(f.name, [
    ["👁️ খোলো", () => openAt(i)], ["⬇️ ডাউনলোড", () => download([f])], ["📤 শেয়ার", () => share(f)],
    ["↪️ ফরওয়ার্ড", () => forward([f])],
    ["✏️ নাম বদলাও", () => { const n = prompt("নতুন নাম", f.name); if (n && n !== f.name) act("rename", [f], n); }],
    ["📁 সরাও", () => move([f])], ["⭐ প্রিয় যোগ/বাদ", () => toggleFav([f])], ["☑️ বাছাই করো", () => toggleSel(f)],
    ["ℹ️ বিস্তারিত", () => alert(`নাম: ${f.name}\nফোল্ডার: ${f.path || "হোম"}\nসাইজ: ${fmtSize(f.size)}\nধরন: ${f.mime}\nতারিখ: ${fmtDate(f.ts)}`)],
    ["📝 ক্যাপশন লেখো", () => { const t = prompt("নতুন ক্যাপশন (আগেরটা বদলে যাবে)"); if (t !== null) act("caption", [f], t); }],
    ["🏷️ ট্যাগ / কালেকশন", () => { const t = prompt("ট্যাগ (কমা দিয়ে আলাদা)", tags[fkey(f)] || ""); if (t !== null) { tags[fkey(f)] = t.split(",").map(x => x.trim()).filter(Boolean).join(","); save("td_tags", tags); render(); } }],
    ["🔄 নতুন ফাইল দিয়ে বদলাও", () => replaceFile(f)],
    [trash.has(fkey(f)) ? "♻️ ফিরিয়ে আনো" : "🙈 Trash এ রাখো (Telegram এ থাকবে)", () => { trash.has(fkey(f)) ? trash.delete(fkey(f)) : trash.add(fkey(f)); save("td_trash", [...trash]); render(); }],
    ["🗑️ ডিলেট", () => remove([f])]]);
}
function intercept(e) {
  const c = e.target.closest("#grid .item[data-i]");
  if (!c || !(e.type === "contextmenu" || sel.size || e.target.closest(".more"))) return;
  e.preventDefault(); e.stopPropagation();
  const i = Number(c.dataset.i);
  sel.size ? toggleSel(S.list[i]) : options(i);
}
$("#main").addEventListener("click", intercept, true);
$("#main").addEventListener("contextmenu", intercept, true);
$("#chats").addEventListener("click", () => { sel.clear(); selbar(); });

const DEF = { theme: "dark", ac: "#7c5cff", size: 140, radius: 18, name: "TeleDrive Web SUDIPTO18" };
let T = { ...DEF, ...load("td_theme", {}) };
function applyTheme() {
  const r = document.documentElement;
  r.dataset.theme = T.theme;
  r.style.setProperty("--ac", T.ac);
  r.style.setProperty("--size", T.size + "px");
  r.style.setProperty("--r", T.radius + "px");
  $(".logo").textContent = "📂 " + T.name;
}
$("#custom").onclick = () => {
  sheet(`<h3>🎨 নিজের মতো সাজাও</h3>
    <label>থিম<select data-k="theme"><option value="dark">ডার্ক</option><option value="amoled">AMOLED কালো</option><option value="light">লাইট</option><option value="ocean">ওশান</option></select></label>
    <label>রং<input type="color" data-k="ac"></label>
    <label>কার্ডের সাইজ<input type="range" min="95" max="230" data-k="size"></label>
    <label>কোণার গোলভাব<input type="range" min="0" max="28" data-k="radius"></label>
    <label>অ্যাপের নাম<input data-k="name" maxlength="30"></label>
    <button class="row" id="reset">↺ আগের মতো করো</button>`);
  $$("#panel [data-k]").forEach(el => {
    el.value = T[el.dataset.k];
    el.oninput = () => { T[el.dataset.k] = el.value; save("td_theme", T); applyTheme(); };
  });
  $("#reset").onclick = () => { T = { ...DEF }; save("td_theme", T); applyTheme(); closeSheet(); };
};
applyTheme();

/* ---------------------------------------------------------- v6: আপলোড, রিসাইজ, প্রিভিউ */
function send(file, chat, path, label) {
  return new Promise((ok, fail) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/upload?${new URLSearchParams({ chat, path, name: file.name })}`);
    x.upload.onprogress = e => setStatus(`${label} ${Math.round(e.loaded / e.total * 100)}%${e.loaded === e.total ? " · Telegram এ যাচ্ছে…" : ""}`);
    x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch (_) {} x.status === 200 ? ok(d) : fail(new Error(d.detail || "আপলোড ব্যর্থ")); };
    x.onerror = () => fail(new Error("নেটওয়ার্ক সমস্যা"));
    x.send(file);
  });
}
async function uploadAll(files, chat, path) {
  const failed = [];
  for (const [i, file] of files.entries()) {
    try {
      const dir = (file.webkitRelativePath || "").split("/").slice(0, -1).join("/");
      const d = await send(file, chat, [path, dir].filter(Boolean).join("/"), `⬆️ ${i + 1}/${files.length} ${file.name}`);
      if (S.chat === chat) { S.items.unshift(d); render(); }
    } catch (e) { failed.push({ file, msg: e.message }); }
  }
  setStatus(`✅ ${files.length - failed.length}টি আপলোড হয়েছে`);
  if (failed.length) menu(`${failed.length}টি ব্যর্থ: ${failed[0].msg}`, [["🔁 আবার চেষ্টা", () => uploadAll(failed.map(f => f.file), chat, path)]]);
}
function confirmUpload(files) {
  const chat = S.chat, path = S.type === "files" ? S.path : "";
  if (files.length && confirm(`${files.length}টি ফাইল "${S.chatName}" › ${path || "হোম"} এ আপলোড করবে?`)) uploadAll(files, chat, path);
}
$("#up").onclick = () => $("#pick").click();
$("#pick").onchange = e => { confirmUpload([...e.target.files]); e.target.value = ""; };
$("#main").addEventListener("dragover", e => e.preventDefault());
$("#main").addEventListener("drop", e => { e.preventDefault(); confirmUpload([...e.dataTransfer.files]); });

function setWidth(w) {
  w = Math.min(460, Math.max(200, w));
  $("#side").style.width = w + "px"; save("td_side", w);
}
setWidth(load("td_side", 290));
$("#drag").onpointerdown = e => {
  const h = e.target; h.setPointerCapture(e.pointerId);
  h.onpointermove = ev => setWidth(ev.clientX);
  h.onpointerup = h.onpointercancel = () => (h.onpointermove = null);
};
$("#menu").onclick = () => innerWidth > 800 ? $("#app").classList.toggle("collapsed") : $("#side").classList.toggle("open");
const themeClick = $("#custom").onclick;
$("#custom").onclick = () => {
  themeClick();
  $("#panel").insertAdjacentHTML("beforeend", [[220, "কমপ্যাক্ট"], [290, "ব্যালান্সড"], [400, "বড়"]]
    .map(([w, n]) => `<button class="chip" data-w="${w}">সাইডবার: ${n}</button>`).join(" "));
  $$("#panel [data-w]").forEach(b => (b.onclick = () => setWidth(Number(b.dataset.w))));
};

const baseOpen = openAt;
openAt = i => {
  baseOpen(i);
  const img = $("#view img"), vid = $("#view video");
  let z = 1, r = 0;
  const draw = () => (img.style.transform = `scale(${z}) rotate(${r}deg)`);
  const tools = img ? [["➕", () => { z = Math.min(4, z + .5); draw(); }], ["➖", () => { z = Math.max(.5, z - .5); draw(); }], ["⟳", () => { r += 90; draw(); }]]
    : vid ? [0.5, 1, 1.5, 2].map(s => [s + "x", () => (vid.playbackRate = s)]) : [];
  $("#ptools").replaceChildren(...tools.map(([t, fn]) => Object.assign(document.createElement("button"), { textContent: t, onclick: fn })));
};

/* ---------------------------------------------------------- v7 */
function replaceFile(f) {
  const chat = S.chat, input = Object.assign(document.createElement("input"), { type: "file" });
  input.onchange = async () => {
    const file = input.files[0];
    if (!file || !confirm(`"${file.name}" আপলোড হবে। পুরনো ফাইল থাকবে।`)) return;
    try {
      const d = await send(file, chat, f.path, "⬆️ " + file.name);
      if (S.chat !== chat) return;
      S.items.unshift(d); render();
      menu("নতুনটা আপলোড হয়েছে। পুরনোটা?", [["রেখে দাও", () => {}], ["পুরনোটা মুছো…", () => remove([f])]]);
    } catch (e) { alert(e.message); }
  };
  input.click();
}
function dashboard() {
  const sum = a => fmtSize(a.reduce((n, f) => n + f.size, 0));
  const row = (n, a) => `<div class="row">${n}: <b>${a.length}</b>টি · ${sum(a)}</div>`;
  const kinds = { image: "ছবি", video: "ভিডিও", audio: "অডিও", pdf: "PDF", file: "অন্যান্য" };
  const big = [...S.items].sort((a, b) => b.size - a.size).slice(0, 5);
  sheet(`<h3>📊 ${esc(S.chatName)}${S.busy ? " (লোড চলছে, হিসাব অসম্পূর্ণ)" : ""}</h3>` + row("মোট", S.items) +
    Object.entries(kinds).map(([k, n]) => row(n, S.items.filter(f => f.kind === k))).join("") +
    `<div class="row">ফোল্ডার: <b>${new Set(S.items.map(f => f.path).filter(Boolean)).size}</b></div><h3>সবচেয়ে বড়</h3>` +
    big.map(f => `<div class="row">${esc(f.name)} · ${fmtSize(f.size)}</div>`).join(""));
}
async function globalSearch() {
  const q = prompt("সব চ্যাটে কী খুঁজবে?");
  if (!q) return;
  sheet("<h3>খোঁজা হচ্ছে…</h3>");
  try {
    const d = await api(`/api/files?chat=all&limit=100&q=${encodeURIComponent(q)}`);
    sheet(`<h3>${d.items.length}টি ফল (চাপলে ডাউনলোড)</h3>` + d.items.map(f =>
      `<a class="row" href="${fileUrl(f)}?dl=1">${esc(f.name)} <small>· ${esc(f.chat_name)}</small></a>`).join(""));
  } catch (e) { sheet(`<h3>${esc(e.message)}</h3>`); }
}
$("#more").onclick = () => {
  const names = [...new Set(Object.values(tags).flatMap(t => t.split(",")).filter(Boolean))];
  menu("আরও", [["📊 ড্যাশবোর্ড", dashboard], ["🔎 সব চ্যাটে খোঁজো", globalSearch], ["🗑️ Trash", () => setType("trash")],
    ...names.map(n => ["🏷️ " + n, () => setType("tag:" + n)])]);
};
const baseSelbar = selbar;
selbar = () => {
  baseSelbar();
  const b = Object.assign(document.createElement("button"), { textContent: "🗜️", title: "ZIP" });
  b.onclick = () => download2(`/api/zip?chat=${encodeURIComponent(S.chat)}&ids=${[...sel].slice(0, 100).join(",")}`);
  $("#selbar").append(b);
};
function download2(url) { setStatus("ZIP তৈরি হচ্ছে…"); location.href = url; }

const openV6 = openAt;
openAt = i => {
  openV6(i);
  const f = S.list[i], audio = $("#view audio");
  if (audio) audio.onended = () => { const n = S.list.findIndex((x, k) => k > i && x.kind === "audio"); if (n > 0) openAt(n); };
  if (f && f.size < 1048576 && /\.(txt|md|csv|json|log|js|py|html|css)$/i.test(f.name))
    fetch(fileUrl(f)).then(r => r.text()).then(t => {
      if (S.cur !== i || $("#modal").hidden) return;
      const pre = Object.assign(document.createElement("pre"), { textContent: t });
      $("#view").replaceChildren(pre);
    });
};

/* ---------------------------------------------------------- v8: অ্যানিমেশন */
let lastView = "", enterTimer;
const baseRender = render;
render = () => {
  baseRender();
  const view = [S.chat, S.type, S.path].join("|"), grid = $("#grid");
  [...grid.children].slice(0, 20).forEach((el, n) => el.style.setProperty("--n", n));
  if (view !== lastView && grid.children.length) {
    lastView = view; grid.classList.add("enter");
    clearTimeout(enterTimer); enterTimer = setTimeout(() => grid.classList.remove("enter"), 1200);
  }
};
const baseStatus = setStatus;
setStatus = t => { baseStatus(t); $("#status").classList.toggle("busy", t.includes("…")); };
document.addEventListener("pointerdown", e => {
  const b = e.target.closest("button:not(.more)");
  if (!b) return;
  const r = b.getBoundingClientRect(), s = document.createElement("span");
  s.className = "ripple"; s.style.left = e.clientX - r.left + "px"; s.style.top = e.clientY - r.top + "px";
  b.append(s); setTimeout(() => s.remove(), 600);
});
$("#grid").addEventListener("pointermove", e => {
  const c = e.target.closest(".item");
  if (!c || e.pointerType !== "mouse") return;
  const r = c.getBoundingClientRect();
  c.style.setProperty("--ry", ((e.clientX - r.left) / r.width - .5) * 10 + "deg");
  c.style.setProperty("--rx", (.5 - (e.clientY - r.top) / r.height) * 10 + "deg");
});

/* ---------------------------------------------------------- v9: ফোল্ডার ও ভাষা */
function newFolder() {
  const n = (prompt("নতুন ফোল্ডারের নাম") || "").trim().replace(/^\/+|\/+$/g, "");
  if (!n) return;
  const key = "td_dirs:" + S.chat, p = [S.path, n].filter(Boolean).join("/");
  save(key, [...new Set([...load(key, []), p])]);
  setType("files"); go(p);
}
function pickFolder() {
  const i = Object.assign(document.createElement("input"), { type: "file", multiple: true, webkitdirectory: true });
  i.onchange = () => confirmUpload([...i.files]);
  i.click();
}
$("#up").onclick = () => menu("যোগ করো", [["📄 ফাইল আপলোড", () => $("#pick").click()],
  ["🗂️ ফোল্ডার আপলোড", pickFolder], ["➕ নতুন ফোল্ডার", newFolder]]);

const lang = load("td_lang", "bn");
$("#lang").onclick = $("#lang2").onclick = () => { save("td_lang", lang === "bn" ? "en" : "bn"); location.reload(); };
if (lang === "en") {
  const EN = `এই অ্যাপটি তৈরি করেছেন=This app was created by|সুদিপ্ত কুমার সরকার=Sudipto Kumar Sarkar|পিটেক ১৮ তম ব্যাচ=PTEC, 18th Batch|ডেভেলপার সম্পর্কে জানুন=About the developer|টেক্সটাইল ইঞ্জিনিয়ারিং শিক্ষার্থী=Textile Engineering student|পাবনা টেক্সটাইল ইঞ্জিনিয়ারিং কলেজ=Pabna Textile Engineering College|ওয়েব ডেভেলপার=Web developer|লক্ষ্য: টেক্সটাইল ইঞ্জিনিয়ারিং ও ওয়েব ডেভেলপমেন্ট মিলিয়ে ক্যারিয়ার গড়া=Goal: a career combining Textile Engineering and web development|সংস্করণ=Version|Telegram এ রাখা সব ফাইল এক জায়গায় দেখো।=See all your Telegram files in one place.|থেকে পাওয়া API ID ও API Hash দিয়ে লগইন করো।=: log in with the API ID and API Hash from there.|ফোন নম্বর (দেশের কোডসহ)=Phone number (with country code)|কোড পাঠানো হচ্ছে… Telegram এ কোড এলে এখানে বসাও।=Sending code… enter it here when it arrives.|Telegram অ্যাপে (বা SMS এ) যাওয়া কোডটি দাও।=Enter the code sent to Telegram (or SMS).|কোড এসে থাকলে বসাও। না এলে নিচের ‘আবার শুরু করো’ চাপো।=Enter the code if it arrived, otherwise start again.|কোড পাঠাও=Send code|লগইন কোড=Login code|আবার শুরু করো=Start again|তোমার অ্যাকাউন্টে Two-step verification চালু আছে।=Two-step verification is on.|2FA পাসওয়ার্ড দাও=Enter your 2FA password|পাসওয়ার্ড=password|নিশ্চিত করো=Confirm|তোমার API Hash কোথাও সংরক্ষণ হয় না, শুধু এনক্রিপ্টেড কুকিতে থাকে।=Your API Hash is kept only in an encrypted cookie.|লগআউট করবে?=Log out?|লগআউট=Log out|লগইন করো=Please log in|লগইন=Log in|ফাইলের নাম খোঁজো…=Search files…|চ্যাট / চ্যানেল খোঁজো…=Search chats…|📢 চ্যানেল=📢 Channels|👥 গ্রুপ=👥 Groups|👤 চ্যাট=👤 Chats|গ্যালারি=Gallery|ভিডিও=Videos|অন্যান্য=Others|প্রিয় যোগ/বাদ=Toggle favorite|প্রিয়=Favorites|নতুন আগে=Newest|পুরনো আগে=Oldest|নাম A→Z=Name A→Z|নাম Z→A=Name Z→A|বড় ফাইল আগে=Largest|ছোট ফাইল আগে=Smallest|আরও=More|লিস্ট=List|গ্রিড=Grid|হোম=Home|টি ফাইল লোড হয়েছে= files loaded|কোনো ফাইল পাওয়া যায়নি=No files found|লোড হচ্ছে…=Loading…|কাজ চলছে…=Working…|হয়ে গেছে=Done|ত্রুটি=Error|খোলো=Open|ডাউনলোড চাপো।=press Download.|ডাউনলোড=Download|শেয়ার করো=Share|শেয়ার=Share|ফরওয়ার্ড=Forward|নাম বদলাও=Rename|নতুন নাম=New name|সরাও=Move|বাছাই করো=Select|বিস্তারিত=Details|ক্যাপশন লেখো=Edit caption|নতুন ক্যাপশন (আগেরটা বদলে যাবে)=New caption (replaces the old one)|ট্যাগ / কালেকশন=Tags / collection|ট্যাগ (কমা দিয়ে আলাদা)=Tags (comma separated)|নতুন ফাইল দিয়ে বদলাও=Replace with new file|ফিরিয়ে আনো=Restore|Trash এ রাখো (Telegram এ থাকবে)=Move to Trash (stays in Telegram)|ডিলেট=Delete|কোন ফোল্ডারে?=Which folder?|নতুন ফোল্ডারের নাম=New folder name|নতুন ফোল্ডার=New folder|ফোল্ডারের পথ (যেমন Pictures/College)=Folder path (e.g. Pictures/College)|কোথায় পাঠাবে?=Send where?| এ পাঠাবে?=: send there?|যোগ করো=Add|ফাইল আপলোড=Upload files|ফোল্ডার আপলোড=Upload folder|টি ফাইল Telegram=files Telegram|টি মেসেজ= message(s)|ফেরত আনা যাবে না।=This cannot be undone.|Saved Messages থেকে মুছবে=delete from Saved Messages|Saved Messages থেকে মুছো=Delete from Saved Messages|চ্যানেল/গ্রুপের সবার জন্য মুছবে=delete for everyone in the channel/group|সবার জন্য মুছো=Delete for everyone|কার জন্য মুছবে?=Delete for whom?|শুধু আমার জন্য=Only for me|শুধু তোমার কাছ থেকে মুছবে=delete only for you|সবার জন্য (অনুমতি থাকলে)=For everyone (if permitted)|সবার জন্য মুছবে=delete for everyone|টি ফাইল "=file(s) to "| এ আপলোড করবে?=: upload?|Telegram এ যাচ্ছে…=sending to Telegram…|টি আপলোড হয়েছে= uploaded|টি ব্যর্থ= failed|আবার চেষ্টা=Retry|আপলোড ব্যর্থ=Upload failed|আপলোড নেয়নি=rejected the upload|নেটওয়ার্ক সমস্যা=Network problem|ফাইল প্রস্তুত হচ্ছে…=Preparing file…|সরাসরি শেয়ার করা যাচ্ছে না (সর্বোচ্চ 50 MB)। ডাউনলোড বা ফরওয়ার্ড করো।=Direct sharing unavailable (max 50 MB). Download or forward.|এই ফাইল শেয়ার করা যাচ্ছে না=Cannot share this file|এই ফাইলের প্রিভিউ নেই, উপরের=No preview,|নিজের মতো সাজাও=Customize|থিম=Theme|ডার্ক=Dark|AMOLED কালো=AMOLED black|লাইট=Light|ওশান=Ocean|রং=Color|কার্ডের সাইজ=Card size|কোণার গোলভাব=Corner radius|অ্যাপের নাম=App name|আগের মতো করো=Reset|সাইডবার=Sidebar|কমপ্যাক্ট=Compact|ব্যালান্সড=Balanced|বড়=Large|ড্যাশবোর্ড=Dashboard|সব চ্যাটে খোঁজো=Search all chats|সব চ্যাটে কী খুঁজবে?=Search all chats for?|খোঁজা হচ্ছে…=Searching…|টি ফল (চাপলে ডাউনলোড)= results (tap to download)|লোড চলছে, হিসাব অসম্পূর্ণ=loading, incomplete|সবচেয়ে বড়=Largest files|মোট=Total|ছবি=Images|অডিও=Audio|ফোল্ডার=Folders|রেখে দাও=Keep it|পুরনোটা মুছো…=Delete the old one…|নতুনটা আপলোড হয়েছে। পুরনোটা?=Uploaded. The old one?|আপলোড হবে। পুরনো ফাইল থাকবে।=will upload. The old file stays.|ZIP তৈরি হচ্ছে…=Creating ZIP…|নাম:=Name:|সাইজ:=Size:|ধরন:=Type:|তারিখ:=Date:|টি ফাইল= files|টি= |ফাইল=File`
    .split("|").map(x => x.split("=")).sort((a, b) => b[0].length - a[0].length);
  const tr = s => /[\u0980-\u09FF]/.test(s) ? EN.reduce((t, [a, b]) => t.split(a).join(b), String(s)) : s;
  const walk = root => {
    const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = root.nodeType === 3 ? root : it.nextNode(); n; n = it.nextNode()) {
      if (n.parentElement?.closest(".nm,.chat,#mt,#title,#who,#lang,#lang2,pre,small,script")) continue;
      const t = tr(n.data); if (t !== n.data) n.data = t;
    }
    if (root.querySelectorAll) root.querySelectorAll("[placeholder],[title]").forEach(el =>
      ["placeholder", "title"].forEach(a => el.hasAttribute(a) && el.setAttribute(a, tr(el.getAttribute(a)))));
  };
  document.documentElement.lang = "en";
  walk(document.body);
  new MutationObserver(list => list.forEach(m => m.type === "characterData" ? walk(m.target) : m.addedNodes.forEach(walk)))
    .observe(document.body, { subtree: true, childList: true, characterData: true });
  for (const k of ["alert", "confirm", "prompt"]) { const f = window[k].bind(window); window[k] = (m, ...r) => f(tr(m), ...r); }
}

if (T.name === "TeleDrive") T.name = DEF.name;
applyTheme();
