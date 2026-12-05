# CDS Pass

A web app that ends the queue for numbers at NYSC CDS.

- Corps members **scan in at the door** and get their number in arrival order.
- Excos **call batches** (priority first, then 1–20, 21–40 …) and phones buzz.
- At the thumbprint table the exco scans the member's tag: **green** = their turn, **red** = wait.
- **Dues**: pay online through Paystack, or the treasurer records cash and the member confirms it.
- The LGI's official thumbprint is unchanged. CDS Pass only fixes the queue around it.

> Independent tool for CDS groups. Not affiliated with NYSC. Don't use the NYSC logo.

## How it fits together

| Part | Where it runs | Folder |
|---|---|---|
| Website (React, installable app) | Firebase Hosting | `web/` |
| API server (Express): all anti-cheat rules, dues, Paystack | **Render** (free tier) | `server/` |
| Live app data, logins, profile photos, push delivery | Firebase (Firestore, Auth, Storage, Cloud Messaging) | `firestore.rules`, `storage.rules` |
| Non-live exco activity history | MongoDB Atlas via the API server (with Firestore fallback) | `server/src/mongo.ts` |
| Backup copy for the admin pages when Firestore hits its daily limit | MongoDB Atlas (`fs_docs`, `fs_pending`, `fs_state`) | `server/src/dbMode.ts` |

The old `functions/` folder is no longer used; the same code now lives in `server/src/handlers.ts`.
You can delete `functions/` when you like.

---

## Run it on your PC (development)

You need: Node 20+, Java 21 (for the emulators), `npm install -g firebase-tools`.

**First time only**
```powershell
cd C:\Projects\cds-pass\server
npm install
cd ..\web
npm install
```
For safe testing, `web\.env` must have `VITE_USE_EMULATORS=true`: `npm run dev` then uses the emulators and the
server on `http://localhost:8787` (no real data, no real money). Without it, `npm run dev` talks to the **live**
Firebase and Render server. `npm run build` always uses the live settings in `web/src/lib/appConfig.ts`.

**Every time: three terminals**
```powershell
# 1: Firebase emulators (database, logins, photos)
cd C:\Projects\cds-pass
firebase emulators:start --project demo-cds-pass

# 2: API server
cd C:\Projects\cds-pass\server
npm run dev

# 3: website
cd C:\Projects\cds-pass\web
npm run dev
```
Open <http://localhost:5173>. The emulator dashboard is <http://127.0.0.1:4000>.
Stopping the emulators wipes all test data, so sign up again after each restart.

**Online dues locally:** create `server\keys.env` containing `PAYSTACK_SECRET_KEY=sk_test_...`
(Paystack dashboard → Settings → API Keys & Webhooks), then use `npm run dev:keys` instead of `npm run dev`.

Push notifications don't work on the emulators (they need the real Firebase project). While the app is open,
the phone still buzzes and shows "It's your turn!" when the batch is called.

---

## Go live

### 1. Firebase project (console.firebase.google.com)
1. Create a project (its ID becomes the link: `your-id.web.app`).
2. **Authentication → Email/Password → Enable.**
3. **Firestore Database → Create** (location `europe-west1`, production mode).
4. **Storage → Get started.** New projects need the **Blaze** plan for Storage (free allowance still applies;
   set a $5 budget alert). No card? Ask for photos to be moved to Cloudinary instead.
5. **Project settings → Your apps → Web `</>`** → update the public Firebase settings in `web/src/lib/appConfig.ts`.
6. **Project settings → Cloud Messaging → Web Push certificates → Generate key pair** → `VITE_FB_VAPID_KEY`.
7. **Project settings → Service accounts → Generate new private key** → downloads a JSON file. Keep it secret.

