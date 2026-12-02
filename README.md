# Winter Visit Companion

![JavaScript](https://img.shields.io/badge/JavaScript-ES%20modules-F7DF1E?logo=javascript&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-22.9%2B-339933?logo=node.js&logoColor=white)
![MapLibre](https://img.shields.io/badge/Maps-MapLibre-047D78)
![Local-first](https://img.shields.io/badge/Data-local--first-022D48)

**A calmer way to get to a winter clinic visit.** Plan when to leave, find the right door, and keep track of what you want to tell your doctor. Built by **Sutyagin Nikita** for **CodeTheCure Winter Hackathon**.

![Illustrated project cover: winter hills beside a sample appointment, departure time, and packing list](docs/assets/cover.svg)

[Latest release](https://github.com/nik-company/winter-visit-companion/releases/latest) · [Quick start](#quick-start) · [Judge walkthrough](#judge-walkthrough) · [Privacy](#privacy-and-limits)

## What it does

- **Plan the trip.** Set the visit time, add your own travel and snow buffer, and reuse a packing list. Download an `Appointment` calendar event with an optional reminder.
- **Find the right door.** Look for mapped stops, parking and entrances. Set a walking route, save your own entrance, or copy a meeting message for the person coming with you.
- **Get ready to talk.** Save a one-line diary note, add a question later, and make a local draft from selected notes. Optional AI can make a draft after you review and approve the exact text.
- **Keep what happened.** Finish a visit, write what you discussed and what is still unclear, and set the next appointment. Save or restore your data as a JSON file.

## Quick start

**Requirements:** Node.js **22.9 or newer** (Node.js 24 recommended) and a current browser. No npm dependencies, database, account, or API key is required for the core app.

1. Download `winter-visit-companion-v1.0.0.zip` from the [latest release](https://github.com/nik-company/winter-visit-companion/releases/latest) and extract it. Or clone this repository.
2. Open a terminal in the folder that contains `package.json` and run:

   ```sh
   npm start
   ```

3. Open **[http://127.0.0.1:4173](http://127.0.0.1:4173)**. Do not open `public/index.html` directly.

The app runs on your computer. Do not open it on a public network.

## Judge walkthrough

Choose **Create profile**, pick a clinic or set a pin, and add an appointment. Use fictional notes when testing.

1. On **Home**, review the visit and packing list. Open **Edit travel times** to change the snow buffer, or **Change visit time** to test the same-day reminder.
2. Save a **Quick note**. Open **Visit notes**, select the entries you want, and click **Prepare on this device**. No AI key is needed for this.
3. On **Map**, try the saved entrance and meeting point. Copy the meeting message without sending it. The full street map is optional; public place search and routing also require internet access.
4. Click **Finish visit**, write a short note, and schedule the next visit. The old note stays in **Past visits**, and the new visit starts with an unchecked packing list.

## Optional settings

Copy `.env.example` to `.env` in the project folder and restart the server after changing it. Keep `.env` out of Git and release archives.

| Setting | Purpose |
| --- | --- |
| `MAPTILER_KEY` | Optional browser key for the street map. Use a key restricted to the app's allowed origin. Without a key, the app still supports coordinate entry. |
| `ALLOW_PERSONAL_AI` | Set to `true` only if you want to use the external draft feature from a local server. Off by default. |
| `DEEPSEEK_BASE_URL` | Official `https://api.deepseek.com` (optional `/v1`). The app also allows a specific third-party gateway for local testing; use only a provider you trust. |
| `DEEPSEEK_MODEL` / `DEEPSEEK_API_KEY` | Model and private server-side key for your configured provider. No credentials are bundled. |
| `NOMINATIM_EMAIL` | Optional contact for OpenStreetMap search requests. |
| `OVERPASS_URL` / `OVERPASS_OMSK_URL` / `OSRM_FOOT_BASE_URL` | Optional overrides for nearby-place and walking-route services. |

## Privacy and limits

Profiles, notes, and meeting points stay in browser storage until you choose to share or export them. Backups are **not encrypted**. The meeting message contains only the chosen place label and time; the app never sends it. If you enable AI, the review screen shows the provider and the text that will be sent. The app does not automatically attach your diary, profile, or appointment details. Use fictional or de-identified text when evaluating the AI feature.

Search and walking routes use public map services. Results can be missing or out of date. A saved door is marked **Added by you**, not verified by a clinic. Routes do not guarantee step-free access or safe winter conditions. This project is a hackathon prototype, not a medical device or a source of medical advice.

## Technology and checks

Vanilla HTML, CSS, JavaScript ES modules, and Node.js. The test suite uses Node's built-in test runner and fake responses for external APIs:

```sh
npm test
```

Street maps use [MapLibre GL JS](https://maplibre.org/) with optional MapTiler tiles. Map data and walking routes use [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The vendored MapLibre files retain their [license and notices](public/vendor/maplibre-gl.LICENSE.txt).
