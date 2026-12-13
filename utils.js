const GotifyUtils = (() => {
  /**
   * Normalize a Gotify server URL by trimming whitespace and trailing slashes.
   */
  function normalizeUrl(rawUrl) {
    return String(rawUrl || "").trim().replace(/\/+$/, "");
  }

  /**
   * Validate a Gotify server HTTP/HTTPS URL and derive its display host and WebSocket base.
   */
  function validateServerUrl(rawUrl) {
    const cleaned = normalizeUrl(rawUrl);
    if (!cleaned) {
      return { valid: false, error: "Server URL is required." };
    }

    let parsed;
    try {
      parsed = new URL(cleaned);
    } catch {
      return {
        valid: false,
        error: "Enter a valid URL starting with http:// or https://.",
      };
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return {
        valid: false,
        error: "Server URL must start with http:// or https://.",
      };
    }

    if (!parsed.hostname) {
      return { valid: false, error: "Server URL must include a hostname or IP." };
    }

    const httpUrl = normalizeUrl(parsed.toString());
    const wsBase = httpUrl.replace(/^http/i, "ws");

    return {
      valid: true,
      httpUrl,
      wsBase,
      host: parsed.host,
    };
  }

  /**
   * Build the authenticated Gotify WebSocket stream URL.
   */
  function buildStreamUrl(wsBase, token) {
    return `${wsBase}/stream?token=${encodeURIComponent(String(token || "").trim())}`;
  }

  /**
   * Escape HTML special characters safely in any runtime environment.
   */
  function escapeHtml(text) {
    return String(text ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * Format a epoch-ms timestamp into a concise relative string.
   */
  function formatRelativeTime(timestamp) {
    if (!timestamp) return "";
    const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (diffSec < 10) return "Just now";
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return new Date(timestamp).toLocaleDateString();
  }

  return {
    normalizeUrl,
    validateServerUrl,
    buildStreamUrl,
    escapeHtml,
    formatRelativeTime,
  };
})();