### 2. API server on Render (render.com, free)
1. Put this project on GitHub (private repo).
2. Render → **New → Blueprint** → pick the repo. It reads `render.yaml` and creates `cds-pass-api`.
3. Fill in the environment variables Render asks for:
   - `FIREBASE_SERVICE_ACCOUNT`: paste the whole JSON file from step 1.7
   - `FIREBASE_STORAGE_BUCKET`: e.g. `your-id.firebasestorage.app`
   - `CORS_ORIGINS`: `https://cdspass.name.ng` (add any other live frontend domains if they are still used)
   - `PLATFORM_ADMIN_STATE_CODE`: the platform admin state code; that account creates groups in Exco → Settings and assigns each group’s main exco state code. The appointed person joins with the group code and is auto-approved as main exco.
     **First-time setup:** on a fresh database the platform admin signs up with their state code and picks
     **Start my CDS group** on the group step, which makes them that group's main exco.
   - `PAYSTACK_SECRET_KEY`: test key first, live key later
   - `MONGODB_URI`: MongoDB Atlas connection string (server secret; never add it to `web/.env`)
   - `MONGODB_DATABASE`: database name, normally `cds_pass`
4. After it deploys, open `https://cds-pass.onrender.com/health`. It should show `{"ok":true}`.
5. **Keep it awake on CDS days:** free Render servers sleep after 15 min idle (first request then takes ~50 s).
   Create a free job on <https://cron-job.org> that opens `/health` every 10 minutes.

### MongoDB and Firestore roles
Firestore remains the source of truth for accounts, groups, approvals, dues/payment state, attendance,
meeting status, queue state, and notification tokens. Those items need Firestore security rules or live
updates. MongoDB stores the exco activity history, which is read when Settings opens rather than streamed
live. If MongoDB is not configured or unavailable, the API keeps the app working using the existing
Firestore activity log. When MongoDB is first configured, the API copies up to the latest 1,000 existing
Firestore log entries for that group into MongoDB.

Create an Atlas database user and set Atlas Network Access so the Render API can connect. Put the URI in
Render as `MONGODB_URI`. For local testing, put it in `server/keys.env` (git-ignored) and run `npm run dev:keys`;
leave it out to use the Firestore fallback. Never put it in `server/dev.env` (that file is committed) or in
any frontend file.

### Run the API on Google Cloud Run (instead of Render)
The server builds with `server/Dockerfile`. Cloud Run is set up once in the Google Cloud console; after that
every `git push` to `master` builds and deploys it, like Render.

1. **Create the service:** console.cloud.google.com → project **cds-pass** → **Cloud Run** → **Deploy container → Service**
   → **Continuously deploy from a repository** → **Set up with Cloud Build** → connect GitHub → pick this repo →
   branch `^master$` → **Build type: Dockerfile**, source location **`/server/Dockerfile`** → Save.
2. **Settings:** name `cds-pass-api` · region **europe-west1** (same as Firestore) · **Allow public access** ·
   billing **Request-based** · min instances **0**, max **3** · memory 512 MiB, 1 CPU · **Startup CPU boost** on.
3. **Variables (Containers → Variables & secrets):** copy every value from Render: `FIREBASE_SERVICE_ACCOUNT`,
   `FIREBASE_STORAGE_BUCKET`, `CORS_ORIGINS`, `PLATFORM_ADMIN_STATE_CODE`, `CRON_SECRET`, `MONGODB_URI`,
   `MONGODB_DATABASE`, `PAYSTACK_SECRET_KEY`, `CLOUDINARY_*`, `SERVICE_FEE_PERCENT`, `PAYSTACK_FEE_PERCENT`.
   Do **not** set `PORT` (Cloud Run sets it).
4. **Create**, wait for the green tick, then open `<service-url>/health`.
5. **Point everything at the new address** (`https://cds-pass-api-….europe-west1.run.app`):
   - `web/.env`: `VITE_API_URL=<service-url>`, then `npm run build` and upload `web/dist`.
   - Paystack dashboard → Settings → API Keys & Webhooks → webhook URL `<service-url>/paystack/webhook`.
   - cron-job.org jobs: `<service-url>/cron/reminders?key=…` (and `/cron/db-check?key=…` if used).
