const ALARM_NAME = "yt-history-sync-alarm";
const CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";

const DEFAULT_SETTINGS = {
  enabled: false,
  checkFrequencyHours: 6,
  lookbackDays: 14,
  calendarId: "",
  boundAccountEmail: ""
};

let isSyncing = false;

class AccessRevokedError extends Error {
  constructor(message) {
    super(message);
    this.name = "AccessRevokedError";
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildHistoryUrl(email) {
  const url = new URL("https://myactivity.google.com/product/youtube");
  url.searchParams.set("hl", "en");
  if (email) url.searchParams.set("authuser", email);
  return url.toString();
}

function getPrimaryAccountInfo() {
  return new Promise((resolve) => {
    chrome.identity.getProfileUserInfo({ accountStatus: "ANY" }, (info) => {
      resolve({
        email: (info?.email || "").trim().toLowerCase(),
        id: info?.id || ""
      });
    });
  });
}

function clearCachedTokens() {
  return new Promise((resolve) => {
    if (typeof chrome.identity.clearAllCachedAuthTokens === "function") {
      chrome.identity.clearAllCachedAuthTokens(() => resolve());
    } else {
      resolve();
    }
  });
}

// --- Dynamic ON/OFF Toolbar Icon (OffscreenCanvas, no PNG files required) ---

function drawIconImageData(size, enabled) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d");
  const s = size;

  ctx.clearRect(0, 0, s, s);

  const pad = Math.max(1, Math.round(s * 0.06));
  const w = s - pad * 2;
  const h = s - pad * 2;
  const radius = Math.max(2, Math.round(s * 0.18));
  const headerH = Math.max(4, Math.round(h * 0.30));

  // Calendar body
  ctx.beginPath();
  ctx.roundRect(pad, pad, w, h, radius);
  ctx.fillStyle = enabled ? "#ffffff" : "#e5e7eb";
  ctx.fill();
  ctx.lineWidth = Math.max(1, s * 0.05);
  ctx.strokeStyle = enabled ? "#b91c1c" : "#6b7280";
  ctx.stroke();

  // Calendar top header bar
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(pad, pad, w, h, radius);
  ctx.clip();
  ctx.fillStyle = enabled ? "#dc2626" : "#6b7280";
  ctx.fillRect(pad, pad, w, headerH);
  ctx.restore();

  // Play triangle inside calendar body
  const bodyTop = pad + headerH;
  const bodyH = h - headerH;
  const cx = s / 2;
  const cy = bodyTop + bodyH / 2;
  const triR = Math.max(2.5, bodyH * 0.30);

  ctx.beginPath();
  ctx.moveTo(cx - triR * 0.65, cy - triR);
  ctx.lineTo(cx + triR * 0.95, cy);
  ctx.lineTo(cx - triR * 0.65, cy + triR);
  ctx.closePath();
  ctx.fillStyle = enabled ? "#dc2626" : "#9ca3af";
  ctx.fill();

  // Status dot in bottom-right corner
  const dotR = Math.max(2.2, s * 0.16);
  const dotX = s - pad - dotR * 0.75;
  const dotY = s - pad - dotR * 0.75;

  ctx.beginPath();
  ctx.arc(dotX, dotY, dotR + Math.max(0.8, s * 0.04), 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();

  ctx.beginPath();
  ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
  ctx.fillStyle = enabled ? "#16a34a" : "#6b7280";
  ctx.fill();

  return ctx.getImageData(0, 0, s, s);
}

async function updateToolbarIcon(enabled, warningBadge = false) {
  try {
    const imageData = {
      16: drawIconImageData(16, enabled),
      32: drawIconImageData(32, enabled),
      48: drawIconImageData(48, enabled)
    };
    await chrome.action.setIcon({ imageData });
  } catch (err) {
    console.warn("Could not render toolbar icon:", err);
  }

  await chrome.action.setTitle({
    title: enabled
      ? "YouTube History Logger (Auto-logging ON)"
      : "YouTube History Logger (Auto-logging OFF)"
  });

  if (warningBadge) {
    await chrome.action.setBadgeText({ text: "!" });
    await chrome.action.setBadgeBackgroundColor({ color: "#d97706" });
  } else {
    await chrome.action.setBadgeText({ text: "" });
  }
}

async function syncIconWithStorage() {
  const data = await chrome.storage.local.get(["enabled", "disabledWarning"]);
  await updateToolbarIcon(Boolean(data.enabled), Boolean(data.disabledWarning));
}

// --- Settings, Alarm & Kill-Switch ---

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function configureAlarm(settings) {
  await chrome.alarms.clear(ALARM_NAME);
  if (settings.enabled && settings.calendarId) {
    const hours = Math.max(1, Number(settings.checkFrequencyHours) || 24);
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: hours * 60 });
  }
}

