const hostBtn = document.getElementById("hostBtn");
const statusBadge = document.getElementById("statusBadge");
const statusText = document.getElementById("statusText");
const optionsBtn = document.getElementById("optionsBtn");
const setupCard = document.getElementById("setupCard");
const setupOptionsBtn = document.getElementById("setupOptionsBtn");
const popupBanner = document.getElementById("popupBanner");
const popupBannerMsg = document.getElementById("popupBannerMsg");

const tabMessagesBtn = document.getElementById("tabMessagesBtn");
const tabLogsBtn = document.getElementById("tabLogsBtn");
const panelMessages = document.getElementById("panelMessages");
const panelLogs = document.getElementById("panelLogs");
const msgCountBadge = document.getElementById("msgCountBadge");
const logCountBadge = document.getElementById("logCountBadge");

const messagesContainer = document.getElementById("messagesContainer");
const logConsole = document.getElementById("logConsole");
const clearLogsBtn = document.getElementById("clearLogsBtn");

const copyBtn = document.getElementById("copyBtn");
const reconnectBtn = document.getElementById("reconnectBtn");
const testBtn = document.getElementById("testBtn");

let state = {
  gotifyUrl: "",
  appToken: "",
  wsStatus: "Unconfigured",
  messages: [],
  lastMessage: "",
  lastMessageTitle: "",
  lastMessageTime: null,
  logs: [],
};

let popupBannerTimer = null;

function showPopupBanner(type, text, durationMs = 7000) {
  popupBanner.className = `banner visible banner-${type}`;
  popupBannerMsg.textContent = text;
  if (popupBannerTimer) clearTimeout(popupBannerTimer);
  if (durationMs > 0) {
    popupBannerTimer = setTimeout(() => {
      popupBanner.className = "banner";
      popupBannerMsg.textContent = "";
    }, durationMs);
  }
}

function openOptions() {
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage().catch(() => {
      chrome.tabs.create({ url: chrome.runtime.getURL("options.html") });
    });
  } else {
    chrome.tabs.create({ url: chrome.runtime.getURL("options.html") });
  }
}

function isConfigured() {
  const urlCheck = GotifyUtils.validateServerUrl(state.gotifyUrl);
  return urlCheck.valid && Boolean(String(state.appToken || "").trim());
}

function updateHeaderUI() {
  const urlCheck = GotifyUtils.validateServerUrl(state.gotifyUrl);
  const configured = isConfigured();

  if (urlCheck.valid) {
    hostBtn.textContent = urlCheck.host;
    hostBtn.title = `${urlCheck.httpUrl} — Click to edit in Options`;
  } else {
    hostBtn.textContent = "Not configured — Set URL";
    hostBtn.title = "Open Options to configure your Gotify server";
  }

  setupCard.style.display = configured ? "none" : "flex";
  reconnectBtn.disabled = !configured;

  const status = configured ? state.wsStatus : "Unconfigured";
  statusBadge.className = "status-pill";
  if (status === "Connected") {
    statusBadge.classList.add("status-connected");
    statusText.textContent = "Connected";
  } else if (status === "Connecting") {
    statusBadge.classList.add("status-connecting");
    statusText.textContent = "Connecting...";
  } else if (status === "Unconfigured") {
    statusBadge.classList.add("status-unconfigured");
    statusText.textContent = "Setup Needed";
  } else {
    statusBadge.classList.add("status-disconnected");
    statusText.textContent = status || "Disconnected";
  }
}

function getNormalizedMessages() {
  if (Array.isArray(state.messages) && state.messages.length > 0) {
    return state.messages;
  }
  if (state.lastMessage) {
    return [
      {
        id: "legacy",
        title: state.lastMessageTitle || "Gotify",
        message: state.lastMessage,
        priority: 0,
        time: state.lastMessageTime || null,
      },
    ];
  }
  return [];
}

function formatCopyPayload(entry) {
  if (!entry) return "";
  return entry.title && entry.title !== "Gotify"
    ? `${entry.title}\n${entry.message}`
    : entry.message;
}

function priorityBadgeHtml(priority) {
  const num = Number(priority) || 0;
  if (num >= 8) {
    return '<span class="priority-badge priority-high">High</span>';
  }
  if (num >= 4) {
    return '<span class="priority-badge priority-med">Med</span>';
  }
  return "";
}

