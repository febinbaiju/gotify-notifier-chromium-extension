let config = { gotifyUrl: "", appToken: "" };
let configLoaded = false;
let connectGeneration = 0;

let socket = null;
let reconnectTimer = null;
let heartbeatInterval = null;
let reconnectDelay = 2000;
let diagnosticLogged = false;
let unconfiguredLogged = false;

function addLog(type, text) {
  console.log(`[Gotify Offscreen ${type.toUpperCase()}] ${text}`);
  chrome.runtime.sendMessage({ type: "add-log", level: type, text }).catch(() => {});
}

function setStatus(status) {
  chrome.runtime.sendMessage({ type: "set-status", status }).catch(() => {});
}

async function loadConfig() {
  try {
    const stored = await chrome.runtime.sendMessage({ type: "get-config" });
    if (stored && typeof stored === "object") {
      config = {
        gotifyUrl: String(stored.gotifyUrl || "").trim(),
        appToken: String(stored.appToken || "").trim(),
      };
      configLoaded = true;
    }
  } catch (err) {
    addLog("warn", `Failed to load config from background: ${err.message}`);
  }
  return config;
}

function applyIncomingConfig(gotifyUrl, appToken) {
  config = {
    gotifyUrl: String(gotifyUrl || "").trim(),
    appToken: String(appToken || "").trim(),
  };
  configLoaded = true;
}

function getValidatedEndpoints() {
  const urlCheck = GotifyUtils.validateServerUrl(config.gotifyUrl);
  const token = String(config.appToken || "").trim();
  if (!urlCheck.valid || !token) {
    return null;
  }

  return {
    httpUrl: urlCheck.httpUrl,
    wsBase: urlCheck.wsBase,
    wsUrl: GotifyUtils.buildStreamUrl(urlCheck.wsBase, token),
    token,
  };
}

function teardownSocketAndTimers() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }

  if (socket) {
    try {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        socket.close(1000, "Resetting connection");
      }
    } catch {}
    socket = null;
  }
}

async function diagnoseConnectionFailure(httpUrl, token) {
  if (diagnosticLogged) return;
  diagnosticLogged = true;

  try {
    const res = await fetch(`${httpUrl}/current/user`, {
      headers: { "X-Gotify-Key": token },
      signal: AbortSignal.timeout(3000),
    });

    if (socket?.readyState === WebSocket.OPEN) return;

    if (res.status === 401 || res.status === 403) {
      addLog(
        "error",
        `Gotify server reachable, but client token was rejected (HTTP ${res.status}).`
      );
    } else if (!res.ok) {
      addLog(
        "warn",
        `Gotify HTTP check returned status ${res.status}. Verify server URL in Options.`
      );
    } else {
      addLog(
        "warn",
        "Gotify HTTP API is reachable, but WebSocket /stream upgrade failed (check GOTIFY_SERVER_STREAM_ALLOWEDORIGINS, reverse proxy WebSocket headers, or Chrome Local Network Access)."
      );
    }
  } catch (err) {
    if (socket?.readyState === WebSocket.OPEN) return;
    addLog(
      "error",
      `Cannot reach ${httpUrl} (${err.name}: ${err.message}). Check server availability and Chrome/macOS Local Network permission.`
    );
  }
}