async function disableAutoLogging(reason, { clearCalendar = false, showWarningBadge = true } = {}) {
  const patch = {
    enabled: false,
    lastSyncMessage: reason,
    lastSyncIsError: true,
    lastSyncTime: new Date().toISOString(),
    disabledWarning: showWarningBadge
  };
  if (clearCalendar) {
    patch.calendarId = "";
  }
  await chrome.storage.local.set(patch);
  await chrome.alarms.clear(ALARM_NAME);
  await updateToolbarIcon(false, showWarningBadge);
}

async function saveSettings(partial) {
  const current = await getSettings();
  const profile = await getPrimaryAccountInfo();
  const next = {
    ...current,
    ...partial,
    boundAccountEmail: profile.email || current.boundAccountEmail
  };

  if (next.enabled) {
    if (!profile.email) {
      throw new Error("Sign into a Google account in Chrome before enabling background logging.");
    }
    if (!next.calendarId) {
      throw new Error("Select a writable target calendar before enabling background logging.");
    }
  }

  await chrome.storage.local.set({
    ...next,
    disabledWarning: false
  });
  await configureAlarm(next);
  await updateToolbarIcon(Boolean(next.enabled), false);
  return next;
}

// --- Lifecycle & Sign-In Listeners ---

chrome.runtime.onInstalled.addListener(() => {
  getSettings().then(async (settings) => {
    await configureAlarm(settings);
    await syncIconWithStorage();
  });
});

chrome.runtime.onStartup.addListener(() => {
  getSettings().then(async (settings) => {
    await configureAlarm(settings);
    await syncIconWithStorage();
  });
});

chrome.identity.onSignInChanged.addListener(async () => {
  const settings = await getSettings();
  const profile = await getPrimaryAccountInfo();

  if (
    settings.boundAccountEmail &&
    profile.email !== settings.boundAccountEmail
  ) {
    await clearCachedTokens();
    const reason = profile.email
      ? `Auto-logging disabled: Chrome account changed to ${profile.email}.`
      : "Auto-logging disabled: Chrome profile was signed out.";
    await chrome.storage.local.set({ boundAccountEmail: profile.email });

    if (settings.enabled) {
      await disableAutoLogging(reason, { clearCalendar: true, showWarningBadge: true });
    } else {
      await chrome.storage.local.set({ calendarId: "" });
    }
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    runBackgroundSync({ interactive: false }).catch((err) => {
      console.error("Scheduled YT History sync failed:", err);
    });
  }
});

syncIconWithStorage();

// --- Google Auth & Calendar API ---

function getAuthToken(interactive = false) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError || !token) {
        const msg = chrome.runtime.lastError?.message || "Failed to obtain OAuth token";
        reject(new Error(msg));
      } else {
        resolve(token);
      }
    });
  });
}

function removeCachedToken(token) {
  return new Promise((resolve) => {
    chrome.identity.removeCachedAuthToken({ token }, () => resolve());
  });
}