6. Keep Render running for a few days, then suspend it. To go back, remove `VITE_API_URL`, rebuild, and
   point Paystack and cron-job.org at Render again.

Logs: Cloud Run → `cds-pass-api` → **Logs**, or the **Cloud Code** extension in VS Code.

### Admin pages on MongoDB when Firestore hits its daily limit
**Switched off (December 2026):** the project is on Firebase's Blaze plan, so Firestore no longer stops
at a daily limit. The backup below is off and the Database card was removed from Admin. Any admin changes
still waiting from an earlier switch are copied back into Firestore by themselves when the server starts.
To turn the automatic backup back on (no admin buttons), set `DB_BACKUP=on` on the server.

With `MONGODB_URI` set, the server keeps a copy of Firestore in MongoDB (`fs_docs`): every write the
server makes is copied there after Firestore accepts it (no extra Firestore reads). The first time the
server starts with MongoDB set up, it fills the copy once (one read per document).

- **Automatic switch:** when Firestore answers "quota exceeded", the admin pages (`admin*` actions) run
  on the MongoDB copy instead. Members and excos get "CDS Pass has reached its database limit for today".
- **Admin changes on MongoDB** (banner, maintenance, pausing groups, team, broadcasts) are saved to the
  copy and queued in `fs_pending`.
- **Switch back:** Firebase's free limits reset at midnight US Pacific (about 09:00 Lagos in winter,
  08:00 in summer). After that, the server checks Firestore every 5 minutes (and every 30 minutes if it
  is still out), copies the queued changes back into Firestore in order, then switches back.
  Add a cron-job.org job every 30 minutes so this also happens after Render has been asleep:
  `https://<render-app>.onrender.com/cron/db-check?key=<CRON_SECRET>`.
- **Manual:** Admin → Controls → Database shows the status and has buttons to switch to MongoDB, switch
  back (copies changes back first), copy everything again, and copy changes back.
- **Not covered:** members' and excos' screens read Firestore live from the phone, so they stop working
  until the reset. Phones also save their own phone number, photo and alert tokens straight to Firestore;
  those reach the MongoDB copy on the next "Copy everything now".

Code: `server/src/mirror.ts` (the copy), `server/src/mongoStore.ts` (MongoDB stand-in for Firestore),
`server/src/dbMode.ts` (switch, timers, copy-back). MongoDB collections: `fs_docs`, `fs_pending`, `fs_state`.

### 3. Website on cPanel or Netlify
The live site is `https://cdspass.name.ng`. Build the frontend with:
```powershell
npm --prefix web run build
```
Upload the contents of `web/dist` to the site's document root. Keep SPA rewrites enabled so routes such as `/exco` load on refresh.

### 4. After the first deploy
- Paystack → Settings → API Keys & Webhooks → **Webhook URL**: `https://cds-pass.onrender.com/paystack/webhook`
- Photos in shared tag images: `gsutil cors set cors.json gs://cds-pass.firebasestorage.app`
- Test on real phones: install (Android "Install app", iPhone Share → Add to Home Screen), turn on alerts,
  call a batch, pay a dues with a Paystack test card, record and confirm cash.

---

## Dues: collection date, reminders, pay before getting a number

- When the main exco creates dues they set a **collection date** and can tick **Must pay before getting a number**.
- From that date, a member who hasn't paid gets a red **"Please pay your dues"** screen when they scan, and no number,
  until they pay online or an exco taps **Paid (cash)** on their name (counts immediately; the member is told who
  recorded it and can tap **This is wrong**, which alerts the main exco).
- **Automatic reminders** to members who haven't paid: the evening before and on the morning of the collection date.
  Set `CRON_SECRET` on Render (any long random text), then create two jobs on cron-job.org:
  `https://<render-app>.onrender.com/cron/reminders?key=<CRON_SECRET>` at **07:00** and **18:00** (Africa/Lagos).
  Each reminder is sent once, so extra calls are harmless.

