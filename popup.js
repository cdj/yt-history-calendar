const statePill = document.getElementById("statePill");
const accountEmailEl = document.getElementById("accountEmail");
const enableEl = document.getElementById("enableBgSync");
const freqEl = document.getElementById("checkFrequencyHours");
const lookbackEl = document.getElementById("lookbackDays");
const calendarEl = document.getElementById("calendarSelect");
const refreshCalBtn = document.getElementById("refreshCalendarsBtn");
const syncLoadedBtn = document.getElementById("syncLoadedBtn");
const syncNowBtn = document.getElementById("syncNowBtn");
const openHistoryBtn = document.getElementById("openHistoryBtn");
const statusBox = document.getElementById("statusBox");

let activeHistoryTabId = null;
let currentHistoryUrl = "https://myactivity.google.com/product/youtube?hl=en";

function setStatus(text, isError = false) {
  statusBox.textContent = text;
  statusBox.classList.toggle("error", isError);
}

function updateStatePill(enabled) {
  statePill.textContent = enabled ? "ON" : "OFF";
  statePill.classList.toggle("on", enabled);
  statePill.classList.toggle("off", !enabled);
  syncNowBtn.disabled = !enabled;
}

function sendMessage(payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(payload, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (!response?.ok) {
        reject(new Error(response?.error || "Unknown error"));
      } else {
        resolve(response.data);
      }
    });
  });
}

async function persistCurrentSettings() {
  const settings = {
    enabled: enableEl.checked,
    checkFrequencyHours: Math.max(1, parseInt(freqEl.value, 10) || 24),
    lookbackDays: Math.max(1, parseInt(lookbackEl.value, 10) || 14),
    calendarId: calendarEl.value
  };
  try {
    const res = await sendMessage({ type: "SAVE_SETTINGS", settings });
    updateStatePill(Boolean(res.settings.enabled));
  } catch (err) {
    // Revert toggle if enabling failed validation (e.g., no calendar selected)
    enableEl.checked = false;
    updateStatePill(false);
    setStatus(err.message, true);
  }
}

async function populateCalendars(selectedId, interactive = false) {
  calendarEl.innerHTML = `<option value="">Loading calendars...</option>`;
  try {
    const { calendars } = await sendMessage({ type: "LIST_CALENDARS", interactive });
    calendarEl.innerHTML = "";

    if (!calendars.length) {
      calendarEl.innerHTML = `<option value="">No writable calendars found</option>`;
      setStatus("No writable calendars found.");
      return;
    }

    for (const cal of calendars) {
      const opt = document.createElement("option");
      opt.value = cal.id;
      opt.textContent = cal.primary ? `${cal.summary} (Primary)` : cal.summary;
      calendarEl.appendChild(opt);
    }

    if (selectedId && calendars.some((c) => c.id === selectedId)) {
      calendarEl.value = selectedId;
    } else {
      calendarEl.value = calendars[0].id;
      await persistCurrentSettings();
    }
    setStatus("Writable calendars loaded.");
  } catch (err) {
    calendarEl.innerHTML = `<option value="">-- Click "Load / Refresh" to sign in --</option>`;
    if (interactive) {
      setStatus(`Auth error: ${err.message}`, true);
    }
  }
}

async function detectActiveHistoryTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const isHistoryPage = Boolean(
    tab?.url && tab.url.startsWith("https://myactivity.google.com/product/youtube")
  );
  activeHistoryTabId = isHistoryPage ? tab.id : null;
  syncLoadedBtn.disabled = !isHistoryPage;
  // syncLoadedBtn.title = isHistoryPage
  //   ? "Parse all videos currently loaded on this page and log any missing ones"
  //   : "Open your YouTube History page first to use this";
  syncLoadedBtn.title = isHistoryPage
    ? "Parse all videos loaded on this page, add missing ones, and force-update existing ones"
    : "Open your YouTube History page first to use this";
}

function setBusy(busy) {
  syncNowBtn.disabled = busy;
  syncLoadedBtn.disabled = busy || !activeHistoryTabId;
  refreshCalBtn.disabled = busy;
}

async function init() {
  await detectActiveHistoryTab();

  const state = await sendMessage({ type: "GET_STATE" });
  currentHistoryUrl = state.historyUrl || currentHistoryUrl;

  if (state.accountEmail) {
    accountEmailEl.textContent = state.accountEmail;
    accountEmailEl.title = state.accountEmail;
  } else {
    accountEmailEl.textContent = "Not signed into Chrome";
    enableEl.disabled = true;
    syncNowBtn.disabled = true;
    syncLoadedBtn.disabled = true;
  }

  enableEl.checked = Boolean(state.settings.enabled);
  updateStatePill(Boolean(state.settings.enabled));
  freqEl.value = state.settings.checkFrequencyHours;
  lookbackEl.value = state.settings.lookbackDays;

  if (state.lastSyncMessage) {
    const timeLabel = state.lastSyncTime
      ? new Date(state.lastSyncTime).toLocaleString()
      : "";
    setStatus(
      `${state.lastSyncMessage}${timeLabel ? ` (${timeLabel})` : ""}`,
      Boolean(state.lastSyncIsError)
    );
  }

  if (state.accountEmail) {
    await populateCalendars(state.settings.calendarId, false);
  }
}

enableEl.addEventListener("change", () => persistCurrentSettings());
freqEl.addEventListener("change", () => persistCurrentSettings());
lookbackEl.addEventListener("change", () => persistCurrentSettings());
calendarEl.addEventListener("change", () => persistCurrentSettings());

refreshCalBtn.addEventListener("click", async () => {
  setStatus("Authenticating with Google Calendar...");
  await populateCalendars(calendarEl.value, true);
  // setStatus("Writable calendars loaded.");
});

syncLoadedBtn.addEventListener("click", async () => {
  if (!activeHistoryTabId) return;
  if (!calendarEl.value) {
    setStatus("Select a target calendar first.", true);
    return;
  }
  setBusy(true);
  // setStatus("Parsing loaded DOM and syncing missing events...");
  setStatus("Parsing loaded DOM and updating/adding events...");
  try {
    const res = await sendMessage({ type: "SYNC_LOADED_TAB", tabId: activeHistoryTabId });
    setStatus(res.summary);
  } catch (err) {
    setStatus(`Sync failed: ${err.message}`, true);
    const refreshed = await sendMessage({ type: "GET_STATE" });
    enableEl.checked = Boolean(refreshed.settings.enabled);
    updateStatePill(Boolean(refreshed.settings.enabled));
  } finally {
    setBusy(false);
  }
});

syncNowBtn.addEventListener("click", async () => {
  if (!calendarEl.value) {
    setStatus("Select a target calendar first.", true);
    return;
  }
  setBusy(true);
  setStatus("Opening background tab and syncing new history...");
  try {
    const res = await sendMessage({ type: "SYNC_BACKGROUND_NOW" });
    setStatus(res.summary);
  } catch (err) {
    setStatus(`Sync failed: ${err.message}`, true);
    const refreshed = await sendMessage({ type: "GET_STATE" });
    enableEl.checked = Boolean(refreshed.settings.enabled);
    updateStatePill(Boolean(refreshed.settings.enabled));
  } finally {
    setBusy(false);
  }
});

openHistoryBtn.addEventListener("click", () => {
  chrome.tabs.create({ url: currentHistoryUrl });
});

init().catch((err) => setStatus(err.message, true));