"""
TeleDrive Web - backend (FastAPI + Telethon)

* ব্রাউজার থেকে api_id + api_hash + phone দিয়ে Telegram এ লগইন
* লগইনের পর Telegram session কুকিতে এনক্রিপ্ট করে রাখা হয় (server এ ডিস্কে কিছু সেভ হয় না)
* সব চ্যাটের ফাইল list / search / preview / download
"""
import asyncio
import base64
import hashlib
import json
import logging
import mimetypes
import os
import re
import secrets
import tempfile
import uuid
import zipfile
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

from cryptography.fernet import Fernet, InvalidToken
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask
from telethon import TelegramClient, errors
from telethon.sessions import StringSession
from telethon.tl.types import (
    InputMessagesFilterDocument,
    InputMessagesFilterMusic,
    InputMessagesFilterPhotos,
    InputMessagesFilterVideo,
)

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("teledrive")

# ---------------------------------------------------------------- config
SECRET = os.environ.get("SECRET_KEY")
if not SECRET:
    SECRET = secrets.token_urlsafe(32)
    log.warning("SECRET_KEY set kora nei: restart dile sobai logout hoye jabe. .env e SECRET_KEY dao.")
FERNET = Fernet(base64.urlsafe_b64encode(hashlib.sha256(SECRET.encode()).digest()))

ALLOWED = {
    int(x) for x in os.environ.get("ALLOWED_API_IDS", "").replace(" ", "").split(",") if x
}

COOKIE = "tdw"
PCOOKIE = "tdw_pending"
PAGE = 48
REQ = 512 * 1024
IDLE = 6 * 3600

FILTERS = {
    "image": InputMessagesFilterPhotos,
    "video": InputMessagesFilterVideo,
    "audio": InputMessagesFilterMusic,
    "doc": InputMessagesFilterDocument,
}

PENDING = {}  # pending login id -> {...}
PHONE_PENDING = {}  # ফোন (শুধু ডিজিট) -> pending login id
CLIENTS = {}  # sha256(cookie) -> {client, used, warm}
LOCK = asyncio.Lock()


def thash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def is_https(request: Request) -> bool:
    return request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"


# ---------------------------------------------------------------- lifecycle
async def reaper():
    while True:
        await asyncio.sleep(600)
        now = time.time()
        for k, e in list(CLIENTS.items()):
            if now - e["used"] > IDLE:
                CLIENTS.pop(k, None)
                try:
                    await e["client"].disconnect()
                except Exception:
                    pass
        for k, p in list(PENDING.items()):
            if now - p["created"] > 600:
                PENDING.pop(k, None)
                try:
                    await p["client"].disconnect()
                except Exception:
                    pass
        for ph, pid in list(PHONE_PENDING.items()):
            if pid not in PENDING:
                PHONE_PENDING.pop(ph, None)


@asynccontextmanager
async def lifespan(_):
    task = asyncio.create_task(reaper())
    yield
    task.cancel()
    for e in list(CLIENTS.values()):
        try:
            await e["client"].disconnect()
        except Exception:
            pass


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None)


HITS = {}  # IP -> লগইন চেষ্টার সময়


@app.middleware("http")
async def limit_login(request: Request, call_next):
    if request.url.path.startswith("/api/login/"):
        fwd = request.headers.get("x-forwarded-for", "")
        ip = fwd.split(",")[-1].strip() or (request.client.host if request.client else "")
        now = time.time()
        hits = [t for t in HITS.get(ip, []) if now - t < 600]
        if len(hits) >= 12:
            return JSONResponse({"detail": "অনেকবার চেষ্টা হয়েছে, ১০ মিনিট পরে আসো"}, status_code=429)
        HITS[ip] = hits + [now]
    return await call_next(request)


