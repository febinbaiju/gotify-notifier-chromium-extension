# 📅 Gotify Notification Receiver (Chromium Extension)

A Chromium extension that listens for notifications from your self-hosted [Gotify](https://gotify.net) server and displays them directly in your browser — no need to check your phone or web dashboard.

## ✨ Features

* 🖥️ Receive Gotify push notifications in your browser in real time over **WebSocket**.
* ⚙️ Configure your **Server URL**, **Client Token**, and notification preferences directly from the **Extension Options** UI (with live connection testing).
* 🔔 Native browser notifications with optional silent mode and minimum priority filtering.
* 📜 Recent notification history, priority badges, and one-click copy-to-clipboard in the popup.
* 📊 Live connection status indicator and activity log console.

## 🔧 How It Works

1. Runs a persistent MV3 offscreen document (`offscreen.js`) that connects to your Gotify server's `/stream` WebSocket endpoint using your saved URL and client token.
2. Stores configuration and recent messages locally in `chrome.storage.local`.
3. Displays native desktop notifications and updates the extension popup live when messages arrive.

## 🚀 Getting Started

### 1. Load the Extension

1. Open `chrome://extensions/` in your Chromium-based browser.
2. Enable **Developer Mode** (toggle in the top-right).
3. Click **Load unpacked** and select this extension folder.

### 2. Configure Your Gotify Server

1. On initial install, the **Options** page opens automatically (you can also open it anytime via the ⚙️ gear icon in the popup or **Extension Options** in `chrome://extensions/`).
2. Enter your **Gotify Server URL** (e.g. `https://gotify.example.com` or `http://192.168.1.6:8012`) and your Gotify **Client Token**.
3. Click **Test Connection** to verify both the HTTP API and WebSocket stream, then click **Save & Connect**.
