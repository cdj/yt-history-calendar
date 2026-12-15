# YouTube History to Google Calendar

A Manifest V3 Chrome extension that scrapes your cross-device YouTube watch history from [Google My Activity](https://myactivity.google.com/product/youtube) and logs viewings as events in a Google Calendar.

Because Google removed programmatic watch-history access from the official YouTube Data API, this extension uses your active Chrome session to parse the My Activity DOM—capturing videos watched across desktop, mobile, and TV—and writes them directly to Google Calendar via the Google Calendar API v3.

---

## Features

* **Cross-Device Watch History:** Pulls viewing timestamps, video titles, channels, URLs, durations, and estimated watch percentages (read from the thumbnail progress bar CSS) directly from `myactivity.google.com/product/youtube`.
* **Automated Background Logging:** Runs on a configurable hourly schedule via `chrome.alarms`, opens My Activity in a background tab, scrolls back only as far as the latest event already stored in your calendar (capped at your configured lookback maximum, default 14 days), and closes the tab automatically.
* **In-Progress Video Updates:** If a video was mid-playback during the previous background run, the next background sync checks the latest stored viewing and updates its end time and watch percentage if progress increased.
* **Manual Backfill (`Sync Loaded Page`):** Open your YouTube History page, manually scroll back as far as you want, and click **Sync Loaded Page** to parse everything currently loaded in the DOM—adding missing events and force-updating existing ones with the latest scraped watch data.
* **Dynamic Toolbar Status Icon:** Renders an **ON** (red calendar-play badge with green status dot) or **OFF** (grayscale) icon directly in the Chrome toolbar, plus a `!` badge if background logging is automatically disabled.
* **No Backend Required:** Authenticates directly via `chrome.identity` and writes to Google Calendar API v3 with no external servers or webhooks.

---

## Calendar Event Mapping

| Calendar Field | Value Logged |
| :--- | :--- |
| **Summary** | Video title |
| **Location** | YouTube watch or Shorts URL (`https://www.youtube.com/watch?v=...`) |
| **Start Time** | Timestamp recorded by Google My Activity |
| **End Time** | `Start Time + (Video Duration × Watch %)`, with a 1-minute minimum floor when progress or duration is unavailable |
| **Description** | Channel name, estimated watch percentage and time watched (e.g., `~65% (6:30 of 10:00)`), and video URL |
| **Private Metadata** | Deduplication key (`videoId\|startMinute`) stored in `extendedProperties.private.ytHistoryKey` |

---

## Account & Calendar Access Logic

This extension intentionally assumes your **Chrome profile's primary signed-in (Sync) Google account** rather than implementing a multi-account picker:

* **Single Primary Account:** The extension reads the active Chrome profile's Google account via `chrome.identity.getProfileUserInfo` and authenticates Calendar API calls for that same account via `chrome.identity.getAuthToken`. The active email address is shown as read-only text in the popup.
* **Matching YouTube Activity Session:** Whenever the extension opens `myactivity.google.com/product/youtube` (for background sync or via **Open YouTube History Page**), it appends `?authuser=<email>` so it scrapes the history belonging to that primary Chrome profile account.
* **Writable Calendars (Including Shared Calendars):** The **Target calendar** dropdown automatically lists every calendar that the primary account has `owner` or `writer` access to. If you want to log history into a calendar owned by a secondary Google account, share that calendar with your primary account with **"Make changes to events"** permission and it will appear in the dropdown.
* **Automatic Kill-Switch:** When you enable background logging, it is bound to your current Chrome profile email and selected calendar. Background logging automatically turns itself **OFF**, clears its alarm, switches the toolbar icon to grayscale with a `!` warning badge, and logs the reason if:
  * The Chrome profile signs out or switches to a different Google account (`chrome.identity.onSignInChanged`).
  * OAuth authorization is revoked or expires without silent refresh.
  * The target calendar is deleted or its permission level drops below `writer`/`owner`.
  * *(Transient offline or `5xx` network errors will not disable auto-logging.)*

---

## Setup & Installation

> **Note:** `oauth2.client_id` is intentionally left as a placeholder (`YOUR_CLIENT_ID_HERE.apps.googleusercontent.com`) in `manifest.json`. Because Chrome Extension OAuth clients are tied to your specific local Extension ID, you must generate your own free Client ID in Google Cloud Console before loading calendars.

### 1. Load the Extension Unpacked (to get your Extension ID)

1. Clone or download this repository into a permanent local folder (do **not** move or rename this folder later, or Chrome will generate a new Extension ID and break OAuth).
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** and select the project folder.
5. Copy the 32-character **ID** shown on the extension card.

### 2. Create a Google Cloud Project & Enable Calendar API

1. Open [Google Cloud Console](https://console.cloud.google.com/) signed into your Google account.
2. Click the project selector in the top bar and select **New Project** (e.g., `YouTube History Logger`), then switch to that project.
3. Go to **APIs & Services → Library**, search for **Google Calendar API**, and click **Enable**.

### 3. Configure the OAuth Consent Screen

1. Go to **Google Auth Platform → Overview** (or **APIs & Services → OAuth consent screen**) and click **Get Started**.
2. Enter an **App name** (e.g., `YouTube History Logger`), select your email for **User support email**, choose **External**, enter your **Contact Information**, and click **Create**.
3. Under **Audience → Test users**, click **Add users** and add the Gmail address signed into your Chrome profile.
4. Under **Data Access**, add the two scopes requested by `manifest.json`:
   * `https://www.googleapis.com/auth/calendar.readonly`
   * `https://www.googleapis.com/auth/calendar.events`

### 4. Generate Your `*.apps.googleusercontent.com` Client ID

1. Go to **Google Auth Platform → Clients** (or **APIs & Services → Credentials → Create Credentials → OAuth client ID**).
2. Click **Create Client** and set **Application type** to **Chrome Extension** *(do not choose Web application or Desktop app, or `chrome.identity.getAuthToken()` will return `bad client id`)*.
3. Give it a name (e.g., `YT History Extension`) and paste the 32-character Extension ID from Step 1 into **Item ID**.
4. Click **Create** and copy the generated Client ID (`<id>.apps.googleusercontent.com`).

### 5. Add the Client ID to `manifest.json` & Authorize

1. Open `manifest.json` and replace `YOUR_CLIENT_ID_HERE.apps.googleusercontent.com` with your new Client ID:
   ```json
   "oauth2": {
     "client_id": "1234567890-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.apps.googleusercontent.com",
     "scopes": [
       "https://www.googleapis.com/auth/calendar.readonly",
       "https://www.googleapis.com/auth/calendar.events"
     ]
   }
   ```

2. Save `manifest.json`, return to `chrome://extensions`, and click the **Reload** icon on the extension card.  
3. Click the extension icon in your Chrome toolbar and click **Load / Refresh** next to **Target calendar**.  
4. Complete the Google sign-in prompt (for personal unverified apps, click **Continue** on the test-app warning screen), select your target calendar, and enable **Background logging** if desired.

*(If you immediately see a `bad client id` error after creating the credential, wait 2–5 minutes for Google Cloud propagation and click **Load / Refresh** again.)*

## **Usage**

Click the extension icon in the toolbar to open the popup:

* **Account:** Read-only indicator of the active Chrome profile email.  
* **Background logging:** Toggles scheduled automatic syncing ON/OFF (also updates the toolbar icon).  
* **Check frequency (hours):** How often the background alarm runs (default: `6`).  
* **Lookback maximum (days):** Maximum age of history fetched during background sync when the calendar has no recent events (default: `14`).  
* **Target calendar:** Dropdown of all writable calendars on the account. Click **Load / Refresh** to re-fetch or sign in.  
* **Sync Loaded Page:** Enabled when the active tab is `myactivity.google.com/product/youtube`. Parses all watch cards currently in the DOM, creates missing events, and force-updates matched existing events.  
* **Run Background Sync Now:** Triggers an immediate background sync pass using the configured lookback and latest-event cutoff.  
* **Open YouTube History Page:** Opens My Activity in a new tab scoped to your active Chrome account.

## **Project Structure**

* `manifest.json` — Manifest V3 declaration, permissions (`identity`, `identity.email`, `alarms`, `storage`, `tabs`, `scripting`), and OAuth2 configuration.  
* `scraper.js` — Class-name-agnostic DOM parser for Google My Activity cards, date headings, video metadata, red progress-bar CSS ratio detection, and auto-scrolling.  
* `background.js` — Service worker handling `chrome.alarms`, Google Calendar API v3 calls, deduplication/updating, account & write-access verification, and `OffscreenCanvas` ON/OFF toolbar icons.  
* `popup.html` / `popup.css` / `popup.js` — Extension popup interface and settings persistence.

## **Limitations & Notes**

* **Watch Percentage Is Approximate:** YouTube's red progress bar reflects the resume/furthest playback marker rather than true wall-clock viewing time. Scrubbing ahead or watching at `1.5x`/`2x` speed affects the logged duration.  
* **Overlapping Events Are Logged As-Is:** If two videos are opened close together or overlap in estimated duration, both events are recorded without trimming.  
* **Keep Extra Activity Verification Off:** Leave **Manage My Activity verification** disabled in Google Account settings so background tabs aren't blocked by a password prompt.  
* **DOM Resilience:** The scraper avoids Google's obfuscated CSS class names by inspecting links, headings, timestamps, and bar geometry/color, though major structural redesigns to Google My Activity may require updates to `scraper.js`.