# ---------------------------------------------------------------- auth helpers
async def get_client(request: Request) -> TelegramClient:
    token = request.cookies.get(COOKIE)
    if not token:
        raise HTTPException(401, "লগইন করো")
    key = thash(token)
    async with LOCK:
        entry = CLIENTS.get(key)
        if entry is None:
            try:
                data = json.loads(FERNET.decrypt(token.encode()))
            except (InvalidToken, ValueError):
                raise HTTPException(401, "সেশন বাতিল, আবার লগইন করো")
            client = TelegramClient(StringSession(data["s"]), data["i"], data["h"])
            await client.connect()
            if not await client.is_user_authorized():
                await client.disconnect()
                raise HTTPException(401, "সেশন শেষ, আবার লগইন করো")
            entry = {"client": client, "used": time.time(), "warm": False}
            CLIENTS[key] = entry
        if not entry["warm"]:
            # নতুন client এর entity cache ভরতে (না হলে chat id দিয়ে খোঁজা যায় না)
            await entry["client"].get_dialogs(limit=500)
            entry["warm"] = True
        entry["used"] = time.time()
        return entry["client"]


async def resolve(client: TelegramClient, chat: str):
    if chat == "me":
        return "me"
    try:
        return await client.get_input_entity(int(chat))
    except (ValueError, TypeError):
        raise HTTPException(404, "চ্যাট পাওয়া যায়নি")


# ---------------------------------------------------------------- login
class SendCode(BaseModel):
    api_id: int
    api_hash: str
    phone: str


class Verify(BaseModel):
    code: str = ""
    password: str = ""
    phone: str = ""


def phone_key(phone: str) -> str:
    return re.sub(r"\D", "", phone or "")


@app.post("/api/login/send")
async def login_send(body: SendCode, request: Request):
    if ALLOWED and body.api_id not in ALLOWED:
        raise HTTPException(403, "এই api_id এই সার্ভারে অনুমোদিত নয়")
    api_hash = body.api_hash.strip()
    phone = body.phone.strip()
    client = TelegramClient(StringSession(), body.api_id, api_hash, device_model="TeleDrive Web")
    await client.connect()
    err, sent = None, None
    try:
        sent = await client.send_code_request(phone)
    except errors.ApiIdInvalidError:
        err = "api_id / api_hash ভুল"
    except errors.PhoneNumberInvalidError:
        err = "ফোন নম্বর ভুল (+8801... ফরম্যাটে দাও)"
    except errors.FloodWaitError as e:
        err = f"অনেকবার চেষ্টা হয়েছে, {e.seconds} সেকেন্ড পরে আবার চেষ্টা করো"
    except Exception as e:
        log.exception("send_code failed")
        err = str(e) or "কোড পাঠানো যায়নি"
    if err:
        await client.disconnect()
        raise HTTPException(400, err)

    # একই নম্বরে আগের অসমাপ্ত লগইন থাকলে বাতিল করো (পুরনো কোড এমনিই অকেজো)
    old = PENDING.pop(PHONE_PENDING.get(phone_key(phone), ""), None)
    if old:
        try:
            await old["client"].disconnect()
        except Exception:
            pass

    pid = secrets.token_urlsafe(24)
    PHONE_PENDING[phone_key(phone)] = pid
    PENDING[pid] = {
        "client": client,
        "api_id": body.api_id,
        "api_hash": api_hash,
        "phone": phone,
        "hash": sent.phone_code_hash,
        "created": time.time(),
        "need_pw": False,
    }
    resp = JSONResponse({"ok": True})
    resp.set_cookie(PCOOKIE, pid, httponly=True, samesite="strict", secure=is_https(request), max_age=600)
    return resp


