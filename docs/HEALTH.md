# Connect Hevy and Google Health

Once connected, workouts, sleep, weight, resting heart rate, steps and the daily signals your watch records arrive by themselves. The app syncs when you open it or come back to it, at most once an hour, and when you press **Settings > Health connections > Sync health data**.

## Once, on the server

The database needs the health migrations and the project needs the `health-sync` function. Update the database first, then the function, then the site:

```bash
npx supabase@3.5.0 db push --remote
npx supabase@3.5.0 functions deploy health-sync --project-ref zolxaxrampjtcmowuxhf
```

`supabase/config.jsonc` turns the platform's JWT check off for this function, because Google's redirect carries no sign-in. The function checks every other request itself. No secrets are required. Two are optional:

- `HEALTH_RETURN_TO`: where Google may send you back to, comma separated. Set it if the app moves to another address. The default is `https://siddarth09.github.io/myOS/,http://localhost:5173/,http://127.0.0.1:*/`.
- `HEALTH_PUBLIC_URL`: only for a custom Supabase domain.

## Hevy

Needs **Hevy Pro**. Hevy does not give API keys to free accounts.

1. On a computer, open [hevy.com/settings?developer](https://hevy.com/settings?developer) and sign in.
2. Generate an API key and copy it.
3. In Athlete OS, open **Settings > Health connections > Set up Hevy**, paste the key and press **Connect Hevy**.

The first sync brings your whole Hevy history. After that only changes are read.

## Google Health

About 10 minutes, once, on a computer. Use a personal Google account, the same one the Google Health app on your phone uses. Workspace accounts do not work with Google Health. Google renames buttons now and then, so a label may differ slightly.

1. [Create a Google Cloud project](https://console.cloud.google.com/projectcreate) named `Athlete OS`. Keep it selected at the top of every page below.
2. Open the [Google Health API](https://console.developers.google.com/apis/library/health.googleapis.com) page and press **Enable**.
3. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and press **Get started**. App name `Athlete OS`, your email as support and contact address, audience **External**.
4. Open [Data access](https://console.developers.google.com/auth/scopes), press **Add or remove scopes** and search for Google Health API. Tick these three, press **Update**, then **Save**:
   - `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly`
   - `https://www.googleapis.com/auth/googlehealth.sleep.readonly`
   - `https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly`
   If the search finds nothing, paste the three addresses into **Manually add scopes** at the bottom of the panel and press **Add to table**.
5. Open [Branding](https://console.cloud.google.com/auth/branding). Home page `https://siddarth09.github.io/myOS/`, privacy policy `https://siddarth09.github.io/myOS/privacy.html`, authorized domains `siddarth09.github.io` and `zolxaxrampjtcmowuxhf.supabase.co`, no logo. Save. Then open [Audience](https://console.developers.google.com/auth/audience) and press **Publish app**, so the status reads **In production**. In **Testing**, Google ends the connection every 7 days. You do not need to submit the app for verification.
6. Open [Credentials](https://console.developers.google.com/apis/credentials), press **Create credentials > OAuth client ID** and choose **Web application**. Under **Authorized redirect URIs** add the address shown in Athlete OS (**Copy redirect URI**):
   `https://zolxaxrampjtcmowuxhf.supabase.co/functions/v1/health-sync/callback`
7. In Athlete OS, open **Settings > Health connections > Set up Google Health**, paste the client ID and secret and press **Continue to Google**.
8. Google warns that it has not verified the app. It is your own app: press **Advanced**, then **Go to Athlete OS**. Tick all three permissions and continue.

The first sync brings the last 90 days. Later syncs read the last two weeks again, because watches deliver late and Google corrects recent nights.

## On the phone

Google Health only knows what reaches it. For Android:

1. In the Google Health app, sign in with the account from above.
2. Tap the devices icon, then **Partner apps > Manage Health Connect**, and allow it to read what you want to see here.
3. In every app that should contribute (Hevy, a scale, another watch), turn on Health Connect.

The chain is: app or watch > Health Connect > Google Health app > Google's cloud > Athlete OS. The Google Health app reads Health Connect about every 15 minutes. Pull down on its Today tab to do it now, then press **Sync health data** here.

## What appears where

| From | Becomes |
| --- | --- |
| Hevy workout | Gym workout on Fitness, with sets, weights, reps and RPE. Timed and distance sets are listed in the notes |
| Hevy body measurements | Weight, waist, chest, arm and thigh |
| Google activity | Workout on Fitness: gym, run, walk, hike, mobility or other, with distance, average and highest heart rate, calories, climb and zone minutes where recorded |
| Google sleep | One night on Mind, against the day you woke up: hours asleep, not hours in bed. Naps are left out |
| Google weight and resting heart rate | Body, one entry a day |
| Google steps | Daily total on Fitness, merged across devices by Google |
| Distance, floors, climb, active minutes, zone minutes, heart rate zones, calories | One row a day. Floors and climb show on Everest |
| Sleep stages, heart rate variability, blood oxygen, breathing rate, skin temperature | Recovery, compared with your own last four weeks |
| VO2 max | Recovery and Half marathon |
| Body fat | Stored with the day |

Not read: raw second-by-second samples, ECG, irregular rhythm alerts, glucose and reproductive health.

## Training

- **Half marathon.** An imported run counts towards weekly distance. It completes the planned run of the same day when it is at least 60% of the planned distance. The race needs 20 km. Walks are listed apart and never add to running distance.
- **Everest.** Runs, walks, hikes and stairs add up to time on feet. A hike, or a walk of an hour or more, completes the planned hike of that day at 60% of its planned time. A stair machine does the same for stairs, any cardio for easy cardio, and a gym workout of half the planned time for strength. Press **Add details** to add your pack weight.
- **Once only.** A run you also logged by hand counts once: same day, and distance within 15% or time within a quarter. Your entry is the one that stays.
- While a goal is sealed, its page stays sealed. The activities wait on Fitness.

## Rules

- **Your edits win.** An imported entry you edit or delete stays that way. The exception is a workout you change in Hevy or Google after that: the newer change wins.
- **Hevy before Google.** A Google activity that overlaps a Hevy workout by 10 minutes, or by half of the shorter one, is the same workout and only the Hevy one is kept.
- **What you logged by hand counts.** An import is skipped when that day already has an entry of the same kind whose length is within 10 minutes or a quarter of it. An entry without a length matches too, except for the kind Other.
- **Deleted in Hevy** means deleted here.
- Walks under 5 minutes are not workouts. Their steps still count.

## Limits

- A run during a Hevy workout, such as a treadmill warm-up, is part of that workout and does not add running distance.
- Heart rate variability, blood oxygen, breathing rate, skin temperature and VO2 max need a watch that measures them. Floors need a watch or phone with an air pressure sensor.
- Imported sleep and workouts do not tick habits. Habits are ticked only by what you log in the app.
- Nothing syncs while the app is closed.
- Google Health has data only if a watch, phone or app put it there. A phone alone gives steps, not sleep or resting heart rate.
- An unverified Google app is limited to 100 users.

## When something is wrong

| Message | Do this |
| --- | --- |
| Google ended the connection | Press **Connect again**. If it happens every week, do step 5 |
| `redirect_uri_mismatch` on Google's page | The address in step 6 must match exactly |
| The Google Health API is off | Do step 2 with the right project selected and wait a few minutes |
| No Google Health profile yet | Open the Google Health app once with that account |
| Hevy did not accept the key | Check that Hevy Pro is active, then create a new key |
| Not set up yet | Deploy the function, see the top of this page |

**Disconnect** deletes the stored key and asks whether imported entries stay. Keys are stored in `health_connections`, which only the function can read. You can also remove access at [myaccount.google.com/connections](https://myaccount.google.com/connections).