function isAuthRevocationMessage(msg) {
  return /(not signed in|oauth2 not granted|revoked|invalid_grant|user did not approve|no account)/i.test(
    msg || ""
  );
}

function isRateLimitError(status, errText) {
  return (
    status === 429 ||
    (status === 403 && /(rateLimitExceeded|userRateLimitExceeded|quotaExceeded)/i.test(errText || ""))
  );
}

async function calendarFetch(path, { method = "GET", body = null, interactive = false } = {}) {
  let token;
  try {
    token = await getAuthToken(interactive);
  } catch (err) {
    if (isAuthRevocationMessage(err.message)) {
      throw new AccessRevokedError(
        `Google Calendar authorization is missing or revoked (${err.message}).`
      );
    }
    throw err;
  }

  const doRequest = async (accessToken) => {
    const headers = { Authorization: `Bearer ${accessToken}` };
    if (body) headers["Content-Type"] = "application/json";
    return fetch(`${CALENDAR_API_BASE}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
  };

  let res = await doRequest(token);

  if (res.status === 401) {
    await removeCachedToken(token);
    try {
      token = await getAuthToken(interactive);
    } catch {
      throw new AccessRevokedError("Google Calendar OAuth session expired or was revoked.");
    }
    res = await doRequest(token);
    if (res.status === 401) {
      throw new AccessRevokedError("Google Calendar OAuth token was rejected.");
    }
  }

  // Retry transient rate limits without tripping the access-revoked kill-switch
  for (let attempt = 0; attempt < 3 && !res.ok; attempt++) {
    const errText = await res.clone().text();
    if (!isRateLimitError(res.status, errText)) break;
    await sleep(600 * Math.pow(2, attempt));
    res = await doRequest(token);
  }

  if (!res.ok) {
    const errText = await res.text();
    if (isRateLimitError(res.status, errText)) {
      throw new Error(`Calendar API rate limit (${res.status}): ${errText}`);
    }
    if (res.status === 403 || res.status === 404) {
      throw new AccessRevokedError(
        `Target calendar is no longer writable or accessible (HTTP ${res.status}): ${errText}`
      );
    }
    throw new Error(`Calendar API ${res.status}: ${errText}`);
  }

  return res.json();
}

async function verifyAccountAndCalendarAccess(settings, { interactive = false } = {}) {
  const profile = await getPrimaryAccountInfo();

  if (!profile.email) {
    if (settings.enabled) {
      await disableAutoLogging(
        "Auto-logging disabled: Chrome profile is not signed into a Google account.",
        { clearCalendar: true }
      );
    }
    return { ok: false, reason: "Chrome profile is not signed into a Google account." };
  }

  if (settings.boundAccountEmail && profile.email !== settings.boundAccountEmail) {
    await clearCachedTokens();
    await chrome.storage.local.set({ boundAccountEmail: profile.email });
    const reason = `Auto-logging disabled: Chrome account changed from ${settings.boundAccountEmail} to ${profile.email}.`;
    if (settings.enabled) {
      await disableAutoLogging(reason, { clearCalendar: true });
    } else {
      await chrome.storage.local.set({ calendarId: "" });
    }
    return { ok: false, reason };
  }

  if (!settings.calendarId) {
    if (settings.enabled) {
      await disableAutoLogging("Auto-logging disabled: no target calendar selected.");
    }
    return { ok: false, reason: "No target calendar selected." };
  }

  try {
    const entry = await calendarFetch(
      `/users/me/calendarList/${encodeURIComponent(settings.calendarId)}`,
      { interactive }
    );
    const role = entry?.accessRole;
    if (role !== "owner" && role !== "writer") {
      const reason = `Auto-logging disabled: write access to "${entry?.summary || settings.calendarId}" was changed to ${role || "read-only"}.`;
      if (settings.enabled) {
        await disableAutoLogging(reason);
      }
      return { ok: false, reason };
    }
    return { ok: true, email: profile.email };
  } catch (err) {
    if (err instanceof AccessRevokedError) {
      const reason = `Auto-logging disabled: ${err.message}`;
      if (settings.enabled) {
        await disableAutoLogging(reason);
      }
      return { ok: false, reason };
    }
    throw err;
  }
}

async function listWritableCalendars(interactive = false) {
  const calendars = [];
  let pageToken = "";

  do {
    const params = new URLSearchParams({
      minAccessRole: "writer",
      maxResults: "250"
    });
    if (pageToken) params.set("pageToken", pageToken);

    const data = await calendarFetch(`/users/me/calendarList?${params.toString()}`, { interactive });
    for (const cal of data.items || []) {
      calendars.push({
        id: cal.id,
        summary: cal.summaryOverride || cal.summary,
        primary: Boolean(cal.primary)
      });
    }
    pageToken = data.nextPageToken || "";
  } while (pageToken);

  calendars.sort((a, b) => {
    if (a.primary !== b.primary) return a.primary ? -1 : 1;
    return a.summary.localeCompare(b.summary);
  });

  return calendars;
}

function buildFallbackKey(locationUrl, start) {
  if (!locationUrl || !start) {
    console.warn("Cannot build fallback key: missing location or start time");
    return null;
  }
  const ms = Date.parse(start);
  if (isNaN(ms)) {
    console.warn("Cannot build fallback key: invalid start time");
    return null;
  }
  const minuteBucket = Math.floor(ms / 60000);
  return `${locationUrl.trim()}|${minuteBucket}`;
}

async function fetchExistingEvents(calendarId, timeMinIso, timeMaxIso, interactive = false) {
  const eventsByKey = new Map();
  const eventsByFallbackKey = new Map();
  let latestEventMs = null;
  const latestEventIds = new Set();
  const nowCeilingMs = Date.now() + 10 * 60 * 1000;
  let pageToken = "";

  do {
    const params = new URLSearchParams({
      timeMin: timeMinIso,
      timeMax: timeMaxIso,
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "2500"
    });
    if (pageToken) params.set("pageToken", pageToken);

    const data = await calendarFetch(
      `/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
      { interactive }
    );

    for (const ev of data.items || []) {
      const startIso = ev.start?.dateTime;
      const endIso = ev.end?.dateTime;
      const privKey = ev.extendedProperties?.private?.ytHistoryKey || null;
      const fallback = buildFallbackKey(ev.location, startIso);
      const isYtEvent = Boolean(privKey || (ev.location && /youtu\.?be/i.test(ev.location)));

      const record = {
        id: ev.id,
        summary: ev.summary || "",
        location: ev.location || "",
        description: ev.description || "",
        startIso: startIso || "",
        endIso: endIso || ""
      };

      if (privKey) eventsByKey.set(privKey, record);
      if (fallback) eventsByFallbackKey.set(fallback, record);

      if (isYtEvent && startIso) {
        const ms = Date.parse(startIso);
        if (!isNaN(ms) && ms <= nowCeilingMs) {
          if (latestEventMs === null || ms > latestEventMs) {
            latestEventMs = ms;
            latestEventIds.clear();
            latestEventIds.add(ev.id);
          } else if (ms === latestEventMs) {
            latestEventIds.add(ev.id);
          }
        }
      }
    }

    pageToken = data.nextPageToken || "";
  } while (pageToken);

  return { eventsByKey, eventsByFallbackKey, latestEventMs, latestEventIds };
}