@app.post("/api/login/verify")
async def login_verify(body: Verify, request: Request):
    pid = request.cookies.get(PCOOKIE) or ""
    p = PENDING.get(pid)
    if not p and body.phone:
        # কুকি না পৌঁছালে (যেমন ব্রাউজার ব্যাকগ্রাউন্ডে গেলে) ফোন নম্বর দিয়ে খোঁজা হয়
        pid = PHONE_PENDING.get(phone_key(body.phone), "")
        p = PENDING.get(pid)
    if not p:
        raise HTTPException(400, "লগইন সেশন শেষ হয়ে গেছে, আবার শুরু করো")
    client = p["client"]
    err = None
    try:
        if p["need_pw"]:
            if not body.password:
                raise ValueError("2FA পাসওয়ার্ড দাও")
            await client.sign_in(password=body.password)
        else:
            await client.sign_in(p["phone"], body.code.strip(), phone_code_hash=p["hash"])
    except errors.SessionPasswordNeededError:
        p["need_pw"] = True
        return {"need_password": True}
    except (errors.PhoneCodeInvalidError, errors.PhoneCodeEmptyError):
        err = "কোড ভুল হয়েছে"
    except errors.PhoneCodeExpiredError:
        err = "কোডের মেয়াদ শেষ, আবার শুরু করো"
    except errors.PasswordHashInvalidError:
        err = "2FA পাসওয়ার্ড ভুল"
    except errors.FloodWaitError as e:
        err = f"অনেকবার চেষ্টা হয়েছে, {e.seconds} সেকেন্ড পরে চেষ্টা করো"
    except ValueError as e:
        err = str(e)
    except Exception as e:
        log.exception("sign_in failed")
        err = str(e) or "লগইন ব্যর্থ"
    if err:
        raise HTTPException(400, err)

    payload = {"i": p["api_id"], "h": p["api_hash"], "s": client.session.save()}
    token = FERNET.encrypt(json.dumps(payload).encode()).decode()
    CLIENTS[thash(token)] = {"client": client, "used": time.time(), "warm": False}
    PENDING.pop(pid, None)
    PHONE_PENDING.pop(phone_key(p["phone"]), None)

    resp = JSONResponse({"ok": True})
    resp.set_cookie(COOKIE, token, httponly=True, samesite="strict", secure=is_https(request), max_age=30 * 86400)
    resp.delete_cookie(PCOOKIE)
    return resp


@app.post("/api/logout")
async def logout(request: Request):
    token = request.cookies.get(COOKIE)
    try:
        client = await get_client(request)
        CLIENTS.pop(thash(token), None)
        await client.log_out()  # Telegram এর Active Sessions থেকেও এই session মুছে যায়
    except Exception:
        pass
    resp = JSONResponse({"ok": True})
    resp.delete_cookie(COOKIE)
    return resp


# ---------------------------------------------------------------- data
@app.get("/api/me")
async def me(request: Request):
    c = await get_client(request)
    u = await c.get_me()
    name = " ".join(x for x in [u.first_name, u.last_name] if x) or u.username or "User"
    return {"name": name, "username": u.username, "id": u.id}


@app.get("/api/chats")
async def chats(request: Request):
    c = await get_client(request)
    my = await c.get_me()
    out = []
    async for d in c.iter_dialogs(limit=500):
        if d.id == my.id:
            continue
        if d.is_group:
            t = "group"
        elif d.is_channel:
            t = "channel"
        else:
            t = "user"
        out.append({"id": d.id, "name": d.name or "(নামহীন)", "type": t})
    return out


def kind_of(mime: str, name: str) -> str:
    mime = mime or ""
    if mime.startswith("image/"):
        return "image"
    if mime.startswith("video/"):
        return "video"
    if mime.startswith("audio/"):
        return "audio"
    if mime == "application/pdf" or name.lower().endswith(".pdf"):
        return "pdf"
    return "file"


def td_meta(m) -> dict:
    """ক্যাপশনের td1:{...} মেটাডেটা পড়ে"""
    text = (m.message or "").strip()
    if not text.startswith("td1:"):
        return {}
    try:
        d = json.loads(text[4:])
        return d if isinstance(d, dict) else {}
    except ValueError:
        return {}


def describe(m):
    f = m.file
    td = td_meta(m)
    name = str(td.get("n") or f.name or f"{m.id}{f.ext or ''}")
    mime = str(td.get("m") or f.mime_type or ("image/jpeg" if m.photo else ""))
    return {
        "id": m.id,
        "name": name,
        "path": str(td.get("p") or "").strip("/"),
        "size": f.size or 0,
        "mime": mime,
        "kind": kind_of(mime, name),
        "ts": int(m.date.timestamp()),
    }


@app.get("/api/files")
async def files(
    request: Request,
    chat: str = "me",
    ftype: str = Query("all", alias="type"),
    q: str = "",
    next: int = 0,
    limit: int = Query(PAGE, ge=1, le=500),
):
    c = await get_client(request)
    flt = FILTERS.get(ftype)
    kw = {}
    if chat == "all":
        ent = None  # global search
        if not flt and not q:
            flt = InputMessagesFilterDocument
        if next:
            kw["offset_date"] = datetime.fromtimestamp(next, tz=timezone.utc)
    else:
        ent = await resolve(c, chat)
        if next:
            kw["offset_id"] = next

    items, last, done = [], next, True
    async for m in c.iter_messages(ent, search=q or None, filter=flt, **kw):
        last = int(m.date.timestamp()) if chat == "all" else m.id
        if not (m.photo or m.document):
            continue
        d = describe(m)
        if chat == "all":
            d["chat"] = str(m.chat_id)
            ch = getattr(m, "chat", None)
            d["chat_name"] = getattr(ch, "title", None) or getattr(ch, "first_name", None) or ""
        else:
            d["chat"] = chat
        items.append(d)
        if len(items) >= limit:
            done = False
            break
    return {"items": items, "next": last, "done": done}


