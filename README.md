# Haadi Traders — Machinery Portal (standalone)

A fully functional machinery portal Haad can run and update **without Muse**:
customers browse/search/filter machines and enquire on WhatsApp; Haad and the
admin log in on the same website to add/edit/delete listings and upload
photos/videos.

Free hosting: **Render** (web service, free plan) + **Neon** (Postgres, free plan).

---

## What you need (all free, no credit card)

1. A **Neon** account — the database (machines, users, photos).
2. A **Render** account — runs the website.
3. A **GitHub** account — Render deploys the code from GitHub.
   (Alternative if GitHub is a barrier: see the bottom of this file.)

Use the business email **haaditraders26@gmail.com** for all three so
everything stays under Haadi Traders ownership.

---

## Step 1 — Create the Neon database (5 minutes)

1. Go to https://neon.tech and sign up (use "Continue with Google" with
   haaditraders26@gmail.com).
2. Create a new project, name it `haadi-traders`. Pick the region closest to
   Pakistan (e.g. AWS Asia Pacific / Singapore if offered).
3. On the project dashboard, find **Connection string** and copy it. It looks
   like:
   `postgresql://user:password@ep-xxxx.aws.neon.tech/dbname?sslmode=require`
4. Keep this string private — it is the database password. You will paste it
   into Render in Step 3. Never share it on WhatsApp or commit it to GitHub.

## Step 2 — Put the code on GitHub (5 minutes)

1. Go to https://github.com and sign up with haaditraders26@gmail.com.
2. Create a new repository named `haadi-traders-machinery-portal`
   (Private is fine).
3. Upload all files from this folder (server.js, package.json, render.yaml,
   public/index.html, README.md, .env.example) using
   "Add file → Upload files" in the browser — no software to install.
   Do **not** upload `node_modules` or `data.json` if present.

## Step 3 — Deploy on Render (5 minutes)

**Option A — Blueprint (easiest):**
1. Go to https://render.com and sign up with haaditraders26@gmail.com
   (or "Continue with GitHub").
2. Click **New → Blueprint**, connect GitHub, choose the
   `haadi-traders-machinery-portal` repository.
3. Render reads `render.yaml` and asks for the environment variables.
   Fill them in:
   - `DATABASE_URL` — the Neon connection string from Step 1
   - `ADMIN_USERNAME` — e.g. `admin`
   - `ADMIN_PASSWORD` — a strong password only the admin knows
   - `HAAD_USERNAME` — e.g. `haad`
   - `HAAD_PASSWORD` — Haad's starting password
   - `SEED_SAMPLES` — leave `true` (loads 6 SAMPLE listings first time)
4. Click **Apply / Deploy**. First deploy takes a few minutes.
5. Your portal link will be like
   `https://haadi-traders-machinery.onrender.com` — this works from anywhere,
   no Muse, no login needed for customers.

**Option B — Manual web service:**
1. Render → **New → Web Service** → connect the GitHub repo.
2. Runtime: Node. Build command: `npm install`. Start command: `npm start`.
   Plan: **Free**.
3. Under **Environment**, add the same variables listed above.
4. Deploy.

## Step 4 — First login

1. Open your Render link, click **Admin Login** (top right).
2. Log in as Haad (or admin) with the username/password from Step 3.
3. You will see the 6 SAMPLE listings. Click **Remove all samples** when real
   machines are ready, or keep them while testing.
4. **Change your password** straight away: "Change my password" button.
   The admin can also reset Haad's password from the admin login.
5. Note: users are only created on first startup from the env vars. Changing
   `HAAD_PASSWORD` in Render later does **not** change the existing password —
   use "Change my password" / admin reset instead.

## How Haad updates listings (day to day)

- **Add machine:** Login → "+ Add Machine" → fill title/brand/model/price →
  Save → upload photos/videos in the same window. A machine code
  (e.g. HT-EX-002) is generated automatically.
- **Edit / mark sold / reserved / draft:** Edit button on the card, or
  "Mark sold" for a quick change. Draft = hidden from customers.
- **Hide price:** untick "Show price publicly" — customers see
  "Call for price · قیمت کے لیے کال کریں".
- **Photos/videos:** photos up to 5MB, videos up to 25MB each. For long
  videos, upload to YouTube and put the link in the description.
- **Enquiries:** each card shows how many WhatsApp/call taps it received
  (visible only when logged in). WhatsApp messages include the machine code.
- **Sell your machine:** customers tap the yellow button and WhatsApp Haad.

## Free-tier limits (honest notes)

- **Render free** web services **sleep after ~15 minutes** without visitors.
  The first visitor after sleep waits ~50 seconds while it wakes up; after
  that it is fast. This is the main free-tier trade-off. Upgrading later
  (or buying haaditraders.pk + paid hosting) removes the sleep.
- **Neon free** gives ~0.5GB storage. Photos/videos are stored in the
  database, so keep photos compressed (phone photos are usually 2–4MB;
  ~100+ photos fit). Delete sold-machine media to save space.
- Free subdomains: `*.onrender.com`. When haaditraders.pk is bought, the
  custom domain can be attached in Render settings (machinery.haaditraders.pk).

## Backup note

Neon keeps automatic point-in-time backups on the free plan for a limited
window. For extra safety, occasionally export the database from the Neon
console (Tables → export) or keep a copy of machine photos in Google Drive.
If the Render service is ever deleted, redeploying from GitHub with the same
`DATABASE_URL` brings everything back — data lives in Neon, not Render.

## Alternative if GitHub is a barrier

- Ask Muse/your developer to create the GitHub repo and push the code once;
  after that, Haad never needs GitHub for daily listing updates — only the
  website login.
- Or deploy the same code on any Node host (Railway, Fly.io, a VPS, or the
  future WebSouls hosting) with the same environment variables and Neon
  `DATABASE_URL`. The app is plain Node.js + Postgres, no build step.

## Local development (optional)

```
npm install
ADMIN_USERNAME=admin ADMIN_PASSWORD=test-admin-pass HAAD_USERNAME=haad HAAD_PASSWORD=test-haad-pass SEED_SAMPLES=true npm start
# open http://localhost:3000
```
Without `DATABASE_URL` it uses a local `data.json` file — development only,
never for production (Render's disk is wiped on restart).