function renderMessages() {
  const list = getNormalizedMessages();
  msgCountBadge.textContent = String(list.length);
  copyBtn.disabled = list.length === 0;

  if (list.length === 0) {
    const configured = isConfigured();
    const emptyTitle = configured ? "No messages yet" : "No server connected";
    const emptyDesc = configured
      ? "Incoming pushes from your Gotify server will appear here."
      : "Configure your server URL and client token in Options first.";

    messagesContainer.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-title">${GotifyUtils.escapeHtml(emptyTitle)}</div>
        <div class="empty-state-desc">${GotifyUtils.escapeHtml(emptyDesc)}</div>
      </div>
    `;
    return;
  }

  const latest = list[0];
  const latestRel = latest.time ? GotifyUtils.formatRelativeTime(latest.time) : "";
  const latestExact = latest.time ? new Date(latest.time).toLocaleString() : "";

  let html = `
    <div class="section-header">
      <span>Latest Message</span>
      <button type="button" id="clearMsgsBtn" class="section-link">Clear history</button>
    </div>
    <article class="featured-msg">
      <div class="msg-meta">
        <div class="msg-title-row">
          <span class="msg-title">${GotifyUtils.escapeHtml(latest.title || "Gotify")}</span>
          ${priorityBadgeHtml(latest.priority)}
        </div>
        ${
          latestRel
            ? `<span class="msg-time" title="${GotifyUtils.escapeHtml(latestExact)}">${GotifyUtils.escapeHtml(latestRel)}</span>`
            : ""
        }
      </div>
      <div class="msg-body">${GotifyUtils.escapeHtml(latest.message || "")}</div>
    </article>
  `;

  if (list.length > 1) {
    html += `
      <div class="section-header" style="margin-top: 2px;">
        <span>Recent History</span>
        <span style="font-size: 10.5px; text-transform: none; color: var(--text-muted);">Click item to copy</span>
      </div>
      <div class="history-list">
        ${list
          .slice(1)
          .map((item, idx) => {
            const rel = item.time ? GotifyUtils.formatRelativeTime(item.time) : "";
            const exact = item.time ? new Date(item.time).toLocaleString() : "";
            return `
              <div class="history-item" data-index="${idx + 1}" title="Click to copy message">
                <div class="msg-meta">
                  <div class="msg-title-row">
                    <span class="msg-title" style="font-size: 12px;">${GotifyUtils.escapeHtml(item.title || "Gotify")}</span>
                    ${priorityBadgeHtml(item.priority)}
                  </div>
                  ${
                    rel
                      ? `<span class="msg-time" title="${GotifyUtils.escapeHtml(exact)}">${GotifyUtils.escapeHtml(rel)}</span>`
                      : ""
                  }
                </div>
                <div class="history-item-body">${GotifyUtils.escapeHtml(item.message || "")}</div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  messagesContainer.innerHTML = html;

  const clearMsgsBtn = document.getElementById("clearMsgsBtn");
  if (clearMsgsBtn) {
    clearMsgsBtn.addEventListener("click", () => {
      chrome.storage.local.set({
        messages: [],
        lastMessage: "",
        lastMessageTitle: "",
        lastMessageTime: null,
      });
    });
  }

  messagesContainer.querySelectorAll(".history-item").forEach((el) => {
    el.addEventListener("click", () => {
      const idx = Number(el.dataset.index);
      const item = list[idx];
      const text = formatCopyPayload(item);
      if (!text) return;

      navigator.clipboard.writeText(text).then(() => {
        const timeEl = el.querySelector(".msg-time");
        if (timeEl) {
          const prev = timeEl.textContent;
          timeEl.textContent = "Copied!";
          timeEl.style.color = "var(--success)";
          setTimeout(() => {
            timeEl.textContent = prev;
            timeEl.style.color = "";
          }, 1200);
        }
      });
    });
  });
}

function renderLogs() {
  const logs = Array.isArray(state.logs) ? state.logs : [];
  logCountBadge.textContent = String(logs.length);

  if (logs.length === 0) {
    logConsole.innerHTML =
      '<div class="log-entry"><span class="log-time">[System]</span> <span class="log-info">No connection events recorded yet.</span></div>';
    return;
  }

  logConsole.innerHTML = logs
    .map((log) => {
      let typeClass = "log-info";
      if (log.type === "warn") typeClass = "log-warn";
      if (log.type === "error") typeClass = "log-error";
      if (log.type === "success") typeClass = "log-success";

      return `<div class="log-entry"><span class="log-time">[${GotifyUtils.escapeHtml(
        log.time || ""
      )}]</span> <span class="${typeClass}">${GotifyUtils.escapeHtml(
        log.text || ""
      )}</span></div>`;
    })
    .join("");

  logConsole.scrollTop = logConsole.scrollHeight;
}

function switchTab(tab) {
  const isMessages = tab === "messages";
  tabMessagesBtn.classList.toggle("active", isMessages);
  tabLogsBtn.classList.toggle("active", !isMessages);
  tabMessagesBtn.setAttribute("aria-selected", String(isMessages));
  tabLogsBtn.setAttribute("aria-selected", String(!isMessages));
  panelMessages.classList.toggle("active", isMessages);
  panelLogs.classList.toggle("active", !isMessages);

  if (!isMessages) {
    logConsole.scrollTop = logConsole.scrollHeight;
  }
}

// Navigation & Actions
hostBtn.addEventListener("click", openOptions);
optionsBtn.addEventListener("click", openOptions);
setupOptionsBtn.addEventListener("click", openOptions);

tabMessagesBtn.addEventListener("click", () => switchTab("messages"));
tabLogsBtn.addEventListener("click", () => switchTab("logs"));

copyBtn.addEventListener("click", () => {
  const list = getNormalizedMessages();
  const payload = formatCopyPayload(list[0]);
  if (!payload) return;

  navigator.clipboard.writeText(payload).then(() => {
    copyBtn.textContent = "Copied!";
    setTimeout(() => {
      copyBtn.textContent = "Copy Latest";
    }, 1500);
  });
});

reconnectBtn.addEventListener("click", () => {
  if (!isConfigured()) {
    openOptions();
    return;
  }
  reconnectBtn.textContent = "Connecting...";
  reconnectBtn.disabled = true;
  chrome.runtime.sendMessage({ type: "force-reconnect" }).catch(() => {});
  setTimeout(() => {
    reconnectBtn.textContent = "Reconnect";
    reconnectBtn.disabled = !isConfigured();
  }, 1200);
});

testBtn.addEventListener("click", async () => {
  testBtn.disabled = true;
  testBtn.textContent = "Sending...";
  try {
    const res = await chrome.runtime.sendMessage({ type: "test-notification" });
    if (res && res.ok) {
      testBtn.textContent = "Sent!";
      showPopupBanner(
        "info",
        `Sent to Chrome (permission: ${res.permissionLevel}). If hidden on macOS, enable "Google Chrome" & "Google Chrome Helper (Alerts)" in System Settings → Notifications and disable Focus/DND.`,
        10000
      );
    } else {
      testBtn.textContent = "Failed";
      showPopupBanner(
        "error",
        `Notification error: ${res?.error || "Unknown error"}`
      );
    }
  } catch (err) {
    testBtn.textContent = "Failed";
    showPopupBanner("error", `Failed to reach background worker: ${err.message}`);
  } finally {
    setTimeout(() => {
      testBtn.disabled = false;
      testBtn.textContent = "Test Alert";
    }, 1200);
  }
});

clearLogsBtn.addEventListener("click", () => {
  chrome.storage.local.set({ logs: [] });
});

// Initial load
chrome.storage.local.get(
  {
    gotifyUrl: "",
    appToken: "",
    wsStatus: "Unconfigured",
    messages: [],
    lastMessage: "",
    lastMessageTitle: "",
    lastMessageTime: null,
    logs: [],
  },
  (data) => {
    state = { ...state, ...data };
    updateHeaderUI();
    renderMessages();
    renderLogs();
  }
);

// React live to storage changes
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;

  let headerDirty = false;
  let messagesDirty = false;
  let logsDirty = false;

  if (changes.gotifyUrl) {
    state.gotifyUrl = changes.gotifyUrl.newValue || "";
    headerDirty = true;
    messagesDirty = true;
  }
  if (changes.appToken) {
    state.appToken = changes.appToken.newValue || "";
    headerDirty = true;
    messagesDirty = true;
  }
  if (changes.wsStatus) {
    state.wsStatus = changes.wsStatus.newValue || "Disconnected";
    headerDirty = true;
  }
  if (changes.messages) {
    state.messages = changes.messages.newValue || [];
    messagesDirty = true;
  }
  if (changes.lastMessage) {
    state.lastMessage = changes.lastMessage.newValue || "";
    messagesDirty = true;
  }
  if (changes.lastMessageTitle) {
    state.lastMessageTitle = changes.lastMessageTitle.newValue || "";
    messagesDirty = true;
  }
  if (changes.lastMessageTime) {
    state.lastMessageTime = changes.lastMessageTime.newValue || null;
    messagesDirty = true;
  }
  if (changes.logs) {
    state.logs = changes.logs.newValue || [];
    logsDirty = true;
  }

  if (headerDirty) updateHeaderUI();
  if (messagesDirty) renderMessages();
  if (logsDirty) renderLogs();
});

// Keep relative timestamps fresh while popup stays open
setInterval(() => {
  if (getNormalizedMessages().length > 0) {
    renderMessages();
  }
}, 30000);