async def load_msg(request: Request, chat: str, mid: int):
    c = await get_client(request)
    ent = await resolve(c, chat)
    m = await c.get_messages(ent, ids=mid)
    if not m or not (m.photo or m.document):
        raise HTTPException(404, "ফাইল পাওয়া যায়নি")
    return c, m


@app.get("/api/thumb/{chat}/{mid}")
async def thumb(request: Request, chat: str, mid: int):
    c, m = await load_msg(request, chat, mid)
    try:
        data = await c.download_media(m, bytes, thumb=-1)
    except Exception:
        data = None
    if not data:
        raise HTTPException(404, "thumbnail নেই")
    from fastapi import Response

    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


class Action(BaseModel):
    chat: str
    ids: list[int]
    op: str
    value: str = ""
    revoke: bool = False


@app.post("/api/action")
async def action(body: Action, request: Request):
    c = await get_client(request)
    ent = await resolve(c, body.chat)
    ids = body.ids[:100]
    if not ids:
        raise HTTPException(400, "কোনো ফাইল বাছা হয়নি")
    try:
        if body.op == "delete":
            await c.delete_messages(ent, ids, revoke=body.revoke)
        elif body.op == "forward":
            await c.forward_messages(await resolve(c, body.value), ids, ent)
        elif body.op == "caption":
            msg = await c.get_messages(ent, ids=ids[0])
            if not msg:
                raise HTTPException(404, "মেসেজ পাওয়া যায়নি")
            if td_meta(msg):
                raise HTTPException(400, "এটি TeleDrive ফাইল, ক্যাপশন বদলালে ফোল্ডার তথ্য হারাবে")
            await c.edit_message(ent, msg.id, body.value[:1024], parse_mode=None)
        elif body.op in ("rename", "move"):
            key = "n" if body.op == "rename" else "p"
            value = body.value.strip().strip("/")
            if key == "n" and not value:
                raise HTTPException(400, "নাম খালি রাখা যাবে না")
            for m in await c.get_messages(ent, ids=ids):
                if not m or not m.file:
                    continue
                td = td_meta(m)
                if m.message and not td:
                    raise HTTPException(400, "এই ফাইলে অন্য ক্যাপশন আছে, তাই বদলানো হয়নি")
                td[key] = value
                text = "td1:" + json.dumps(td, ensure_ascii=False, separators=(",", ":"))
                await c.edit_message(ent, m.id, text, parse_mode=None)
        else:
            raise HTTPException(400, "অজানা কাজ")
    except errors.RPCError as e:
        raise HTTPException(400, f"Telegram অনুমতি দেয়নি: {e}")
    return {"ok": True}


MAX_UPLOAD = int(os.environ.get("MAX_UPLOAD_MB", "200")) * 1024 * 1024


@app.post("/api/upload")
async def upload(request: Request, chat: str, name: str, path: str = ""):
    c = await get_client(request)
    ent = await resolve(c, chat)
    name = re.sub(r'[\\/\x00-\x1f]', "_", name).strip(". ")[:150] or "file"
    with tempfile.TemporaryDirectory() as tmp:
        target = os.path.join(tmp, name)
        size, sha = 0, hashlib.sha256()
        with open(target, "wb") as out:
            async for chunk in request.stream():
                size += len(chunk)
                if size > MAX_UPLOAD:
                    raise HTTPException(413, f"ফাইল {MAX_UPLOAD // 1048576} MB এর বেশি")
                sha.update(chunk)
                out.write(chunk)
        if not size:
            raise HTTPException(400, "খালি ফাইল")
        now = int(time.time() * 1000)
        mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
        td = {"id": str(uuid.uuid4()), "n": name, "p": path.strip("/")[:300], "m": mime,
              "s": size, "h": sha.hexdigest(), "ct": now, "mt": now}
        text = "td1:" + json.dumps(td, ensure_ascii=False, separators=(",", ":"))
        try:
            msg = await c.send_file(ent, target, caption=text, force_document=True, parse_mode=None)
        except errors.RPCError as e:
            raise HTTPException(400, f"Telegram আপলোড নেয়নি: {e}")
    d = describe(msg)
    d["chat"] = chat
    return d