async function connectWebSocket() {
  const generation = ++connectGeneration;
  teardownSocketAndTimers();

  if (!configLoaded) {
    await loadConfig();
  }

  if (generation !== connectGeneration) return;

  const endpoints = getValidatedEndpoints();
  if (!endpoints) {
    setStatus("Unconfigured");
    if (!unconfiguredLogged) {
      unconfiguredLogged = true;
      addLog(
        "warn",
        "Server URL or client token is not configured. Open Extension Options to set up."
      );
    }
    return;
  }

  unconfiguredLogged = false;
  let hasOpened = false;
  setStatus("Connecting");
  addLog("info", `Connecting to ${endpoints.httpUrl}...`);

  try {
    socket = new WebSocket(endpoints.wsUrl);
  } catch (err) {
    addLog("error", `Failed to initialize WebSocket: ${err.message}`);
    setStatus("Disconnected");
    reconnect();
    return;
  }

  socket.onopen = () => {
    hasOpened = true;
    diagnosticLogged = false;
    setStatus("Connected");
    addLog("success", "Gotify WebSocket connected cleanly.");
    reconnectDelay = 2000;

    // Heartbeat check every 25s
    heartbeatInterval = setInterval(() => {
      if (
        !socket ||
        socket.readyState === WebSocket.CLOSED ||
        socket.readyState === WebSocket.CLOSING
      ) {
        addLog("warn", "Heartbeat check: Socket closed. Reconnecting...");
        reconnect();
      }
    }, 25000);
  };

  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      addLog(
        "success",
        `Message received: "${data.title || "Gotify"}": ${data.message || ""}`
      );

      chrome.runtime
        .sendMessage({
          type: "gotify-message",
          id: data.id,
          title: data.title,
          message: data.message,
          priority: data.priority,
          date: data.date,
        })
        .catch((err) => {
          addLog("warn", `Background SW message dispatch warning: ${err.message}`);
        });
    } catch (e) {
      addLog("error", `Error parsing Gotify JSON payload: ${e.message}`);
    }
  };

  socket.onerror = () => {
    addLog("error", "WebSocket error encountered.");
  };

  socket.onclose = (event) => {
    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }

    setStatus("Disconnected");
    let explanation = "";
    if (event.code === 1006) {
      explanation = " (Abnormal closure - network dropped or server disconnected)";
    } else if (event.code === 1000) {
      explanation = " (Normal closure)";
    } else if (event.code === 1001) {
      explanation = " (Page unloading / extension reload)";
    }

    addLog("warn", `WebSocket closed [code ${event.code}${explanation}]`);
    if (!hasOpened && event.code === 1006) {
      diagnoseConnectionFailure(endpoints.httpUrl, endpoints.token);
    }
    reconnect();
  };
}

function reconnect() {
  if (reconnectTimer) return;
  if (!getValidatedEndpoints()) {
    setStatus("Unconfigured");
    return;
  }

  addLog("info", `Scheduling reconnect attempt in ${reconnectDelay / 1000}s...`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    reconnectDelay = Math.min(reconnectDelay * 1.5, 30000);
    connectWebSocket();
  }, reconnectDelay);
}

// Runtime message listener (offscreen documents only have access to chrome.runtime)
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "apply-config") {
    applyIncomingConfig(msg.gotifyUrl, msg.appToken);
    reconnectDelay = 2000;
    diagnosticLogged = false;
    unconfiguredLogged = false;
    if (getValidatedEndpoints()) {
      addLog("info", "Server settings updated. Reconnecting...");
    } else {
      addLog("info", "Server configuration cleared.");
    }
    connectWebSocket();
    sendResponse({ status: "ok" });
    return false;
  }

  if (msg.type === "connect-websocket") {
    addLog("info", "Connecting WebSocket on demand...");
    reconnectDelay = 2000;
    diagnosticLogged = false;
    unconfiguredLogged = false;
    if ("gotifyUrl" in msg || "appToken" in msg) {
      applyIncomingConfig(msg.gotifyUrl, msg.appToken);
      connectWebSocket();
    } else {
      loadConfig().then(() => connectWebSocket());
    }
    sendResponse({ status: "ok" });
    return false;
  }

  if (msg.type === "ping") {
    if (
      getValidatedEndpoints() &&
      !reconnectTimer &&
      (!socket || socket.readyState === WebSocket.CLOSED)
    ) {
      addLog("warn", "Keepalive ping found socket closed. Reconnecting...");
      connectWebSocket();
    }
    sendResponse({ status: "pong" });
    return false;
  }
});

connectWebSocket();