function buildEventBody(item) {
  const watchLine =
    item.watchPercent !== null
      ? `Watch Progress: ~${item.watchPercent}% (${item.loggedFormatted} of ${item.durationFormatted})`
      : `Watch Progress: Not shown (video length: ${item.durationFormatted}, logged as ${item.loggedFormatted})`;

  const descLines = [
    item.channel ? `Channel: ${item.channel}` : null,
    watchLine,
    `URL: ${item.url}`
  ].filter(Boolean);

  return {
    summary: item.title,
    location: item.url,
    description: descLines.join("\n"),
    start: { dateTime: item.startIso },
    end: { dateTime: item.endIso },
    extendedProperties: {
      private: {
        ytHistoryKey: item.dedupeKey,
        ytVideoId: item.videoId
      }
    }
  };
}

function hasEventChanged(existing, eventBody) {
  if ((existing.summary || "") !== (eventBody.summary || "")) return true;
  if ((existing.location || "") !== (eventBody.location || "")) return true;
  if ((existing.description || "") !== (eventBody.description || "")) return true;
  if (Date.parse(existing.startIso) !== Date.parse(eventBody.start.dateTime)) return true;
  if (Date.parse(existing.endIso) !== Date.parse(eventBody.end.dateTime)) return true;
  return false;
}

