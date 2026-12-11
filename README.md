# 📂 TeleDrive Web

Telegram এ রাখা ফাইল (Saved Messages, চ্যানেল, গ্রুপ, চ্যাট) ওয়েবসাইটে দেখো, খোঁজো, প্রিভিউ করো ও ডাউনলোড করো।
ওয়েবসাইটেই **API ID + API Hash + ফোন নম্বর** দিয়ে লগইন করা যায়।

ফাইল তালিকা (সবগুলো একই ফোল্ডারে):
`main.py` (backend), `index.html` + `style.css` + `app.js` (frontend), `requirements.txt`, `Dockerfile`, `render.yaml`

## লোকালে চালানো
```bash
pip install -r requirements.txt
export SECRET_KEY="একটা-লম্বা-random-লেখা"
export ALLOWED_API_IDS="তোমার_api_id"
uvicorn main:app --host 127.0.0.1 --port 8000
```
তারপর `http://127.0.0.1:8000` খোলো। (Windows এ `export` এর বদলে `set`)

## GitHub এ আপলোড
1. github.com/new এ Private repo বানাও।
2. **uploading an existing file** চেপে সব ফাইল টেনে ছাড়ো, তারপর **Commit changes**।

## Render এ চালু করা
1. render.com এ GitHub দিয়ে লগইন করো।
2. **New → Blueprint** চেপে repo বেছে নাও। `render.yaml` দেখে সব সেটআপ হবে।
3. `ALLOWED_API_IDS` এ তোমার api_id দাও (`SECRET_KEY` নিজে তৈরি হয়)।
4. Deploy শেষে পাওয়া `https://...onrender.com` লিংক খুলে লগইন করো।

## নিরাপত্তা
- API Hash কোথাও সংরক্ষণ হয় না, `SECRET_KEY` দিয়ে এনক্রিপ্ট হয়ে শুধু তোমার ব্রাউজারের HttpOnly কুকিতে থাকে।
- API Hash কখনো কোডে বা GitHub এ লিখবে না। `.env` ও `*.session` `.gitignore` এ বাদ আছে।
- লগআউট চাপলে Telegram এর Active Sessions থেকেও এই session মুছে যায়।
- সবসময় HTTPS ব্যবহার করবে এবং একটাই worker চালাবে।
