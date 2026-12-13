const settingsForm = document.getElementById("settingsForm");
const gotifyUrlInput = document.getElementById("gotifyUrl");
const appTokenInput = document.getElementById("appToken");
const toggleTokenBtn = document.getElementById("toggleTokenBtn");
const eyeIcon = document.getElementById("eyeIcon");
const urlError = document.getElementById("urlError");
const tokenError = document.getElementById("tokenError");
const wsPreview = document.getElementById("wsPreview");
const statusBanner = document.getElementById("statusBanner");
const bannerMessage = document.getElementById("bannerMessage");
const testBtn = document.getElementById("testBtn");
const saveBtn = document.getElementById("saveBtn");
const clearConfigBtn = document.getElementById("clearConfigBtn");
const statusPill = document.getElementById("statusPill");
const statusText = document.getElementById("statusText");

const notificationsEnabledInput = document.getElementById("notificationsEnabled");
const silentNotificationsInput = document.getElementById("silentNotifications");
const minPrioritySelect = document.getElementById("minPriority");

let clearConfirmTimeout = null;
let awaitingClearConfirm = false;
let savedServerUrl = "";
let savedAppToken = "";

const EYE_OPEN_SVG = `
  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
  <circle cx="12" cy="12" r="3"></circle>
`;

const EYE_OFF_SVG = `
  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path>
  <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path>
  <line x1="1" y1="1" x2="23" y2="23"></line>
`;

function updateStatusBadge(status) {
  statusPill.className = "status-pill";
  if (status === "Connected") {
    statusPill.classList.add("status-connected");
    statusText.textContent = "Connected";
  } else if (status === "Connecting") {
    statusPill.classList.add("status-connecting");
    statusText.textContent = "Connecting...";
  } else if (status === "Unconfigured") {
    statusPill.classList.add("status-unconfigured");
    statusText.textContent = "Setup Needed";
  } else {
    statusPill.classList.add("status-disconnected");
    statusText.textContent = status || "Disconnected";
  }
}

function showBanner(type, message) {
  statusBanner.className = `banner visible banner-${type}`;
  bannerMessage.textContent = message;
}

function hideBanner() {
  statusBanner.className = "banner";
  bannerMessage.textContent = "";
}

function setFieldError(inputEl, errorEl, message) {
  if (message) {
    inputEl.classList.add("is-invalid");
    errorEl.textContent = message;
    errorEl.classList.add("visible");
  } else {
    inputEl.classList.remove("is-invalid");
    errorEl.textContent = "";
    errorEl.classList.remove("visible");
  }
}

function updateWsPreview() {
  const raw = gotifyUrlInput.value.trim();
  if (!raw) {
    wsPreview.innerHTML = 'Include <code>http://</code> or <code>https://</code> (and port if needed).';
    return;
  }

  const result = GotifyUtils.validateServerUrl(raw);
  if (result.valid) {
    wsPreview.innerHTML = `WebSocket stream: <code>${GotifyUtils.escapeHtml(result.wsBase)}/stream</code>`;
  } else {
    wsPreview.innerHTML = 'Include <code>http://</code> or <code>https://</code> (and port if needed).';
  }
}

function validateForm() {
  const urlCheck = GotifyUtils.validateServerUrl(gotifyUrlInput.value);
  const token = appTokenInput.value.trim();

  setFieldError(gotifyUrlInput, urlError, urlCheck.valid ? "" : urlCheck.error);
  setFieldError(
    appTokenInput,
    tokenError,
    token ? "" : "Client token is required."
  );

  if (!urlCheck.valid || !token) {
    return null;
  }

  return {
    httpUrl: urlCheck.httpUrl,
    wsBase: urlCheck.wsBase,
    token,
  };
}