async function createCalendarEvent(calendarId, eventBody, interactive = false) {
  return calendarFetch(`/calendars/${encodeURIComponent(calendarId)}/events`, {
    method: "POST",
    body: eventBody,
    interactive
  });
}

async function updateCalendarEvent(calendarId, eventId, eventBody, interactive = false) {
  return calendarFetch(
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    {
      method: "PATCH",
      body: eventBody,
      interactive
    }
  );
}

// --- Tab & Scraper Orchestration ---

function waitForTabComplete(tabId, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Timed out loading YouTube History page"));
    }, timeoutMs);

    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };

    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function scrapeTab(tabId, options) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["scraper.js"]
  });

  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: (opts) => window.__ytHistoryScraper.run(opts),
    args: [options]
  });

  console.info(`[YouTube Cal] Scraper returned ${results?.[0]?.result?.items?.length || 0} items from tab ${tabId}`);

  return results?.[0]?.result?.items || [];
}

function dedupeScrapedItems(items) {
  const byKey = new Map();
  for (const item of items) {
    const prev = byKey.get(item.dedupeKey);
    if (!prev || (item.watchPercent ?? -1) > (prev.watchPercent ?? -1)) {
      byKey.set(item.dedupeKey, item);
    }
  }
  return Array.from(byKey.values());
}

/**
 * updateMode:
 *  - "latest": update existing events matching latestEventIds when scraped values changed
 *  - "all": force-update every matched existing event with the freshly scraped values
 */
async function writeEvents(
  calendarId,
  items,
  { eventsByKey, eventsByFallbackKey, latestEventIds = new Set() },
  { interactive = false, updateMode = "latest" } = {}
) {
  const uniqueItems = dedupeScrapedItems(items);
  const ordered = uniqueItems.sort((a, b) => a.startMs - b.startMs);

  let created = 0;
  let updated = 0;
  let skipped = 0;
  let lastLog = 0;

  for (let x = 0; x < ordered.length; x++) {
    if (x < ordered.length - 1 && x > 0 && lastLog > 0 && (x/ordered.length * 100) >= (lastLog + 15)) {
      lastLog = Math.floor(x/ordered.length * 100);
      console.info(`[YouTube Cal] writeEvents progress: ${lastLog}% (${x}/${ordered.length})`);
    }
    const item = ordered[x];
    const fallback = buildFallbackKey(item.url, item.startIso);
    const existing =
      eventsByKey.get(item.dedupeKey) ||
      (fallback ? eventsByFallbackKey.get(fallback) : null);

    const eventBody = buildEventBody(item);

    if (existing) {
      // const shouldForceUpdate = updateMode === "all";
      const shouldUpdateLatest =
        // updateMode === "latest" &&
        // latestEventIds.has(existing.id) &&
        hasEventChanged(existing, eventBody);

      // if (shouldForceUpdate || shouldUpdateLatest) {
      if (shouldUpdateLatest) {
        await updateCalendarEvent(calendarId, existing.id, eventBody, interactive);
        const updatedRecord = {
          id: existing.id,
          summary: eventBody.summary,
          location: eventBody.location,
          description: eventBody.description,
          startIso: eventBody.start.dateTime,
          endIso: eventBody.end.dateTime
        };
        eventsByKey.set(item.dedupeKey, updatedRecord);
        if (fallback) eventsByFallbackKey.set(fallback, updatedRecord);
        updated++;
        await sleep(120);
      } else {
        skipped++;
      }
      continue;
    }

    const createdEv = await createCalendarEvent(calendarId, eventBody, interactive);
    const newRecord = {
      id: createdEv.id,
      summary: eventBody.summary,
      location: eventBody.location,
      description: eventBody.description,
      startIso: eventBody.start.dateTime,
      endIso: eventBody.end.dateTime
    };
    eventsByKey.set(item.dedupeKey, newRecord);
    if (fallback) eventsByFallbackKey.set(fallback, newRecord);
    created++;

    await sleep(120);
  }

  console.info(`[YouTube Cal] writeEvents: created ${created}, updated ${updated}, skipped ${skipped}`);

  return { created, updated, skipped };
}