@app.get("/api/zip")
async def zip_files(request: Request, chat: str, ids: str):
    c = await get_client(request)
    ent = await resolve(c, chat)
    try:
        wanted = [int(x) for x in ids.split(",")][:100]
    except ValueError:
        raise HTTPException(400, "id ভুল")
    msgs = [m for m in await c.get_messages(ent, ids=wanted) if m and m.file]
    if not msgs or sum(m.file.size or 0 for m in msgs) > MAX_UPLOAD:
        raise HTTPException(413, "ZIP এর জন্য ফাইল নেই বা মোট সাইজ বেশি")
    tmp = tempfile.TemporaryDirectory()
    target = os.path.join(tmp.name, "teledrive.zip")
    with zipfile.ZipFile(target, "w") as z:
        for m in msgs:
            part = await c.download_media(m, file=os.path.join(tmp.name, f"part{m.id}"))
            z.write(part, f"{m.id}_{os.path.basename(describe(m)['name'])}")
            os.remove(part)
    return FileResponse(target, filename="teledrive.zip", background=BackgroundTask(tmp.cleanup))


SAFE_INLINE = ("image/", "video/", "audio/", "application/pdf")


@app.get("/api/file/{chat}/{mid}")
async def file(request: Request, chat: str, mid: int, dl: int = 0):
    c, m = await load_msg(request, chat, mid)
    d = describe(m)
    mime = d["mime"] or "application/octet-stream"
    size = d["size"]
    is_photo = bool(m.photo)

    start, end = 0, max(size - 1, 0)
    rng = request.headers.get("range")
    status = 200
    if rng and not is_photo and size:
        try:
            a, _, b = rng.replace("bytes=", "").partition("-")
            if a:
                start = int(a)
                if b:
                    end = min(int(b), size - 1)
            elif b:
                start = max(size - int(b), 0)
            if start > end:
                raise ValueError
            status = 206
        except ValueError:
            raise HTTPException(416, "Range ভুল")

    inline = (not dl) and mime.startswith(SAFE_INLINE) and mime != "image/svg+xml"
    headers = {
        "Accept-Ranges": "none" if is_photo else "bytes",
        "Content-Disposition": f"{'inline' if inline else 'attachment'}; filename*=UTF-8''{quote(d['name'])}",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
        "Cache-Control": "private, max-age=3600",
    }
    if not is_photo and size:
        headers["Content-Length"] = str(end - start + 1)
    if status == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"

    aligned = start - (start % REQ)

    async def gen():
        skip = start - aligned
        remaining = (end - start + 1) if not is_photo else None
        async for chunk in c.iter_download(m.media, offset=aligned, request_size=REQ):
            if skip:
                if len(chunk) <= skip:
                    skip -= len(chunk)
                    continue
                chunk = chunk[skip:]
                skip = 0
            if remaining is not None:
                if len(chunk) > remaining:
                    chunk = chunk[:remaining]
                remaining -= len(chunk)
            yield chunk
            if remaining is not None and remaining <= 0:
                break

    return StreamingResponse(gen(), status_code=status, media_type=mime, headers=headers)


@app.get("/api/health")
async def health():
    return {"ok": True}


# ---------------------------------------------------------------- frontend
HERE = Path(__file__).resolve().parent


def _static(name: str, media: str):
    async def handler():
        return FileResponse(HERE / name, media_type=media, headers={"Cache-Control": "no-store"})

    return handler


# শুধু এই ৩টি ফাইল পাবলিক, main.py ইত্যাদি সার্ভ হয় না
app.add_api_route("/", _static("index.html", "text/html; charset=utf-8"), include_in_schema=False)
app.add_api_route("/style.css", _static("style.css", "text/css; charset=utf-8"), include_in_schema=False)
app.add_api_route("/app.js", _static("app.js", "application/javascript; charset=utf-8"), include_in_schema=False)
