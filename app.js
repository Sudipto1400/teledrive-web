"use strict";
const VERSION = "v3";
window.addEventListener("DOMContentLoaded", () => { const v = document.getElementById("ver"); if (v) v.textContent = "সংস্করণ " + VERSION; });
const $ = (s, e = document) => e.querySelector(s);
const $$ = (s, e = document) => [...e.querySelectorAll(s)];
const ICON = { image: "🖼️", video: "🎬", audio: "🎵", pdf: "📕", file: "📄" };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtSize = n => { const u = ["B", "KB", "MB", "GB"]; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return n.toFixed(i ? 1 : 0) + " " + u[i]; };
const fmtDate = ts => new Date(ts * 1000).toLocaleDateString("en-GB");

const S = {
  chat: "me", chatName: "Saved Messages", type: "all", q: "",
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
  let h = `<button class="chat" data-id="me" data-name="Saved Messages">⭐ Saved Messages</button>` +
          `<button class="chat" data-id="all" data-name="সব চ্যাট (গ্লোবাল)">🗂️ সব চ্যাট (গ্লোবাল)</button>`;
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
  if (S.chat === "all" && S.type === "all") setType("doc", false);
  $("#title").textContent = S.chatName;
  $("#side").classList.remove("open");
  markChat();
  loadFiles(true);
});
$("#chatq").addEventListener("input", renderChats);
$("#menu").onclick = () => $("#side").classList.toggle("open");

/* ---------------------------------------------------------- files */
function setType(t, reload = true) {
  S.type = t;
  $$("#types .chip").forEach(x => x.classList.toggle("on", x.dataset.t === t));
  if (reload) loadFiles(true);
}
$("#types").addEventListener("click", e => {
  const b = e.target.closest(".chip");
  if (b) setType(b.dataset.t);
});
let qt;
$("#q").addEventListener("input", e => {
  clearTimeout(qt);
  qt = setTimeout(() => { S.q = e.target.value.trim(); loadFiles(true); }, 450);
});
$("#sort").onchange = e => { S.sort = e.target.value; render(); };
$("#vt").onclick = () => {
  S.view = S.view === "grid" ? "list" : "grid";
  $("#main").classList.toggle("list", S.view === "list");
  $("#vt").textContent = S.view === "list" ? "▦ গ্রিড" : "☰ লিস্ট";
};

function sorted() {
  const [k, d] = S.sort.split("-");
  const m = d === "asc" ? 1 : -1;
  return [...S.items].sort((x, y) =>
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
function render() {
  S.list = sorted();
  $("#grid").innerHTML = S.list.map(card).join("");
}
$("#grid").addEventListener("click", e => {
  const c = e.target.closest(".item");
  if (c) openAt(Number(c.dataset.i));
});

function setStatus(t) { $("#status").textContent = t; }

async function loadFiles(reset) {
  if (reset) {
    S.gen++; S.items = []; S.seen = new Set(); S.next = 0; S.done = false; S.busy = false;
    render();
  }
  if (S.busy || S.done) return;
  S.busy = true;
  const gen = S.gen;
  setStatus("লোড হচ্ছে…");
  try {
    const d = await api(`/api/files?chat=${encodeURIComponent(S.chat)}&type=${S.type}&q=${encodeURIComponent(S.q)}&next=${S.next}`);
    if (gen !== S.gen) return;
    for (const f of d.items) {
      const k = f.chat + ":" + f.id;
      if (!S.seen.has(k)) { S.seen.add(k); S.items.push(f); }
    }
    S.next = d.next; S.done = d.done;
    render();
    setStatus(S.items.length ? `${S.items.length}টি ফাইল${S.done ? "" : " (আরও লোড হবে…)"}` : "কোনো ফাইল পাওয়া যায়নি");
  } catch (e) {
    if (gen !== S.gen) return;
    if (e.status === 401) return showLogin();
    setStatus("ত্রুটি: " + e.message);
    S.done = true;
  } finally {
    if (gen === S.gen) S.busy = false;
  }
  maybeMore();
}
function maybeMore() {
  if (S.done || S.busy) return;
  const r = $("#status").getBoundingClientRect();
  if (r.top < innerHeight + 300) loadFiles(false);
}
$("#main").addEventListener("scroll", maybeMore);
addEventListener("resize", maybeMore);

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
    loadFiles(true);
  } catch (e) {
    showLogin();
  }
}
boot();