// Mode 1: Automated background sync (creates new viewings + updates latest stored viewing if changed)
async function runBackgroundSync({ interactive = false } = {}) {
  if (isSyncing) throw new Error("A sync is already in progress.");
  isSyncing = true;

  let tempTabId = null;
  let created = 0;
  let updated = 0;
  let skipped = 0;
  let scraped = [];

  try {
    const settings = await getSettings();
    const check = await verifyAccountAndCalendarAccess(settings, { interactive });
    if (!check.ok) {
      throw new Error(check.reason);
    }

    const nowMs = Date.now();
    const lookbackDays = Math.max(1, Number(settings.lookbackDays) || 14);
    const lookbackCutoffMs = nowMs - lookbackDays * 24 * 60 * 60 * 1000;

    const existingState = await fetchExistingEvents(
      settings.calendarId,
      new Date(lookbackCutoffMs).toISOString(),
      new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
      interactive
    );

    const effectiveCutoffMs = existingState.latestEventMs
      ? Math.max(lookbackCutoffMs, existingState.latestEventMs - 5 * 60 * 1000)
      : lookbackCutoffMs;

    const tab = await chrome.tabs.create({
      url: buildHistoryUrl(check.email),
      active: false
    });
    tempTabId = tab.id;
    await waitForTabComplete(tempTabId);

    scraped = await scrapeTab(tempTabId, {
      autoScroll: true,
      cutoffMs: effectiveCutoffMs
    });

    const inWindow = scraped.filter((item) => item.startMs >= effectiveCutoffMs);
    const writeRes = await writeEvents(
      settings.calendarId,
      inWindow,
      existingState,
      { interactive, updateMode: "latest" }
    );

    created = writeRes.created;
    updated = writeRes.updated;
    skipped = writeRes.skipped;

    const summary = `Background sync: added ${created}, updated ${updated}, skipped ${skipped}.`;
    console.info(summary, writeRes);
    await chrome.storage.local.set({
      lastSyncTime: new Date().toISOString(),
      lastSyncMessage: summary,
      lastSyncIsError: false
    });


  } catch (err) {
    if (err instanceof AccessRevokedError) {
      const settings = await getSettings();
      if (settings.enabled) {
        await disableAutoLogging(`Auto-logging disabled: ${err.message}`);
      }
    }
    console.warn("Background sync failed:", err);
    // throw err;
  } finally {
    if (tempTabId !== null) {
      chrome.tabs.remove(tempTabId).catch(() => {});
    }
    isSyncing = false;

  }
  return { created, updated, skipped, scrapedCount: scraped.length, summary };
}

