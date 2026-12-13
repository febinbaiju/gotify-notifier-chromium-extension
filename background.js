let logQueue = Promise.resolve();
let messageQueue = Promise.resolve();

function addLog(type, text) {
  const timeStr = new Date().toLocaleTimeString();
  console.log(`[Gotify SW ${type.toUpperCase()}] ${text}`);
  logQueue = logQueue
    .then(async () => {
      const result = await chrome.storage.local.get({ logs: [] });
      const logs = result.logs || [];
      logs.push({ time: timeStr, type, text });
      if (logs.length > 50) logs.shift();
      await chrome.storage.local.set({ logs });
    })
    .catch((err) => {
      console.error("[Gotify SW] Failed to write log:", err);
    });
}

function getNotificationPermissionLevel() {
  return new Promise((resolve) => {
    if (!chrome.notifications?.getPermissionLevel) {
      resolve("unknown");
      return;
    }
    chrome.notifications.getPermissionLevel((level) => {
      resolve(level || "unknown");
    });
  });
}

async function dispatchDesktopNotification({
  title,
  message,
  priority = 1,
  silent = false,
}) {
  if (!chrome.notifications?.create) {
    return {
      ok: false,
      permissionLevel: "unavailable",
      error: "chrome.notifications API is unavailable.",
    };
  }

  const permissionLevel = await getNotificationPermissionLevel();
  if (permissionLevel === "denied") {
    return {
      ok: false,
      permissionLevel,
      error: "Chrome notification permission is denied for this extension.",
    };
  }

  const notificationId = `gotify-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
  const options = {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icon.png"),
    title: title || "Gotify Notification",
    message: message || "",
    priority,
    silent: Boolean(silent),
  };

  return new Promise((resolve) => {
    try {
      chrome.notifications.create(notificationId, options, (createdId) => {
        if (chrome.runtime.lastError) {
          resolve({
            ok: false,
            permissionLevel,
            error: chrome.runtime.lastError.message,
          });
          return;
        }
        resolve({
          ok: true,
          permissionLevel,
          id: createdId || notificationId,
        });
      });
    } catch (err) {
      resolve({
        ok: false,
        permissionLevel,
        error: err.message,
      });
    }
  });
}

function updateActionBadge(status) {
  if (!chrome.action?.setBadgeText) return;

  if (status === "Connected") {
    chrome.action.setBadgeText({ text: "" }).catch(() => {});
  } else if (status === "Connecting") {
    chrome.action.setBadgeText({ text: "..." }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: "#fbbf24" }).catch(() => {});
  } else if (status === "Unconfigured") {
    chrome.action.setBadgeText({ text: "!" }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: "#7aa2f7" }).catch(() => {});
  } else {
    chrome.action.setBadgeText({ text: "!" }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: "#f87171" }).catch(() => {});
  }
}

const OFFSCREEN_DOCUMENT_PATH = "offscreen.html";
let creatingOffscreen = null;

async function hasOffscreenDocument() {
  if (typeof chrome.runtime?.getContexts === "function") {
    const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl],
    });
    if (contexts.length > 0) {
      return true;
    }
  }

  if (typeof chrome.offscreen?.hasDocument === "function") {
    return await chrome.offscreen.hasDocument();
  }

  return false;
}

async function ensureOffscreen() {
  try {
    if (!chrome.offscreen) {
      throw new Error('Missing "offscreen" permission in manifest.json');
    }

    if (await hasOffscreenDocument()) {
      return { created: false };
    }

    if (creatingOffscreen) {
      await creatingOffscreen;
      return { created: true };
    }

    const createPromise = chrome.offscreen.createDocument({
      url: OFFSCREEN_DOCUMENT_PATH,
      reasons: ["IFRAME_SCRIPTING"],
      justification:
        "Keep Gotify WebSocket connection alive to receive notifications",
    });
    creatingOffscreen = createPromise;

    try {
      await createPromise;
      addLog("info", "Offscreen document created successfully.");
      return { created: true };
    } finally {
      if (creatingOffscreen === createPromise) {
        creatingOffscreen = null;
      }
    }
  } catch (err) {
    if (err?.message?.startsWith("Only a single offscreen document")) {
      return { created: false };
    }
    addLog("warn", `Offscreen document setup status: ${err.message}`);
    return { created: false };
  }
}

// Initialize badge and ensure offscreen document exists when service worker starts
chrome.storage.local.get({ wsStatus: "Unconfigured" }, ({ wsStatus }) => {
  updateActionBadge(wsStatus);
});
ensureOffscreen();

chrome.runtime.onInstalled.addListener(async (details) => {
  addLog("info", "Gotify extension installed / updated.");
  const { gotifyUrl, appToken } = await chrome.storage.local.get([
    "gotifyUrl",
    "appToken",
  ]);
  if (!gotifyUrl || !appToken) {
    await chrome.storage.local.set({ wsStatus: "Unconfigured" });
    updateActionBadge("Unconfigured");
    if (details.reason === "install") {
      chrome.runtime.openOptionsPage().catch(() => {});
    }
  }
  ensureOffscreen();
});

chrome.runtime.onStartup.addListener(() => {
  addLog("info", "Browser started up.");
  ensureOffscreen();
});

// Alarm keep-alive to keep service worker & offscreen document responsive
chrome.alarms.create("keepalive", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "keepalive") {
    ensureOffscreen();
    chrome.runtime.sendMessage({ type: "ping" }).catch(() => {
      // Ignore if offscreen document isn't listening yet
    });
  }
});

chrome.notifications.onClicked.addListener(() => {
  const popupUrl = chrome.runtime.getURL("popup.html");

  chrome.tabs.query({}, (tabs) => {
    const existing = tabs.find((tab) => tab.url === popupUrl);
    if (existing) {
      chrome.tabs.update(existing.id, { active: true });
    } else {
      chrome.tabs.create({ url: popupUrl });
    }
  });
});

// Relay saved URL/token changes from chrome.storage.local to the offscreen document
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (!changes.gotifyUrl && !changes.appToken) return;

  chrome.storage.local.get({ gotifyUrl: "", appToken: "" }, async (cfg) => {
    const gotifyUrl = String(cfg.gotifyUrl || "").trim();
    const appToken = String(cfg.appToken || "").trim();

    if (!gotifyUrl || !appToken) {
      if (await hasOffscreenDocument()) {
        chrome.runtime
          .sendMessage({ type: "apply-config", gotifyUrl: "", appToken: "" })
          .catch(() => {});
      } else {
        chrome.storage.local.set({ wsStatus: "Unconfigured" });
        updateActionBadge("Unconfigured");
      }
      return;
    }

    const { created } = await ensureOffscreen();
    if (!created) {
      chrome.runtime
        .sendMessage({ type: "apply-config", gotifyUrl, appToken })
        .catch(() => {});
    }
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "get-config") {
    chrome.storage.local
      .get({ gotifyUrl: "", appToken: "" })
      .then((cfg) => {
        sendResponse({
          gotifyUrl: String(cfg.gotifyUrl || "").trim(),
          appToken: String(cfg.appToken || "").trim(),
        });
      })
      .catch(() => {
        sendResponse({ gotifyUrl: "", appToken: "" });
      });
    return true;
  }

  if (msg.type === "ensure-offscreen") {
    ensureOffscreen().then(() => sendResponse({ status: "ok" }));
    return true;
  }

  if (msg.type === "force-reconnect") {
    addLog("info", "Processing manual reconnect request...");
    Promise.all([
      chrome.storage.local.get({ gotifyUrl: "", appToken: "" }),
      ensureOffscreen(),
    ]).then(([cfg, { created }]) => {
      if (!created) {
        chrome.runtime
          .sendMessage({
            type: "connect-websocket",
            gotifyUrl: String(cfg.gotifyUrl || "").trim(),
            appToken: String(cfg.appToken || "").trim(),
          })
          .catch(() => {});
      }
    });
    sendResponse({ status: "ok" });
    return false;
  }

  if (msg.type === "add-log") {
    addLog(msg.level || "info", msg.text || "");
    sendResponse({ status: "ok" });
    return false;
  }

  if (msg.type === "set-status") {
    chrome.storage.local.set({ wsStatus: msg.status });
    updateActionBadge(msg.status);
    sendResponse({ status: "ok" });
    return false;
  }

  if (msg.type === "gotify-message") {
    messageQueue = messageQueue
      .then(async () => {
        const stored = await chrome.storage.local.get({
          messages: [],
          notificationsEnabled: true,
          silentNotifications: false,
          minPriority: 0,
        });

        const parsedPriority = Number(msg.priority);
        const priority = Number.isFinite(parsedPriority) ? parsedPriority : 0;
        const parsedTime = msg.date ? Date.parse(msg.date) : NaN;
        const timestamp = Number.isFinite(parsedTime) ? parsedTime : Date.now();

        const entry = {
          id: msg.id ?? timestamp,
          title: msg.title || "Gotify",
          message: msg.message || "",
          priority,
          time: timestamp,
        };

        const messages = Array.isArray(stored.messages) ? stored.messages : [];
        messages.unshift(entry);
        if (messages.length > 25) {
          messages.length = 25;
        }

        const displayMsg = msg.title
          ? `${msg.title}: ${msg.message || ""}`
          : msg.message || "";

        await chrome.storage.local.set({
          lastMessage: msg.message || displayMsg,
          lastMessageTitle: entry.title,
          lastMessageTime: timestamp,
          messages,
        });

        const minPriority = Number(stored.minPriority) || 0;
        if (stored.notificationsEnabled !== false && priority >= minPriority) {
          const notifResult = await dispatchDesktopNotification({
            title: msg.title || "Gotify Notification",
            message: msg.message || "",
            priority: priority >= 8 ? 2 : 1,
            silent: Boolean(stored.silentNotifications),
          });
          if (notifResult.ok) {
            addLog(
              "success",
              `Dispatched desktop notification: "${entry.title}" (permission: ${notifResult.permissionLevel})`
            );
          } else {
            addLog(
              "error",
              `Failed to display notification for "${entry.title}": ${notifResult.error}`
            );
          }
        } else {
          addLog(
            "info",
            `Stored message "${entry.title}" (desktop popup muted or below priority ${minPriority}).`
          );
        }

        chrome.tabs.query({}, (tabs) => {
          for (const tab of tabs) {
            if (tab.id && tab.url?.startsWith("http")) {
              chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
            }
          }
        });
      })
      .catch((err) => {
        console.error("[Gotify SW] Failed to handle message:", err);
      })
      .finally(() => {
        sendResponse({ status: "done" });
      });

    return true;
  }

  if (msg.type === "test-notification") {
    addLog("info", "Triggering local test notification...");
    dispatchDesktopNotification({
      title: "Gotify Test Notification",
      message: "If you see this, native desktop notifications are working!",
      priority: 1,
      silent: false,
    })
      .then((result) => {
        if (result.ok) {
          addLog(
            "success",
            `Test notification dispatched (id: ${result.id}, permission: ${result.permissionLevel}).`
          );
        } else {
          addLog("error", `Test notification failed: ${result.error}`);
        }
        sendResponse(result);
      })
      .catch((err) => {
        sendResponse({ ok: false, error: err.message });
      });
    return true;
  }

  if (msg.type === "pong") {
    sendResponse({ status: "ok" });
    return false;
  }
});