## Several CDS groups per member (e.g. General CDS)
- A member can be in up to 5 CDS groups. In **Profile → My CDS groups** they tap **+ Add another CDS**, enter that
  group's 6-character code, and that group's excos approve them. They **Switch** between groups; the app (door,
  dues, tag, exco powers) always follows the group they're using. Pushes from every group still arrive.
- Data: `memberships/{gid}_{uid}` (gid, uid, groupName, role, status, name, state code, phone, photo) is the source of
  truth. `users/{uid}` keeps the profile and the *active* group; login claims match the active group.
- Existing accounts are moved over automatically the first time the new server starts (`migrateMemberships`).
- **Deploy the new rules** (`firebase deploy --only firestore:rules --project cds-pass`), or exco member lists stay empty.

## Exports
Excel/Sheets downloads (CSV) for excos: today's register (with who was thumbprinted and when), members list (current
tab and filters) and each dues list. Built from data already on the phone.

## Main exco tools
- **Send a message** (Exco → Settings or Dashboard): custom push to everyone, people who haven't paid, people waiting
  for approval, or excos only. Templates included. Max 5 a day per CDS group.
- **Give a number**: search a registered member whose phone is off and give them the next number. The door code
  changes straight after. Typing a state code at the door is main-exco only; scanning a printed card works for any exco.

## Dues (online + cash)
**How the money moves:** one Paystack account (yours). Each CDS group's bank account becomes a
Paystack *subaccount*. A member pays dues + 3% service fee + Paystack's exact charge. Paystack sends
the full dues to the group's account and the rest (minus Paystack's own charge) to yours. You never hold group money.

**Cash:** the treasurer taps **Cash** next to a member → the member gets "Confirm your cash payment"
→ it only counts as paid after the member taps **Yes, I paid**. "No, I didn't" removes it and logs a dispute.

Change the charges: `SERVICE_FEE_PERCENT` / `PAYSTACK_FEE_PERCENT` on Render and the matching `VITE_` values in `web\.env`.
Paystack test cards: <https://paystack.com/docs/payments/test-payments>. In test mode, account-name lookup
only works for a few test accounts, so a failed "Checking account…" there is Paystack test mode, not the app.

## How cheating is stopped (all on the server, `server/src/handlers.ts`)

| Trick | What stops it |
|---|---|
| Screenshot of the door QR sent to a friend at home | Code changes every 30 s, signed with a secret only the server knows. Optional venue location check. |
| Getting a number for a friend | One account per state code, one phone login, photo shown at the table, ID card check. |
| Jumping the queue | `tableCheck`: No. 41 is red while 21–40 is called. |
| Thumbprinting twice / reusing a tag | Tag closes after **Done**. |
| Editing your own number from the browser | Firestore rules: only the API server can write numbers, turns and approvals. |
| An exco quietly adding friends | Manual check-ins, priority tags and refusals all go into the activity log, which nobody can edit. |

## Known limits of version 1
- **Offline check-in** is saved and sent when the phone is back online. The number is given when the scan arrives, not when it was made.
- **No SMS alerts yet**: members without data hear the batch read out. Add Termii later.
- **iPhone notifications** only work after "Add to Home Screen". The live screen still updates for everyone.
- **NYSC has no public way to verify a state code**, so every new member is approved by an exco who checks their ID card.
- **Forgot PIN**: an exco resets it (Members → member → Reset PIN) after checking the ID card.

## Feedback emails (optional)

Members send feedback from **Profile → Send feedback**. It is always saved in **Admin → Feedback**.
To also get each message by email, set these on the server (Cloud Run → Edit & deploy new revision → Variables & secrets):

| Variable | What to put |
|---|---|
| `SMTP_USER` | The Gmail address that sends the emails |
| `SMTP_PASS` | A Gmail **App password** (Google Account → Security → 2-Step Verification → App passwords), not your normal password |
| `FEEDBACK_EMAIL` | Where feedback goes (optional, defaults to `SMTP_USER`) |

If `SMTP_USER` or `SMTP_PASS` is missing, emails are skipped quietly. Nothing breaks.