// Mode 2: Manual sync of everything loaded in the active tab (force-updates all matched viewings)
async function runLoadedDomSync(tabId) {
  if (isSyncing) throw new Error("A sync is already in progress.");
  isSyncing = true;

  let created = 0;
  let updated = 0;
  let skipped = 0;
  let summary = `Started manual sync of tab ${tabId}...`;
  let scraped = [];

  try {
    const settings = await getSettings();
    const check = await verifyAccountAndCalendarAccess(settings, { interactive: true });
    if (!check.ok) {
      throw new Error(check.reason);
    }

    scraped = await scrapeTab(tabId, { autoScroll: false });
    console.info(`[YouTube Cal] Scraped ${scraped.length} items from tab ${tabId}`);

    if (scraped.length === 0) {
      summary = "No items found in the loaded page.";
      console.info(summary);
    } else {
      const minMs = Math.min(...scraped.map((x) => x.startMs)) - 60 * 60 * 1000;
      const maxMs = Math.max(...scraped.map((x) => x.startMs)) + 24 * 60 * 60 * 1000;

      const existingState = await fetchExistingEvents(
        settings.calendarId,
        new Date(minMs).toISOString(),
        new Date(maxMs).toISOString(),
        true
      );
      console.info(`[YouTube Cal] Fetched ${existingState.eventsByKey.size} existing events from calendar ${settings.calendarId}`);

      const writeRes = await writeEvents(
        settings.calendarId,
        scraped,
        existingState,
        { interactive: true, updateMode: "all" }
      );

      created = writeRes.created;
      updated = writeRes.updated;
      skipped = writeRes.skipped;
      console.info(summary, writeRes);
    }

    summary = `Page sync: parsed ${scraped.length}, added ${created}, updated ${updated}.`;
    await chrome.storage.local.set({
      lastSyncTime: new Date().toISOString(),
      lastSyncMessage: summary,
      lastSyncIsError: false
    });
  } catch (err) {
    if (err instanceof AccessRevokedError) {
      const settings = await getSettings();
      if (settings.enabled) {
        await disableAutoLogging(`Auto-logging disabled: ${err.message}`);
      }
    }
    console.warn("Manual sync failed:", err);
    // throw err;
  } finally {
    isSyncing = false;
  }
  return { created, updated, skipped, scrapedCount: scraped.length, summary };
}

// --- Popup Message Handler ---

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case "GET_STATE": {
        let settings = await getSettings();
        const profile = await getPrimaryAccountInfo();

        if (settings.enabled) {
          try {
            await verifyAccountAndCalendarAccess(settings, { interactive: false });
          } catch {
            // Ignore transient offline errors on popup open
          }
          settings = await getSettings();
        } else if (settings.boundAccountEmail && profile.email !== settings.boundAccountEmail) {
          await clearCachedTokens();
          await chrome.storage.local.set({
            boundAccountEmail: profile.email,
            calendarId: ""
          });
          settings = await getSettings();
        }

        await chrome.storage.local.set({ disabledWarning: false });
        await updateToolbarIcon(Boolean(settings.enabled), false);

        const meta = await chrome.storage.local.get([
          "lastSyncTime",
          "lastSyncMessage",
          "lastSyncIsError"
        ]);

        return {
          accountEmail: profile.email,
          historyUrl: buildHistoryUrl(profile.email),
          settings,
          ...meta
        };
      }
      case "SAVE_SETTINGS": {
        const updated = await saveSettings(msg.settings);
        return { settings: updated };
      }
      case "LIST_CALENDARS": {
        const calendars = await listWritableCalendars(Boolean(msg.interactive));
        return { calendars };
      }
      case "SYNC_LOADED_TAB": {
        return await runLoadedDomSync(msg.tabId);
      }
      case "SYNC_BACKGROUND_NOW": {
        return await runBackgroundSync({ interactive: true });
      }
      default:
        throw new Error(`Unknown message type: ${msg.type}`);
    }
  })()
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: err.message }));

  return true;
});