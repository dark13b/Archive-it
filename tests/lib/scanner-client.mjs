// Simulated Android Scanner Client implementing Archive it protocol/spec.md v1
// Uses Node v24 built-in global WebSocket and fetch (zero external packages).
import crypto from "node:crypto";

export class SimulatedScanner {
  /**
   * @param {{
   *   scannerId?: string,
   *   scannerName: string,
   *   pairingToken: string,
   *   baseUrl: string,
   *   transport?: "wifi" | "usb"
   * }} opts
   */
  constructor({ scannerId, scannerName, pairingToken, baseUrl, transport = "wifi" }) {
    this.scannerId = scannerId || crypto.randomUUID();
    this.scannerName = scannerName;
    this.pairingToken = pairingToken;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.transport = transport;

    /** @type {WebSocket | null} */
    this.ws = null;
    this.inbox = [];
    this.waiters = [];
    this.closeEvent = null;
    this.closeWaiters = [];
  }

  get wsUrl() {
    return this.baseUrl.replace(/^http/i, "ws") + "/ws";
  }

  async probeHealth(overrideBaseUrl) {
    const target = (overrideBaseUrl || this.baseUrl).replace(/\/+$/, "") + "/api/v1/health";
    const res = await fetch(target, { method: "GET" });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // keep raw text for diagnostics
    }
    return { status: res.status, body: json, rawText: text };
  }

  /**
   * Opens WebSocket to /ws and optionally sends the `register` frame immediately.
   * @param {{ autoRegister?: boolean, overrideToken?: string, overrideTransport?: string }} opts
   */
  async connectWs({ autoRegister = true, overrideToken, overrideTransport } = {}) {
    if (this.ws) {
      this.disconnectWs();
    }
    this.inbox = [];
    this.closeEvent = null;

    const ws = new WebSocket(this.wsUrl);
    this.ws = ws;

    ws.addEventListener("message", (ev) => {
      const raw = typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8");
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = { __raw: raw };
      }
      this._pushMessage(parsed);
    });

    ws.addEventListener("close", (ev) => {
      this.closeEvent = { code: ev.code, reason: ev.reason || "" };
      const pending = this.closeWaiters.splice(0);
      for (const resolve of pending) resolve(this.closeEvent);
    });

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`WS open timeout to ${this.wsUrl}`)), 5000);
      ws.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
      ws.addEventListener(
        "error",
        (err) => {
          clearTimeout(timer);
          reject(new Error(`WS connection error to ${this.wsUrl}: ${err?.message || "unknown"}`));
        },
        { once: true }
      );
    });

    if (autoRegister) {
      this.sendJson({
        type: "register",
        scanner_id: this.scannerId,
        scanner_name: this.scannerName,
        pairing_token: overrideToken !== undefined ? overrideToken : this.pairingToken,
        transport: overrideTransport !== undefined ? overrideTransport : this.transport,
      });
      return await this.waitForMessage((m) => m.type === "registration_result", 5000);
    }
    return null;
  }

  _pushMessage(msg) {
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      if (w.predicate(msg)) {
        this.waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(msg);
        return;
      }
    }
    this.inbox.push(msg);
  }

  sendJson(payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error(`Scanner ${this.scannerName} WS is not open`);
    }
    this.ws.send(JSON.stringify(payload));
  }

  sendRaw(rawString) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error(`Scanner ${this.scannerName} WS is not open`);
    }
    this.ws.send(rawString);
  }

  sendHeartbeat(ts = Date.now()) {
    this.sendJson({ type: "heartbeat", ts });
  }

  sendRemoteCaptureAck(requestId, status = "accepted", reason = null) {
    this.sendJson({
      type: "remote_capture_ack",
      request_id: requestId,
      status,
      reason,
    });
  }

  waitForMessage(predicate, timeoutMs = 5000) {
    const existingIdx = this.inbox.findIndex(predicate);
    if (existingIdx !== -1) {
      const [found] = this.inbox.splice(existingIdx, 1);
      return Promise.resolve(found);
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          const idx = this.waiters.indexOf(waiter);
          if (idx !== -1) this.waiters.splice(idx, 1);
          reject(
            new Error(
              `Timeout (${timeoutMs}ms) waiting for WS message on ${this.scannerName}. Inbox=${JSON.stringify(this.inbox)}, close=${JSON.stringify(this.closeEvent)}`
            )
          );
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  waitForClose(timeoutMs = 5000) {
    if (this.closeEvent) {
      return Promise.resolve(this.closeEvent);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Timeout (${timeoutMs}ms) waiting for WS close on ${this.scannerName}`));
      }, timeoutMs);
      this.closeWaiters.push((ev) => {
        clearTimeout(timer);
        resolve(ev);
      });
    });
  }

  disconnectWs(code = 1000, reason = "client_disconnect") {
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(code, reason);
        }
      } catch {
        // ignore close error on already closing socket
      }
      this.ws = null;
    }
  }

  /**
   * Uploads a Page via HTTP POST /api/v1/pages.
   */
  async uploadPage({
    pageId = crypto.randomUUID(),
    imageBytes,
    contentType = "image/png",
    rotation = 0,
    sessionMode,
    transport,
    overrideToken,
    overrideScannerId,
    omitHeaders = [],
  }) {
    const headers = {
      "Content-Type": contentType,
      "X-Scanner-Id": overrideScannerId !== undefined ? overrideScannerId : this.scannerId,
      "X-Pairing-Token": overrideToken !== undefined ? overrideToken : this.pairingToken,
      "X-Page-Id": pageId,
      "X-Rotation": String(rotation),
      "X-Transport": transport || this.transport,
    };
    if (sessionMode) {
      headers["X-Session-Mode"] = sessionMode;
    }
    for (const h of omitHeaders) {
      delete headers[h];
    }

    const res = await fetch(`${this.baseUrl}/api/v1/pages`, {
      method: "POST",
      headers,
      body: imageBytes,
    });
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = { __raw: text };
    }
    return { status: res.status, pageId, body };
  }
}