function testWebSocketHandshake(wsUrl) {
  return new Promise((resolve) => {
    let settled = false;
    let ws;

    const finish = (ok, detail) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ws) {
        ws.onopen = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close(1000, "Connection test complete");
          }
        } catch {}
      }
      resolve({ ok, detail });
    };

    const timer = setTimeout(() => {
      finish(false, "WebSocket handshake timed out after 5 seconds.");
    }, 5000);

    try {
      ws = new WebSocket(wsUrl);
      ws.onopen = () => finish(true, "WebSocket stream connected.");
      ws.onerror = () => {};
      ws.onclose = (event) => {
        finish(false, `WebSocket closed before opening (code ${event.code}).`);
      };
    } catch (err) {
      finish(false, err.message);
    }
  });
}

async function runConnectionTest() {
  hideBanner();
  const validated = validateForm();
  if (!validated) return;

  testBtn.disabled = true;
  saveBtn.disabled = true;
  testBtn.textContent = "Testing...";

  try {
    const res = await fetch(`${validated.httpUrl}/current/user`, {
      headers: { "X-Gotify-Key": validated.token },
      signal: AbortSignal.timeout(5000),
    });

    if (res.status === 401 || res.status === 403) {
      showBanner(
        "error",
        `Server reachable at ${validated.httpUrl}, but the client token was rejected (HTTP ${res.status}).`
      );
      return;
    }

    if (!res.ok) {
      showBanner(
        "warn",
        `HTTP check returned status ${res.status}. Verify that this URL points to a Gotify server.`
      );
      return;
    }

    const user = await res.json().catch(() => null);
    const userLabel = user?.name ? ` as "${user.name}"` : "";

    const wsUrl = GotifyUtils.buildStreamUrl(validated.wsBase, validated.token);
    const wsCheck = await testWebSocketHandshake(wsUrl);

    if (wsCheck.ok) {
      showBanner(
        "success",
        `Verified${userLabel}! HTTP API and WebSocket /stream both succeeded. Click "Save & Connect" to apply.`
      );
    } else {
      showBanner(
        "warn",
        `HTTP API reachable${userLabel}, but WebSocket upgrade failed (${wsCheck.detail}). Check GOTIFY_SERVER_STREAM_ALLOWEDORIGINS or reverse proxy WebSocket headers.`
      );
    }
  } catch (err) {
    showBanner(
      "error",
      `Could not reach ${validated.httpUrl} (${err.name}: ${err.message}). Check server status and Local Network access.`
    );
  } finally {
    testBtn.disabled = false;
    saveBtn.disabled = false;
    testBtn.textContent = "Test Connection";
  }
}

async function savePreferencesOnly() {
  await chrome.storage.local.set({
    notificationsEnabled: notificationsEnabledInput.checked,
    silentNotifications: silentNotificationsInput.checked,
    minPriority: Number(minPrioritySelect.value) || 0,
  });
}

function resetClearConfirm() {
  awaitingClearConfirm = false;
  clearConfigBtn.textContent = "Clear Config";
  if (clearConfirmTimeout) {
    clearTimeout(clearConfirmTimeout);
    clearConfirmTimeout = null;
  }
}

// Event Listeners
gotifyUrlInput.addEventListener("input", () => {
  updateWsPreview();
  if (urlError.classList.contains("visible")) {
    const check = GotifyUtils.validateServerUrl(gotifyUrlInput.value);
    if (check.valid) setFieldError(gotifyUrlInput, urlError, "");
  }
});

appTokenInput.addEventListener("input", () => {
  if (tokenError.classList.contains("visible") && appTokenInput.value.trim()) {
    setFieldError(appTokenInput, tokenError, "");
  }
});

toggleTokenBtn.addEventListener("click", () => {
  const isMasked = appTokenInput.type === "password";
  appTokenInput.type = isMasked ? "text" : "password";
  toggleTokenBtn.setAttribute(
    "aria-label",
    isMasked ? "Hide client token" : "Show client token"
  );
  eyeIcon.innerHTML = isMasked ? EYE_OFF_SVG : EYE_OPEN_SVG;
});

testBtn.addEventListener("click", runConnectionTest);

settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideBanner();
  resetClearConfirm();

  const validated = validateForm();
  if (!validated) return;

  saveBtn.disabled = true;
  saveBtn.textContent = "Saving...";

  try {
    gotifyUrlInput.value = validated.httpUrl;
    appTokenInput.value = validated.token;
    updateWsPreview();

    const credentialsChanged =
      validated.httpUrl !== savedServerUrl || validated.token !== savedAppToken;

    showBanner("info", "Settings saved. Connecting to Gotify WebSocket stream...");

    await chrome.storage.local.set({
      gotifyUrl: validated.httpUrl,
      appToken: validated.token,
      notificationsEnabled: notificationsEnabledInput.checked,
      silentNotifications: silentNotificationsInput.checked,
      minPriority: Number(minPrioritySelect.value) || 0,
    });

    savedServerUrl = validated.httpUrl;
    savedAppToken = validated.token;

    await chrome.runtime
      .sendMessage({
        type: credentialsChanged ? "ensure-offscreen" : "force-reconnect",
      })
      .catch(() => {});
    clearConfigBtn.disabled = false;
  } catch (err) {
    showBanner("error", `Failed to save settings: ${err.message}`);
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save & Connect";
  }
});

clearConfigBtn.addEventListener("click", async () => {
  if (!awaitingClearConfirm) {
    awaitingClearConfirm = true;
    clearConfigBtn.textContent = "Click again to confirm";
    clearConfirmTimeout = setTimeout(resetClearConfirm, 3500);
    return;
  }

  resetClearConfirm();
  await chrome.storage.local.remove(["gotifyUrl", "appToken"]);
  savedServerUrl = "";
  savedAppToken = "";
  gotifyUrlInput.value = "";
  appTokenInput.value = "";
  setFieldError(gotifyUrlInput, urlError, "");
  setFieldError(appTokenInput, tokenError, "");
  updateWsPreview();
  clearConfigBtn.disabled = true;
  showBanner("info", "Server configuration cleared and WebSocket disconnected.");
});

[notificationsEnabledInput, silentNotificationsInput, minPrioritySelect].forEach((el) => {
  el.addEventListener("change", async () => {
    await savePreferencesOnly();
    showBanner("success", "Notification preferences updated.");
  });
});

// Load saved settings & live status
chrome.storage.local.get(
  {
    gotifyUrl: "",
    appToken: "",
    wsStatus: "Unconfigured",
    notificationsEnabled: true,
    silentNotifications: false,
    minPriority: 0,
  },
  (data) => {
    savedServerUrl = String(data.gotifyUrl || "").trim();
    savedAppToken = String(data.appToken || "").trim();
    gotifyUrlInput.value = savedServerUrl;
    appTokenInput.value = savedAppToken;
    notificationsEnabledInput.checked = data.notificationsEnabled !== false;
    silentNotificationsInput.checked = Boolean(data.silentNotifications);
    minPrioritySelect.value = String(data.minPriority ?? 0);

    const hasConfig = Boolean(data.gotifyUrl && data.appToken);
    clearConfigBtn.disabled = !hasConfig;

    updateWsPreview();
    updateStatusBadge(hasConfig ? data.wsStatus : "Unconfigured");
  }
);

chrome.storage.onChanged.addListener((changes) => {
  if (changes.wsStatus) {
    updateStatusBadge(changes.wsStatus.newValue);
    if (statusBanner.classList.contains("banner-info")) {
      if (changes.wsStatus.newValue === "Connected") {
        showBanner(
          "success",
          "Connected to Gotify server and listening for notifications."
        );
      } else if (changes.wsStatus.newValue === "Disconnected") {
        showBanner(
          "warn",
          "Settings saved, but background WebSocket disconnected. Open the popup Activity Log for details."
        );
      }
    }
  }
  if (changes.gotifyUrl || changes.appToken) {
    chrome.storage.local.get(["gotifyUrl", "appToken"], (data) => {
      savedServerUrl = String(data.gotifyUrl || "").trim();
      savedAppToken = String(data.appToken || "").trim();
      clearConfigBtn.disabled = !(savedServerUrl && savedAppToken);
    });
  }
});
