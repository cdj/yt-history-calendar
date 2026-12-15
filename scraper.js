(() => {

  const MONTHS = {
    january: 0, jan: 0,
    february: 1, feb: 1,
    march: 2, mar: 2,
    april: 3, apr: 3,
    may: 4,
    june: 5, jun: 5,
    july: 6, jul: 6,
    august: 7, aug: 7,
    september: 8, sep: 8, sept: 8,
    october: 9, oct: 9,
    november: 10, nov: 10,
    december: 11, dec: 11
  };

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function parseDateHeading(rawText) {
    const text = (rawText || "").replace(/\s+/g, " ").trim();
    if (!text) return null;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    if (/^today$/i.test(text)) return today;
    if (/^yesterday$/i.test(text)) {
      const d = new Date(today);
      d.setDate(d.getDate() - 1);
      return d;
    }

    // Matches "December 11", "Dec 11", "December 11, 2025"
    const match = text.match(/^([A-Za-z]+)\s+(\d{1,2})(?:,\s*(\d{4}))?$/);
    if (!match) return null;

    const monthIdx = MONTHS[match[1].toLowerCase()];
    if (monthIdx === undefined) return null;

    const day = parseInt(match[2], 10);
    let year = match[3] ? parseInt(match[3], 10) : now.getFullYear();

    let candidate = new Date(year, monthIdx, day);
    // If year was omitted and date appears in the future (year rollover), step back 1 year
    if (!match[3] && candidate.getTime() > today.getTime() + 24 * 60 * 60 * 1000) {
      candidate = new Date(year - 1, monthIdx, day);
    }
    return candidate;
  }

  function unwrapUrl(href) {
    try {
      const u = new URL(href, window.location.origin);
      if (u.hostname.includes("google.") && u.pathname === "/url") {
        const q = u.searchParams.get("q") || u.searchParams.get("url");
        if (q) return q;
      }
      return u.href;
    } catch {
      return href;
    }
  }

  function extractVideoInfo(rawHref) {
    const cleaned = unwrapUrl(rawHref);
    try {
      const u = new URL(cleaned);
      if (u.hostname.includes("youtube.com")) {
        if (u.pathname === "/watch" && u.searchParams.get("v")) {
          const id = u.searchParams.get("v");
          return { videoId: id, url: `https://www.youtube.com/watch?v=${id}` };
        }
        const shortsMatch = u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]+)/);
        if (shortsMatch) {
          return {
            videoId: shortsMatch[1],
            url: `https://www.youtube.com/shorts/${shortsMatch[1]}`
          };
        }
      }
      if (u.hostname === "youtu.be") {
        const id = u.pathname.replace(/^\//, "");
        if (id) {
          return { videoId: id, url: `https://www.youtube.com/watch?v=${id}` };
        }
      }
    } catch {
      // ignore invalid URLs
      console.warn("[YouTube Cal] Failed to parse URL:", rawHref);
    }
    return null;
  }

  function parseDurationToSeconds(text) {
    const clean = (text || "").trim();
    if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(clean)) return null;
    const parts = clean.split(":").map((n) => parseInt(n, 10));
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return null;
  }

  function formatDuration(seconds) {
    if (seconds == null || isNaN(seconds)) return "Unknown";
    const s = Math.max(0, Math.round(seconds));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
  }

  function isRedColor(rgbString) {
    const m = (rgbString || "").match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
    if (!m) return false;
    const r = parseInt(m[1], 10);
    const g = parseInt(m[2], 10);
    const b = parseInt(m[3], 10);
    return r >= 170 && g <= 85 && b <= 85;
  }

  function detectWatchPercent(cardEl) {
    const widthEl = cardEl.querySelectorAll("[style*='width']")[0];

    if(widthEl?.style?.width) {
      const pctMatch = widthEl.style.width.match(/(\d+(?:\.\d+)?)%/);
      if (pctMatch) {
        return Math.round(parseFloat(pctMatch[1], 10));
        const pct = parseFloat(pctMatch[1], 10);
        if (!isNaN(pct)) {
          console.info("[YouTube Cal] Found inline width style indicating watch percent:", pct);
          return Math.max(0, Math.min(100, Math.round(pct)));
        } else {
          console.warn("[YouTube Cal] Found width style but failed to parse percentage:", widthEl.style.width);
        }
      } else {
        console.warn("[YouTube Cal] Found width style but no percentage:", widthEl.style.width);
      }
    }
    
    return null;
  }

  function parseLoadedDom() {
    console.info("[YouTube Cal] Parsing DOM for video items...");
    const viewingsRaw = [];
    const viewingDivs = [...document.querySelectorAll("c-wiz[data-show-delete-day] c-wiz[data-show-delete-individual]")];
    console.info(`[YouTube Cal] Found ${viewingDivs.length} viewing divs`);
    viewingDivs.forEach((vDiv) => {
      const ytVideoLinks = [...vDiv.querySelectorAll(
        "a[href*='youtube.com/watch'], a[href*='youtube.com/shorts/'], a[href*='youtu.be/']"
      )];
      // console.info(`[YouTube Cal] Found ${ytVideoLinks.length} YouTube video links in div`, vDiv);
      const ytTitle = ytVideoLinks.filter((a) => (a.parentElement.firstChild?.textContent || "").trim() === "Watched")[0];
      if (ytTitle) {
        const ytCard = ytVideoLinks.filter((a) => a.getAttribute("aria-label")?.startsWith("Play video"))[0];
        const ytChannelLink = vDiv.querySelector("a[href*='youtube.com/channel/'], a[href*='youtube.com/@'], a[href*='youtube.com/c/'], a[href*='youtube.com/user/']");
        const ytDetailsLink = vDiv.querySelector("a[aria-label^='Open details']");
        const progressEl = ytCard ? ytCard.querySelector("[style*='width'][style*='%']") : [];
        // console.info(`[YouTube Cal] Found title link: ${ytTitle.href}, channel link: ${ytChannelLink?.href}, details link: ${ytDetailsLink?.href}`);
        const viewing = {
          el: vDiv,
          date: vDiv.getAttribute("data-date") || "",
          videoTitle: ytTitle ? (ytTitle.innerText || ytTitle.textContent || "").trim() : "",
          videoHref: ytTitle.href || "",
          channelName: ytChannelLink ? (ytChannelLink.innerText || ytChannelLink.textContent || "").trim() : "",
          channelUrl: ytChannelLink ? ytChannelLink.href : "",
          startTimeText: ytDetailsLink ? ytDetailsLink.parentElement.firstChild?.textContent.trim() : "",
          durationText: vDiv.querySelector("[aria-label='Video duration']")?.innerText || "",
          progressEl: progressEl || null
        };
        viewingsRaw.push(viewing);
      } else {
        console.info(
          "[YouTube Cal] Skipping div with no 'Watched' title link", 
          vDiv.querySelectorAll("a[href]")[0]?.parentElement?.firstChild?.textContent
        );
      }
    });

    console.info(`[YouTube Cal] Found ${viewingsRaw.length} applicable raw viewing items`);

    const items = [];

    for (const rawViewing of viewingsRaw) {
      // console.info(`[YouTube Cal] Processing raw viewing: ${rawViewing.videoTitle} (${rawViewing.videoHref})`);
      const videoInfo = extractVideoInfo(rawViewing.videoHref);
      // console.info(`[YouTube Cal] 1. Extracted video info`);
      const durationSeconds = parseDurationToSeconds(rawViewing.durationText);
      // console.info(`[YouTube Cal] 2. Extracted duration`, durationSeconds);
      let watchPercent = null;
      if (rawViewing.progressEl) {
        const pctMatch = rawViewing.progressEl.style?.width.match(/(\d+(?:\.\d+)?)%/);
        if (pctMatch && pctMatch[1]) {
          watchPercent = Math.round(parseFloat(pctMatch[1], 10));
        }
        // console.info(`[YouTube Cal] 3a. Extracted watch percent`, rawViewing.progressEl, pctMatch, watchPercent);
      }

      let loggedSeconds = durationSeconds || 60; // Default 1-min floor when progress/duration is missing
      if (watchPercent !== null && !isNaN(watchPercent) && watchPercent > 0) {
        loggedSeconds = Math.round(loggedSeconds * (watchPercent / 100));
      }
      loggedSeconds = Math.max(60, loggedSeconds); // Ensure at least 1 minute is logged

      // console.info(`[YouTube Cal] 3. Calculated logged seconds: ${loggedSeconds} (duration: ${durationSeconds}, watchPercent: ${watchPercent}%)`);

      const year = parseInt(rawViewing.date.substring(0, 4), 10);
      const month = parseInt(rawViewing.date.substring(4, 6), 10) - 1;
      const day = parseInt(rawViewing.date.substring(6, 8), 10);
      // console.info(`[YouTube Cal] 4a. Parsed date components`, rawViewing.date, year, month, day);
      const timeMatch = rawViewing.startTimeText.match(/\b(\d{1,2}):(\d{2})[\s\u202F\u00A0]*([AP]M)\b/i)
      // console.info(`[YouTube Cal] 4b. Start time`, timeMatch);
      let hours = parseInt(timeMatch[1], 10);
      const minutes = parseInt(timeMatch[2], 10);
      const meridiem = timeMatch[3].toUpperCase();
      if (meridiem === "PM") {
        hours += 12;
      } else if (meridiem === "AM" && hours === 12) {
        hours = 0;
      }
      if (hours === 24) {
        hours = 0;
      }
      const startDate = new Date(
        year,
        month,
        day,
        hours,
        minutes,
        0,
        0
      );
      // console.info(`[YouTube Cal] 4. Parsed start date and time`, startDate);
      const endDate = new Date(startDate.getTime() + loggedSeconds * 1000);
      // console.info(`[YouTube Cal] 4b. Calculated end date and time`, endDate);
      const minuteBucket = Math.floor(startDate.getTime() / 60000);
      const dedupeKey = `${videoInfo.videoId}|${minuteBucket}`;
      // console.info(`[YouTube Cal] 5. Constructed dedupe key: ${dedupeKey}`);

      const item = {
        rawViewing: rawViewing,
        videoId: videoInfo.videoId,
        url: videoInfo.url,
        title: rawViewing.videoTitle || "",
        channel: rawViewing.channelName || "",
        start: startDate,
        startMs: startDate.getTime(),
        startIso: startDate.toISOString(),
        end: endDate,
        endIso: endDate.toISOString(),
        durationSeconds,
        durationFormatted: formatDuration(durationSeconds),
        watchPercent,
        loggedSeconds,
        loggedFormatted: formatDuration(loggedSeconds),
        dedupeKey
      };
      // console.info(`[YouTube Cal] 6. Constructed item`);

      items.push(item);
    }

    console.info(`[YouTube Cal] Parsed ${items.length} video items from DOM`);

    return items;
  }

  function clickLoadMoreIfPresent() {
    const buttons = Array.from(document.querySelectorAll("button, [role='button']"));
    const loadMore = buttons.find((b) => /^load more$/i.test((b.innerText || "").trim()));
    if (loadMore && loadMore.offsetParent !== null) {
      loadMore.click();
      return true;
    }
    return false;
  }

  async function waitForInitialCards(timeoutMs = 12000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const items = parseLoadedDom();
      if (items.length > 0) return items;
      console.info("[YouTube Cal] Waiting for initial cards to load...");
      await sleep(500);
    }
    console.warn("[YouTube Cal] Timeout waiting for initial cards to load.");
    return parseLoadedDom();
  }

  async function run({ autoScroll = false, cutoffMs = null, maxScrolls = 50 } = {}) {
    let items = await waitForInitialCards();
    if (!autoScroll || !cutoffMs) {
      console.info("[YouTube Cal] Auto-scroll disabled or no cutoffMs provided, skipping scrolling.");
    } else {
      let stagnantCycles = 0;
      let lastCount = items.length;

      for (let i = 0; i < maxScrolls; i++) {
        const oldestMs = items.length ? Math.min(...items.map((x) => x.startMs)) : Infinity;
        if (oldestMs < cutoffMs) {
          console.info("[YouTube Cal] Cutoff reached, stopping auto-scroll.");
          break;
        }

        const clicked = clickLoadMoreIfPresent();
        window.scrollTo(0, document.documentElement.scrollHeight);
        await sleep(clicked ? 1800 : 1200);

        items = parseLoadedDom();
        if (items.length === lastCount) {
          stagnantCycles++;
          if (stagnantCycles >= 3) {
            console.info("[YouTube Cal] Stagnant cycles reached, stopping auto-scroll.");
            break;
          }
          console.info(`[YouTube Cal] No new items detected, stagnant cycles: ${stagnantCycles}`);
        } else {
          console.info(`[YouTube Cal] New items detected, total items: ${items.length} (was ${lastCount})`);
          stagnantCycles = 0;
          lastCount = items.length;
        }
      }
    }
    // window.__ytHistoryScraperInitialized = false;

    console.info(`[YouTube Cal] Scraper finished, total items: ${items.length}`);

    return { items };
  }

  window.__ytHistoryScraper = { run, parseLoadedDom };
})();