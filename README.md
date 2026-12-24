# Athlete OS

A personal life OS that installs on a laptop and an Android phone. It works offline and syncs through your own Supabase project. Five of the six goals stay sealed until an offer letter is dropped in.

There is no build step: the files in this repo are the site.

## Setup

Allow about 30 minutes. You need a [Supabase](https://supabase.com) account, a [GitHub](https://github.com) account, git, and Node.js 20 or later.

Below, `<ref>` is your Supabase project ref (the random letters in its URL) and `<you>` is your GitHub username.

### 1. Create the Supabase project

1. In the [dashboard](https://supabase.com/dashboard), select **New project**. The free plan is enough. Pick a US East region and save the database password somewhere safe.
2. Select **Connect** at the top of the project. Copy the **Project URL** (`https://<ref>.supabase.co`) and the **publishable key** (`sb_publishable_…`). The key is also under **Settings → API Keys**. An older project may show an `anon` key instead; it does the same job.
3. Paste both into `js/config.js`:

   ```js
   const PROJECT_URL = 'https://<ref>.supabase.co';
   const PROJECT_ANON_KEY = 'sb_publishable_…';
   ```

Commit the change. Both values are public by design, so that is fine. Row-level security protects the data. **Never** put a secret key (`sb_secret_…` or `service_role`) in this repo.

### 2. Create the tables

From the repo root:

```sh
npx supabase@latest login
npx supabase@latest link --project-ref <ref>
npx supabase@latest db push --remote
```

`link` asks for the database password. `db push --remote` lists the migrations and asks before applying them. Without `--remote`, current versions of the CLI change only the local database.

Do not run `supabase config push`. `supabase/config.jsonc` is for local development and would overwrite your hosted sign-in settings with localhost ones.

### 3. Set up sign-in

In the dashboard:

1. **Authentication → Sign In / Providers**: check that **Email** is on and **Allow new users to sign up** is on for now.
2. **Authentication → URL Configuration**:
   - **Site URL**: `https://<you>.github.io/myOS/`
   - **Redirect URLs**: add `https://<you>.github.io/myOS/` and `http://localhost:5173/`

Keep the trailing slashes. The link in the email only works for addresses on this list.

Supabase's built-in email sends only a few messages an hour, and only to members of your Supabase organization. Sign in with the same address as your Supabase account, or connect your own provider under **Authentication → Emails → SMTP Settings**.

### 4. Check storage

Open **Storage**. The migrations created a bucket named `offer-letters`. Check that it is marked private.

### 5. Optional: AI extraction for offer letters

Without this, the browser reads PDF letters itself and you type in anything it misses. With it, photos of letters work too. The letter is sent to the Anthropic API, and usage is billed to your Anthropic account.

```sh
npx supabase@latest secrets set ANTHROPIC_API_KEY=<your key>
npx supabase@latest functions deploy extract-offer
```

Then turn on AI extraction in the app under Settings. The key lives only in Supabase.

### 6. Deploy to GitHub Pages

1. Create an empty GitHub repo named `myOS`. Pages on a free GitHub account needs a public repo. The repo holds code only, never your data.
2. In the repo, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Push to `main`:

   ```sh
   git remote add origin https://github.com/<you>/myOS.git
   git push -u origin HEAD:main
   ```

4. Watch the **Actions** tab. When "Deploy to GitHub Pages" is green, open `https://<you>.github.io/myOS/`.

Every later push to `main` runs the tests and deploys. Open apps then show "New version ready".

### 7. Sign in, then close the door

1. Open the site, check the email (filled in from `OWNER_EMAIL` in `js/config.js`), and open the link **in the same browser on the same device**. The first sign-in creates your goals, habits and checklists. Training plans are created when the goals unlock.
2. In the app, open **Settings → Set password**. Use it on every other device: no email is sent, so Supabase's hourly email limit does not matter.
3. In Supabase, go to **Authentication → Sign In / Providers**, turn **Allow new users to sign up** off, and save. Your own account keeps working.

### 8. Install it

- **Android**: open the site in Chrome, then menu → **Add to Home screen** → **Install**. Sign in with the same email.
- **Laptop**: in Chrome or Edge, use the install icon in the address bar.

On Android the emailed link opens in Chrome, not in the installed app. The two share storage, so sign in through Chrome, then open (or reopen) the app and you are signed in. If your mail app opens links in its own browser, copy the link into Chrome instead.

To sign in by code instead of by link, connect your own SMTP provider, then add `{{ .Token }}` to the **Magic Link** and **Confirm signup** templates under **Authentication → Emails**. After you request an email, choose "My email shows a code" on the sign-in page.

## Local development

```sh
python3 -m http.server 5173
```

Open <http://localhost:5173>. It uses the project in `js/config.js`, so what you log there is real. <http://127.0.0.1:5173> always uses a local test database instead (so does `localhost` while the two values are blank). That needs Docker:

```sh
npx supabase@latest start
npx supabase@latest db reset   # apply every migration to an empty local database
```

On `localhost` with blank values, the app signs you in as `OWNER_EMAIL` by itself. Signing out shows the sign-in page until you reload. At `127.0.0.1` you sign in by email as on the real site; those emails do not go out, so read them in the local mail viewer (<http://127.0.0.1:54324>).

On localhost the service worker asks the network first, so an edit shows after one reload.

### Tests

```sh
npm test              # logic, sync rules, and the offline file list
bash tests/sql/run.sh # database rules; needs the local Supabase running
```

The browser tests also need the local Supabase, plus Playwright installed anywhere outside the repo. Each file's header says what it covers:

```sh
PLAYWRIGHT_PATH=/path/to/node_modules node tests/e2e/app-tour.mjs   # also sync.mjs, offer-gate.mjs, shell.mjs
```

After adding, renaming or removing a CSS or JS file, refresh the offline list:

```sh
UPDATE_PRECACHE=1 node --test tests/core/sw-precache.test.js
```

A database change is always a new file in `supabase/migrations/`, followed by `db push --remote`. Never edit a migration that has been applied.

## Backup and restore

- **Back up**: Settings → **Export JSON** saves everything in one file. Do it monthly; the free plan has no automatic backups. Offer letter files are not inside it, so keep your own copy.
- **Restore**: Settings → **Import JSON** shows how many entries it will load before it changes anything.

Supabase pauses free projects after about a week without activity. The app keeps working offline. Resume the project from the dashboard and queued changes sync.

## Troubleshooting

| What you see | What to do |
|---|---|
| "Connect your database" | `js/config.js` is blank on the deployed site. Fill it in and push. |
| The email never arrives | Check spam. The built-in service has a low hourly limit and only sends to members of your Supabase organization (step 3). |
| The link opens the wrong address | Fix the Site URL and Redirect URLs in step 3, including the trailing slash. |
| "Email link is invalid or has expired" | Links work once, for an hour. Some mail scanners open links first and use them up. Request another. |
| "That link was asked for in a different browser" | The link only works in the browser where you typed your email. Copy it there, or request a new one from the browser you are in. |
| "This app is closed to new accounts" | You are using a different email from your account, or sign-ups were turned off before the first sign-in. |
| "Sync error" | Tap it to see which entry was refused and why. Fix the entry and retry, or discard that change. Everything else keeps syncing. |
| "Your database is older than the app" | Run `npx supabase@latest db push --remote`. Nothing was lost; changes are waiting on the device. |
| "Offline" while online | The project may be paused. Open the Supabase dashboard and resume it. |
| An old version keeps showing | Tap Reload on "New version ready", or close every Athlete OS tab and open it again. |
| Data looks wrong on one device | Settings → **Reset** (this device) downloads it again. Unsent changes are kept. |
| The deploy fails at "configure-pages" | Set the Pages source to GitHub Actions (step 6). |
