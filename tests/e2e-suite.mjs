// Archive it Live End-to-End Integration & Hostile Verification Suite (Node v24+)
// Exercises the REAL running Rust Station HTTP + WebSocket server, SQLite portable index,
// staging drafts, Admin PIN guard, lopdf in-place PDF mutations, and UTF-8 BOM CSV export.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { SimulatedScanner } from "./lib/scanner-client.mjs";
import { createTestPng, createMinimalValidJpeg } from "./lib/test-images.mjs";
import {
  verifyUtf8BomCsvFile,
  inspectArchiveSqliteDb,
  walkFiles,
} from "./lib/assertions.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

class IpcCallError extends Error {
  constructor(command, code, message) {
    super(`IPC ${command} failed [${code}]: ${message}`);
    this.command = command;
    this.code = code;
    this.ipcMessage = message;
  }
}

class StationDriverClient {
  constructor({ stationUrl, ipcUrl, dataDir }) {
    this.stationUrl = stationUrl.replace(/\/+$/, "");
    this.ipcUrl = ipcUrl.replace(/\/+$/, "");
    this.dataDir = dataDir;
  }

  async invoke(command, args = {}) {
    const res = await fetch(`${this.ipcUrl}/ipc/${command}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const payload = await res.json();
    if (!payload.ok) {
      const err = payload.error || { code: "UNKNOWN", message: JSON.stringify(payload) };
      throw new IpcCallError(command, err.code, err.message);
    }
    return payload.data;
  }

  async inspectPdf(pdfPath) {
    const res = await fetch(`${this.ipcUrl}/inspect_pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: pdfPath }),
    });
    const payload = await res.json();
    assert.ok(payload.ok, `lopdf PDF inspection failed for ${pdfPath}: ${payload.error}`);
    return payload.data;
  }
}

async function assertRejectsIpc(fn, expectedCodes, contextMsg) {
  const allowed = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
  let threw = false;
  try {
    await fn();
  } catch (err) {
    threw = true;
    if (err instanceof IpcCallError) {
      assert.ok(
        allowed.includes(err.code),
        `${contextMsg}: expected IPC error code in [${allowed.join(", ")}], got '${err.code}' (${err.ipcMessage})`
      );
      return err;
    }
    throw err;
  }
  assert.fail(`${contextMsg}: expected IPC call to fail with [${allowed.join(", ")}], but it succeeded`);
}

/**
 * Creates a >2.2 MiB valid RGB PNG using uncompressed/low-compression deterministic noise
 * so we verify Axum's default 2 MiB body limit was properly raised to 25 MiB.
 */
function createLargeValidPng(minBytes = 2_300_000) {
  // 1000 x 850 RGB = 2,550,000 raw bytes; with pseudo-random pixels deflate stays >2.3 MiB
  const width = 1000;
  const height = 850;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const stride = 1 + width * 3;
  const raw = Buffer.allocUnsafe(stride * height);
  // Fill with fast deterministic PRNG bytes so zlib cannot compress below 2.3 MiB,
  // while setting every row's PNG filter byte to 0 (None).
  crypto.randomFillSync(raw);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
  }
  const idatData = zlib.deflateSync(raw, { level: 0 }); // store level 0 -> valid zlib stream > 2.5 MiB!

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, "ascii");
    const l = Buffer.alloc(4);
    l.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([l, t, data, crc]);
  };

  const png = Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idatData), chunk("IEND", Buffer.alloc(0))]);
  assert.ok(png.length >= minBytes, `Expected large PNG >= ${minBytes}, got ${png.length}`);
  return png;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function launchStationDriver(driverBinaryPath, workDir) {
  const dataDir = path.join(workDir, "station-data");
  fs.mkdirSync(dataDir, { recursive: true });

  const child = spawn(driverBinaryPath, ["--data-dir", dataDir], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let stderrLog = "";
  child.stderr.on("data", (chunk) => {
    stderrLog += chunk.toString("utf8");
  });

  const bootInfo = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`Timeout waiting for station-driver boot JSON. Stderr:\n${stderrLog}`));
    }, 15000);

    let stdoutBuf = "";
    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
          try {
            const parsed = JSON.parse(trimmed);
            if (parsed.station_url && parsed.ipc_url) {
              clearTimeout(timeout);
              resolve(parsed);
              return;
            }
          } catch {
            // keep waiting
          }
        }
      }
    });

    child.on("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`station-driver exited prematurely with code ${code}. Stderr:\n${stderrLog}`));
    });
  });

  return {
    child,
    client: new StationDriverClient({
      stationUrl: bootInfo.station_url,
      ipcUrl: bootInfo.ipc_url,
      dataDir,
    }),
    getStderr: () => stderrLog,
  };
}

export async function runLiveE2ESuite(driver) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "archive-it-e2e-"));
  const archiveRootA = path.join(tempRoot, "Archive_Primary_الأرشيف");
  const archiveRootMoved = path.join(tempRoot, "Moved_USB_Drive", "Archive_Portable_نسخة");
  const externalFilesDir = path.join(tempRoot, "External_Disk");
  fs.mkdirSync(archiveRootA, { recursive: true });
  fs.mkdirSync(externalFilesDir, { recursive: true });

  const activeScanners = [];
  const stepLog = [];
  const step = (name) => {
    console.log(`  -> [STEP] ${name}`);
    stepLog.push(name);
  };

  try {
    // =========================================================================
    // PHASE A: Health, QR Pairing, 4+1 Trusted Scanners, Unauthorized & Kick
    // =========================================================================
    step("A1. Verify Station state, QR pairing payload, and /api/v1/health privacy");
    await driver.invoke("set_station_name", { name: "محطة الأرشيف المركزي" });
    const qr = await driver.invoke("get_qr_pairing_payload");
    assert.equal(qr.v, 1);
    assert.equal(typeof qr.pairing_token, "string");
    assert.ok(qr.pairing_token.length >= 16, "pairing_token must be >= 16 chars");
    assert.equal(qr.station_name, "محطة الأرشيف المركزي");

    const probeScanner = new SimulatedScanner({
      scannerName: "Probe",
      pairingToken: qr.pairing_token,
      baseUrl: driver.stationUrl,
      transport: "usb",
    });
    const health = await probeScanner.probeHealth();
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.protocol_version, 1);
    assert.equal(health.body.version, "0.0.1-alpha.1", "/api/v1/health must report version 0.0.1-alpha.1");
    assert.equal(health.body.max_scanners, 4);
    assert.ok(
      !health.rawText.includes(qr.pairing_token),
      "SECURITY VIOLATION: /api/v1/health leaked pairing_token!"
    );

    step("A2. Reject unauthorized pairing_token over both WebSocket and HTTP");
    const rogueScanner = new SimulatedScanner({
      scannerName: "Rogue Phone",
      pairingToken: "wrong_pairing_token_0000000000",
      baseUrl: driver.stationUrl,
      transport: "wifi",
    });
    const rogueReg = await rogueScanner.connectWs();
    assert.equal(rogueReg.status, "rejected", `Expected rogue WS status 'rejected', got '${rogueReg.status}'`);
    const rogueClose = await rogueScanner.waitForClose(4000);
    assert.equal(rogueClose.code, 4001, `Expected WS close code 4001 for bad token, got ${rogueClose.code}`);

    const badTokenUpload = await rogueScanner.uploadPage({
      imageBytes: createTestPng({ width: 120, height: 160 }),
    });
    assert.equal(badTokenUpload.status, 401, `Expected HTTP 401 for bad token, got ${badTokenUpload.status}`);
    assert.equal(badTokenUpload.body.ack, false);
    assert.equal(badTokenUpload.body.code, "INVALID_PAIRING_TOKEN");

    // Hostile WS schema check: invalid transport ('bluetooth') must close with 4005 PROTOCOL_ERROR
    const badTransportScanner = new SimulatedScanner({
      scannerName: "Bad Transport Phone",
      pairingToken: qr.pairing_token,
      baseUrl: driver.stationUrl,
      transport: "wifi",
    });
    await badTransportScanner.connectWs({ autoRegister: false });
    badTransportScanner.sendJson({
      type: "register",
      scanner_id: badTransportScanner.scannerId,
      scanner_name: "Bad Transport",
      pairing_token: qr.pairing_token,
      transport: "bluetooth",
    });
    const badTransClose = await badTransportScanner.waitForClose(4000);
    assert.equal(badTransClose.code, 4005, `Invalid transport 'bluetooth' must close WS with 4005, got ${badTransClose.code}`);

    step("A3. Register 4 Scanners (Arabic + English, Wi-Fi + USB), verify unapproved HTTP block, then approve all 4");
    const scannerDefs = [
      { name: "هاتف أحمد - السكرتارية", transport: "wifi" },
      { name: "ماسح الصادر - USB", transport: "usb" },
      { name: "مكتب المدير العام", transport: "wifi" },
      { name: "Finance Desk Pixel", transport: "usb" },
    ];
    const scanners = scannerDefs.map(
      (d) =>
        new SimulatedScanner({
          scannerName: d.name,
          pairingToken: qr.pairing_token,
          baseUrl: driver.stationUrl,
          transport: d.transport,
        })
    );
    activeScanners.push(...scanners);

    for (const sc of scanners) {
      const reg = await sc.connectWs();
      assert.equal(reg.status, "pending", `New scanner ${sc.scannerName} should start as 'pending'`);
    }

    // Before approval, HTTP upload from pending scanner MUST fail with 403
    const pendingUpload = await scanners[0].uploadPage({
      imageBytes: createTestPng({ width: 120, height: 160 }),
    });
    assert.equal(pendingUpload.status, 403, "Pending scanner upload must return 403");
    assert.equal(pendingUpload.body.code, "SCANNER_NOT_APPROVED");

    // Approve all 4 Scanners and verify live WS status_update push
    for (const sc of scanners) {
      const dto = await driver.invoke("approve_scanner", { scannerId: sc.scannerId });
      assert.equal(dto.status, "approved");
      const update = await sc.waitForMessage((m) => m.type === "status_update" && m.status === "approved", 4000);
      assert.equal(update.status, "approved");
    }

    const stateAt4 = await driver.invoke("get_station_state");
    assert.equal(stateAt4.approved_count, 4);
    assert.equal(stateAt4.max_scanners, 4);

    step("A4. Enforce max-4 capacity on 5th Scanner AND verify approved Scanner Wi-Fi->USB switchover at capacity=4");
    const fifthScanner = new SimulatedScanner({
      scannerName: "Fifth Overflow Phone",
      pairingToken: qr.pairing_token,
      baseUrl: driver.stationUrl,
      transport: "wifi",
    });
    activeScanners.push(fifthScanner);
    const fifthReg = await fifthScanner.connectWs();
    assert.equal(fifthReg.status, "capacity_full", `5th scanner expected 'capacity_full', got '${fifthReg.status}'`);
    const fifthClose = await fifthScanner.waitForClose(4000);
    assert.equal(fifthClose.code, 4004, `5th scanner expected WS close 4004, got ${fifthClose.code}`);

    // Approved Scanner #1 switches from Wi-Fi -> USB while capacity == 4 (race condition check!)
    const oldWsScanner0 = scanners[0].ws;
    let oldWsClosedCode = null;
    oldWsScanner0.addEventListener("close", (ev) => {
      oldWsClosedCode = ev.code;
    });
    scanners[0].ws = null; // detach old reference so connectWs opens a parallel replacement socket first!
    scanners[0].transport = "usb";
    const switchReg = await scanners[0].connectWs({ overrideTransport: "usb" });
    assert.equal(switchReg.status, "approved", "Approved scanner reconnecting at capacity=4 must succeed!");
    await sleep(150); // allow superseded socket close handler to run on Station
    assert.ok(
      oldWsClosedCode === 1000 || oldWsClosedCode !== null,
      "Superseded Wi-Fi socket should be closed by Station on USB switchover"
    );
    const scannersAfterSwitch = await driver.invoke("list_scanners");
    const sc0State = scannersAfterSwitch.find((s) => s.scanner_id === scanners[0].scannerId);
    assert.equal(
      sc0State.online,
      true,
      "RACE BUG: Superseded Wi-Fi socket close wrongly marked switched USB Scanner offline!"
    );
    assert.equal(sc0State.transport, "usb");

    step("A5. Kick active Trusted Scanner #4 -> verify WS drops (4003) and HTTP upload returns 401/403");
    const kickedScanner = scanners[3];
    const kickDto = await driver.invoke("kick_scanner", { scannerId: kickedScanner.scannerId });
    assert.equal(kickDto.status, "kicked");

    const kickUpdate = await kickedScanner.waitForMessage(
      (m) => m.type === "status_update" && m.status === "kicked",
      4000
    );
    assert.equal(kickUpdate.status, "kicked");
    const kickClose = await kickedScanner.waitForClose(4000);
    assert.equal(kickClose.code, 4003, `Expected kicked WS close code 4003, got ${kickClose.code}`);

    const kickedUpload = await kickedScanner.uploadPage({
      imageBytes: createTestPng({ width: 120, height: 160 }),
    });
    assert.ok(
      kickedUpload.status === 403 || kickedUpload.status === 401,
      `Expected kicked Scanner HTTP upload 403/401, got ${kickedUpload.status}`
    );
    assert.equal(kickedUpload.body.ack, false);
    assert.equal(kickedUpload.body.code, "SCANNER_KICKED");

    // Reconnecting WS while kicked must also be rejected with kicked (4003)
    const kickedReconn = await kickedScanner.connectWs();
    assert.equal(kickedReconn.status, "kicked");
    const kickedReconnClose = await kickedScanner.waitForClose(4000);
    assert.equal(kickedReconnClose.code, 4003);

    // =========================================================================
    // PHASE B: Individual & Shared Scan Sessions, Disconnect, Idempotent Retry
    // =========================================================================
    step("B1. Individual Scan Session routing isolation + PNG/JPEG/Large (>2.3 MiB) uploads + bad input checks");
    await driver.invoke("set_session_mode", { mode: "individual" });

    // Verify invalid upload rejection (magic bytes & unsupported media type)
    const badMime = await scanners[0].uploadPage({
      imageBytes: Buffer.from("not an image"),
      contentType: "text/plain",
    });
    assert.equal(badMime.status, 415);
    assert.equal(badMime.body.code, "UNSUPPORTED_MEDIA_TYPE");

    const badMagic = await scanners[0].uploadPage({
      imageBytes: Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04]),
      contentType: "image/jpeg",
    });
    assert.equal(badMagic.status, 400);
    assert.equal(badMagic.body.code, "INVALID_IMAGE_DATA");

    // Scanner #1 uploads Page 1 (240x320 PNG) and Page 2 (>2.3 MiB large PNG to test Axum body limit!)
    const s1Page1Id = crypto.randomUUID();
    const s1Page2Id = crypto.randomUUID();
    const up1 = await scanners[0].uploadPage({
      pageId: s1Page1Id,
      imageBytes: createTestPng({ width: 240, height: 320, pageMarker: 1 }),
      contentType: "image/png",
      rotation: 0,
    });
    assert.equal(up1.status, 200);
    assert.equal(up1.body.ack, true);
    assert.equal(up1.body.duplicate, false);
    assert.equal(up1.body.session_id, `scanner:${scanners[0].scannerId}`);
    assert.equal(up1.body.sequence, 1);

    const largePng = createLargeValidPng(2_300_000);
    const up2 = await scanners[0].uploadPage({
      pageId: s1Page2Id,
      imageBytes: largePng,
      contentType: "image/png",
      rotation: 90,
    });
    assert.equal(up2.status, 200, `>2.3 MiB Page upload failed (check Axum DefaultBodyLimit!): ${JSON.stringify(up2.body)}`);
    assert.equal(up2.body.ack, true);
    assert.equal(up2.body.duplicate, false);
    assert.equal(up2.body.sequence, 2);

    // Scanner #2 uploads 1 JPEG Page into its OWN Individual Scan Session
    const s2Page1Id = crypto.randomUUID();
    const upS2 = await scanners[1].uploadPage({
      pageId: s2Page1Id,
      imageBytes: createMinimalValidJpeg(0),
      contentType: "image/jpeg",
      rotation: 0,
    });
    assert.equal(upS2.status, 200);
    assert.equal(upS2.body.session_id, `scanner:${scanners[1].scannerId}`);
    assert.equal(upS2.body.sequence, 1);

    // Verify isolation between Individual sessions
    const sess1 = await driver.invoke("get_scan_session", { sessionId: `scanner:${scanners[0].scannerId}` });
    const sess2 = await driver.invoke("get_scan_session", { sessionId: `scanner:${scanners[1].scannerId}` });
    assert.equal(sess1.pages.length, 2);
    assert.equal(sess2.pages.length, 1);

    step("B2. Simulate mid-session disconnect & idempotent retry with same page_id (duplicate: true, zero duplicates)");
    scanners[0].disconnectWs(1001, "simulated_wifi_drop");
    await sleep(100);
    const reconnReg = await scanners[0].connectWs({ overrideTransport: "wifi" });
    assert.equal(reconnReg.status, "approved");

    // Retry uploading s1Page1Id after reconnect
    const retryUp1 = await scanners[0].uploadPage({
      pageId: s1Page1Id,
      imageBytes: createTestPng({ width: 240, height: 320, pageMarker: 1 }),
      contentType: "image/png",
    });
    assert.equal(retryUp1.status, 200);
    assert.equal(retryUp1.body.ack, true);
    assert.equal(retryUp1.body.duplicate, true, "Idempotent retry MUST return duplicate: true");
    assert.equal(retryUp1.body.page_id, s1Page1Id);
    assert.equal(retryUp1.body.sequence, 1);

    // Cross-scanner page_id collision check -> 409 PAGE_ID_CONFLICT
    const conflictUp = await scanners[1].uploadPage({
      pageId: s1Page1Id,
      imageBytes: createTestPng({ width: 120, height: 160 }),
      contentType: "image/png",
    });
    assert.equal(conflictUp.status, 409, "Cross-scanner duplicate page_id must return 409 Conflict");
    assert.equal(conflictUp.body.code, "PAGE_ID_CONFLICT");

    const sess1AfterRetry = await driver.invoke("get_scan_session", { sessionId: `scanner:${scanners[0].scannerId}` });
    assert.equal(sess1AfterRetry.pages.length, 2, "Idempotent retry must NOT add a duplicate Page to Scan Session!");

    step("B3. Shared Scan Session mode: multi-scanner convergence + rotate/reorder/delete staged pages");
    await driver.invoke("set_session_mode", { mode: "shared" });
    for (const sc of [scanners[0], scanners[1], scanners[2]]) {
      const modeMsg = await sc.waitForMessage(
        (m) => m.type === "status_update" && m.session_mode === "shared",
        4000
      );
      assert.equal(modeMsg.session_mode, "shared");
    }

    // Upload 3 distinct-dimension PNG pages from 3 different Scanners into Shared session
    const sharedP1 = await scanners[0].uploadPage({
      imageBytes: createTestPng({ width: 240, height: 320, pageMarker: 10 }),
    });
    const sharedP2 = await scanners[1].uploadPage({
      imageBytes: createTestPng({ width: 300, height: 400, pageMarker: 20 }),
    });
    const sharedTmpDelete = await scanners[2].uploadPage({
      imageBytes: createTestPng({ width: 180, height: 220, pageMarker: 99 }),
    });
    assert.equal(sharedP1.body.session_id, "shared");
    assert.equal(sharedP2.body.session_id, "shared");
    assert.equal(sharedTmpDelete.body.session_id, "shared");

    let sharedSess = await driver.invoke("get_scan_session", { sessionId: "shared" });
    assert.equal(sharedSess.pages.length, 3);

    // Rotate, delete temporary page, and reorder
    await driver.invoke("rotate_session_page", {
      sessionId: "shared",
      pageId: sharedP2.pageId,
      rotationDelta: 90,
    });
    await driver.invoke("delete_session_page", {
      sessionId: "shared",
      pageId: sharedTmpDelete.pageId,
    });
    sharedSess = await driver.invoke("reorder_session_pages", {
      sessionId: "shared",
      orderedPageIds: [sharedP1.pageId, sharedP2.pageId],
    });
    assert.equal(sharedSess.pages.length, 2);
    assert.equal(sharedSess.pages[1].rotation, 90);

    // =========================================================================
    // PHASE C: Remote Capture Dispatch Over WebSocket
    // =========================================================================
    step("C1. Trigger remote_capture from Station to Scanner #2 and verify WS delivery + ACK");
    scanners[0].inbox = [];
    scanners[1].inbox = [];
    const rcDto = await driver.invoke("trigger_remote_capture", {
      scannerId: scanners[1].scannerId,
      sessionId: "shared",
    });
    assert.equal(rcDto.dispatched, true);
    assert.equal(rcDto.scanner_id, scanners[1].scannerId);

    const rcFrame = await scanners[1].waitForMessage((m) => m.type === "remote_capture", 4000);
    assert.equal(rcFrame.request_id, rcDto.request_id);
    assert.equal(rcFrame.session_id, "shared");
    assert.equal(
      scanners[0].inbox.filter((m) => m.type === "remote_capture").length,
      0,
      "remote_capture must only be sent to the targeted Scanner!"
    );
    scanners[1].sendRemoteCaptureAck(rcFrame.request_id, "accepted");

    // Verify heartbeat / heartbeat_ack round-trip too
    const hbTs = Date.now();
    scanners[1].sendHeartbeat(hbTs);
    const hbAck = await scanners[1].waitForMessage((m) => m.type === "heartbeat_ack", 4000);
    assert.equal(hbAck.ts, hbTs);

    // =========================================================================
    // PHASE D: Archive Arabic Documents, Sanitization, SQLite Relative Paths & Folder Move Portability
    // =========================================================================
    step("D1. Configure Archive root and archive Arabic Documents across وارد / صادر / داخلي + hostile filenames");
    const archInfo = await driver.invoke("set_archive_root", { path: archiveRootA });
    assert.equal(archInfo.db_exists, true);

    // Document 1 (Shared session, 2 pages, clean Arabic وارد)
    const doc1 = await driver.invoke("archive_scan_session", {
      request: {
        session_id: "shared",
        ref_number: "2026-418",
        subject: "طلب اعتماد ميزانية الصيانة",
        document_date: "2026-12-21",
        direction: "وارد",
        sender_entity: "وزارة المالية",
        recipient_entity: "الإدارة العامة",
        tags: ["عاجل", "ميزانية"],
        notes: "ملاحظة اختبارية، مع فاصلة \"واقتباس\"",
        compression_preset: "balanced",
        export_images: true,
      },
    });
    const expectedRel1 = "2026-12/وارد/2026-418 - طلب اعتماد ميزانية الصيانة - 2026-12-21.pdf";
    assert.equal(doc1.relative_path, expectedRel1);
    assert.equal(doc1.page_count, 2);
    assert.equal(doc1.archived_by_scanner_id, scanners[0].scannerId);
    assert.equal(doc1.archived_by_scanner_name, "هاتف أحمد - السكرتارية");

    const doc1AbsPath = path.join(archiveRootA, ...expectedRel1.split("/"));
    assert.ok(fs.existsSync(doc1AbsPath), `Archived PDF missing at exact expected path: ${doc1AbsPath}`);
    const doc1PdfInspect = await driver.inspectPdf(doc1AbsPath);
    assert.equal(doc1PdfInspect.page_count, 2);

    // Verify Shared session staging pages were cleared after archiving
    const sharedAfterArchive = await driver.invoke("get_scan_session", { sessionId: "shared" });
    assert.equal(sharedAfterArchive.pages.length, 0, "Scan Session pages must be cleared after archiving");

    // Document 2 (Scanner #1's Individual session, 2 pages, صادر with forbidden Windows chars, traversal, & truncation-to-CON bypass attempt!)
    const doc2 = await driver.invoke("archive_scan_session", {
      request: {
        session_id: `scanner:${scanners[0].scannerId}`,
        ref_number: "CON" + " .".repeat(19) + "X",
        subject: "../../تقرير: \"مالي\" <2026> | هام*جداً...   ",
        document_date: "2026-12-21",
        direction: "صادر",
        sender_entity: "الإدارة العامة",
        recipient_entity: "ديوان المحاسبة",
        tags: ["تقارير"],
        notes: "اختبار محارف ويندوز الممنوعة",
        compression_preset: "high",
        export_images: false,
      },
    });
    assert.ok(!doc2.relative_path.includes(".."), "Sanitizer failed to strip '..'");
    assert.ok(
      doc2.relative_path.startsWith("2026-12/صادر/_CON - "),
      `Truncation-to-reserved-CON bypass! Got relative_path: ${doc2.relative_path}`
    );
    const doc2AbsPath = path.join(archiveRootA, ...doc2.relative_path.split("/"));
    assert.ok(fs.existsSync(doc2AbsPath), `Sanitized PDF missing on disk: ${doc2AbsPath}`);

    // Document 3 (Scanner #2's Individual session, 1 page, داخلي + filename collision test!)
    const doc3 = await driver.invoke("archive_scan_session", {
      request: {
        session_id: `scanner:${scanners[1].scannerId}`,
        ref_number: "م-15",
        subject: "تعميم ساعات الدوام",
        document_date: "2026-12-19",
        direction: "داخلي",
        sender_entity: "الموارد البشرية",
        recipient_entity: "جميع الأقسام",
        tags: ["تعميم"],
        notes: "",
        compression_preset: "small",
        export_images: false,
      },
    });
    assert.equal(doc3.relative_path, "2026-12/داخلي/م-15 - تعميم ساعات الدوام - 2026-12-19.pdf");

    // Upload 1 more page and archive with IDENTICAL ref_number/subject/date/direction to verify " (2).pdf" collision handling!
    await scanners[2].uploadPage({
      imageBytes: createTestPng({ width: 200, height: 260, pageMarker: 77 }),
    });
    const doc4Collision = await driver.invoke("archive_scan_session", {
      request: {
        session_id: "shared",
        ref_number: "م-15",
        subject: "تعميم ساعات الدوام",
        document_date: "2026-12-19",
        direction: "داخلي",
        sender_entity: "الموارد البشرية",
        recipient_entity: "جميع الأقسام",
        tags: ["تعميم"],
        notes: "نسخة ثانية لاختبار التصادم",
        compression_preset: "small",
        export_images: false,
      },
    });
    assert.equal(
      doc4Collision.relative_path,
      "2026-12/داخلي/م-15 - تعميم ساعات الدوام - 2026-12-19 (2).pdf",
      "Duplicate filename collision must append ' (2).pdf'"
    );

    step("D2. Direct SQLite archive-it.db inspection (strict relative forward-slash paths) + search/entities/tags");
    const sqliteReportA = inspectArchiveSqliteDb(archiveRootA, "archive-it.db");
    assert.equal(sqliteReportA.documents.length, 4);

    const entities = await driver.invoke("list_entities", {});
    assert.ok(entities.some((e) => e.name === "وزارة المالية"), "Entity autocomplete missing وزارة المالية");
    const tags = await driver.invoke("list_tags", {});
    assert.ok(tags.some((t) => t.name === "ميزانية"), "Tag list missing ميزانية");

    const searchArabic = await driver.invoke("search_documents", {
      query: { text: "ميزانية", direction: "وارد", tags: ["عاجل"] },
    });
    assert.equal(searchArabic.total, 1);
    assert.equal(searchArabic.documents[0].id, doc1.id);

    step("D3. PORTABILITY & HANDLE-RELEASE TEST: Copy Archive to new path, switch Station, delete original folder!");
    fs.mkdirSync(path.dirname(archiveRootMoved), { recursive: true });
    fs.cpSync(archiveRootA, archiveRootMoved, { recursive: true });

    const movedInfo = await driver.invoke("set_archive_root", { path: archiveRootMoved });
    // Now that Station switched to archiveRootMoved, verify old SQLite handle on archiveRootA/arshfa.db was cleanly closed (no Windows file lock leak!) and delete original folder completely:
    fs.rmSync(archiveRootA, { recursive: true, force: true });
    assert.ok(!fs.existsSync(archiveRootA), "Original Archive folder must be completely gone");

    assert.equal(movedInfo.document_count, 4);
    assert.equal(movedInfo.missing_file_count, 0, "Moved portable Archive must have 0 missing files!");

    const searchAfterMove = await driver.invoke("search_documents", {
      query: { text: "ميزانية" },
    });
    assert.equal(searchAfterMove.total, 1);
    assert.equal(searchAfterMove.documents[0].file_exists, true);

    const pdfBytesMoved = await driver.invoke("get_document_pdf_bytes", { documentId: doc1.id });
    assert.equal(pdfBytesMoved.mime_type, "application/pdf");
    assert.ok(Buffer.from(pdfBytesMoved.data_base64, "base64").subarray(0, 5).toString("ascii") === "%PDF-");

    // Legacy arshfa.db backward-compatibility test: folder with only arshfa.db (no archive-it.db) opens seamlessly!
    const archiveRootLegacy = path.join(tempRoot, "Legacy_Arshfa_Archive");
    fs.cpSync(archiveRootMoved, archiveRootLegacy, { recursive: true });
    fs.renameSync(
      path.join(archiveRootLegacy, "archive-it.db"),
      path.join(archiveRootLegacy, "arshfa.db")
    );
    const legacyInfo = await driver.invoke("set_archive_root", { path: archiveRootLegacy });
    assert.equal(legacyInfo.document_count, 4, "Legacy arshfa.db Archive must open seamlessly with all 4 documents");
    assert.equal(legacyInfo.missing_file_count, 0);
    const legacySearch = await driver.invoke("search_documents", { query: { text: "ميزانية" } });
    assert.equal(legacySearch.total, 1);
    // Switch back to archiveRootMoved and verify handle release on archiveRootLegacy
    await driver.invoke("set_archive_root", { path: archiveRootMoved });
    fs.rmSync(archiveRootLegacy, { recursive: true, force: true });

    // =========================================================================
    // PHASE E: Missing-File Detection, Relink, and Orphan Removal
    // =========================================================================
    step("E1. Externally move/delete PDFs -> verify PIN-bypass block on existing files + scan_missing_files, relink, remove");
    // Hostile security check: remove_missing_document & relink_document_file MUST fail when file_exists == true!
    await assertRejectsIpc(
      () => driver.invoke("remove_missing_document", { documentId: doc1.id }),
      "INVALID_INPUT",
      "remove_missing_document on existing PDF must be blocked to prevent Admin PIN bypass"
    );
    await assertRejectsIpc(
      () => driver.invoke("relink_document_file", { documentId: doc1.id, newPath: path.join(archiveRootMoved, ...doc1.relative_path.split("/")) }),
      "INVALID_INPUT",
      "relink_document_file on existing PDF must be blocked to prevent Admin PIN bypass"
    );

    const doc3MovedPath = path.join(archiveRootMoved, ...doc3.relative_path.split("/"));
    const relocatedPdfPath = path.join(externalFilesDir, "relocated-memo.pdf");
    fs.renameSync(doc3MovedPath, relocatedPdfPath);

    const doc4MovedPath = path.join(archiveRootMoved, ...doc4Collision.relative_path.split("/"));
    fs.unlinkSync(doc4MovedPath);

    const missingScan1 = await driver.invoke("scan_missing_files");
    assert.equal(missingScan1.missing_documents.length, 2, "Expected 2 missing documents detected");

    // Relink doc3 from relocatedPdfPath
    const relinkedDoc3 = await driver.invoke("relink_document_file", {
      documentId: doc3.id,
      newPath: relocatedPdfPath,
    });
    assert.equal(relinkedDoc3.file_exists, true);
    assert.ok(!path.isAbsolute(relinkedDoc3.relative_path), "Relinked path in DB must remain relative!");
    assert.ok(!relinkedDoc3.relative_path.includes(".."), "Relinked path must not traverse outside Archive root!");

    // Remove orphaned doc4
    await driver.invoke("remove_missing_document", { documentId: doc4Collision.id });

    const missingScan2 = await driver.invoke("scan_missing_files");
    assert.equal(missingScan2.missing_documents.length, 0, "Expected 0 missing files after relink + remove");

    // =========================================================================
    // PHASE F: Admin PIN Guard + In-Place lopdf PDF Page Add / Reorder / Delete
    // =========================================================================
    step("F1. Verify mutations are rejected before Admin PIN is configured and when wrong PIN / locked token is used");
    await assertRejectsIpc(
      () =>
        driver.invoke("update_document_metadata", {
          request: {
            document_id: doc1.id,
            unlock_token: "forged_token",
            ref_number: doc1.ref_number,
            subject: "تعديل غير مصرح",
            document_date: doc1.document_date,
            direction: doc1.direction,
            sender_entity: doc1.sender_entity,
            recipient_entity: doc1.recipient_entity,
            tags: doc1.tags,
            notes: doc1.notes,
          },
        }),
      ["PIN_NOT_CONFIGURED", "PIN_LOCKED", "PIN_INVALID"],
      "Metadata edit before PIN setup"
    );

    const pinSetup = await driver.invoke("setup_admin_pin", { pin: "7391" });
    assert.equal(pinSetup.is_configured, true);
    assert.equal(pinSetup.is_unlocked, true);
    assert.ok(pinSetup.unlock_token, "setup_admin_pin should return initial unlock_token");

    // Lock PIN and test wrong PIN rejection across metadata edit, page edit, and document delete
    await driver.invoke("lock_admin_pin");
    await assertRejectsIpc(
      () => driver.invoke("unlock_admin_pin", { pin: "0000" }),
      "PIN_INVALID",
      "Wrong Admin PIN must fail with PIN_INVALID"
    );

    const staleToken = pinSetup.unlock_token;
    await assertRejectsIpc(
      () =>
        driver.invoke("update_document_metadata", {
          request: {
            document_id: doc1.id,
            unlock_token: staleToken,
            ref_number: doc1.ref_number,
            subject: "محاولة برمز منتهي",
            document_date: doc1.document_date,
            direction: doc1.direction,
            sender_entity: doc1.sender_entity,
            recipient_entity: doc1.recipient_entity,
            tags: doc1.tags,
            notes: doc1.notes,
          },
        }),
      ["PIN_LOCKED", "PIN_INVALID"],
      "Metadata edit with locked/revoked token"
    );

    await assertRejectsIpc(
      () =>
        driver.invoke("edit_document_pages_delete", {
          request: {
            document_id: doc1.id,
            unlock_token: "wrong_token",
            page_indices: [0],
          },
        }),
      ["PIN_LOCKED", "PIN_INVALID"],
      "Page delete with wrong token"
    );

    await assertRejectsIpc(
      () =>
        driver.invoke("delete_document", {
          documentId: doc2.id,
          unlockToken: "wrong_token",
          deleteFile: true,
        }),
      ["PIN_LOCKED", "PIN_INVALID"],
      "Document delete with wrong token"
    );

    step("F2. Unlock with valid Admin PIN -> verify metadata edit + automatic safe PDF rename on disk");
    const unlocked = await driver.invoke("unlock_admin_pin", { pin: "7391" });
    assert.equal(unlocked.is_unlocked, true);
    const token = unlocked.unlock_token;
    assert.ok(token && token.length >= 16);

    const oldDoc1DiskPath = path.join(archiveRootMoved, ...doc1.relative_path.split("/"));
    const updatedDoc1 = await driver.invoke("update_document_metadata", {
      request: {
        document_id: doc1.id,
        unlock_token: token,
        ref_number: "2026-418-معدل",
        subject: "اعتماد ميزانية الصيانة السنوية",
        document_date: "2026-12-21",
        direction: "وارد",
        sender_entity: "وزارة المالية",
        recipient_entity: "الإدارة العامة",
        tags: ["عاجل", "ميزانية", "معتمد"],
        notes: "تم التحديث بعد موافقة المدير، قسم \"المالية\"",
        move_file_if_renamed: true,
      },
    });
    assert.equal(
      updatedDoc1.relative_path,
      "2026-12/وارد/2026-418-معدل - اعتماد ميزانية الصيانة السنوية - 2026-12-21.pdf"
    );
    const newDoc1DiskPath = path.join(archiveRootMoved, ...updatedDoc1.relative_path.split("/"));
    assert.ok(fs.existsSync(newDoc1DiskPath), "Renamed PDF must exist at new path");
    assert.ok(!fs.existsSync(oldDoc1DiskPath), "Old PDF path must be moved cleanly (no duplicate left behind)");

    step("F3. In-place lopdf PDF Page Append, Reorder, and Delete + structural PDF parse verification");
    // Doc1 currently has 2 pages: Page 0 (240x320) and Page 1 (300x400 rotated 90 -> 400x300).
    // Let's append 2 more pages with distinct sizes:
    //   - 1 staged Page from Scanner #1 (360x480)
    //   - 1 local PNG file from disk (500x700)
    const stagedExtra = await scanners[0].uploadPage({
      imageBytes: createTestPng({ width: 360, height: 480, pageMarker: 30 }),
    });
    const diskExtraPngPath = path.join(externalFilesDir, "extra_page_500x700.png");
    fs.writeFileSync(diskExtraPngPath, createTestPng({ width: 500, height: 700, pageMarker: 40 }));

    const afterAppend = await driver.invoke("edit_document_pages_append", {
      request: {
        document_id: doc1.id,
        unlock_token: token,
        source_session_page_ids: [stagedExtra.pageId],
        source_file_paths: [diskExtraPngPath],
        compression_preset: "high",
      },
    });
    assert.equal(afterAppend.page_count, 4, "DB page_count after appending 2 pages to 2-page PDF must be 4");

    const pdfAfterAppend = await driver.inspectPdf(newDoc1DiskPath);
    assert.equal(pdfAfterAppend.page_count, 4, "lopdf parsed page_count after append must be 4");
    const dimsBeforeReorder = pdfAfterAppend.page_dimensions;
    assert.equal(dimsBeforeReorder.length, 4);

    // Reorder [3, 0, 2, 1] via lopdf!
    const afterReorder = await driver.invoke("edit_document_pages_reorder", {
      request: {
        document_id: doc1.id,
        unlock_token: token,
        ordered_page_indices: [3, 0, 2, 1],
      },
    });
    assert.equal(afterReorder.page_count, 4);
    const pdfAfterReorder = await driver.inspectPdf(newDoc1DiskPath);
    assert.equal(pdfAfterReorder.page_count, 4);
    assert.deepEqual(
      pdfAfterReorder.page_dimensions,
      [dimsBeforeReorder[3], dimsBeforeReorder[0], dimsBeforeReorder[2], dimsBeforeReorder[1]],
      "lopdf reorder must physically permute PDF pages to [3, 0, 2, 1]!"
    );

    // Invalid permutation must be rejected
    await assertRejectsIpc(
      () =>
        driver.invoke("edit_document_pages_reorder", {
          request: {
            document_id: doc1.id,
            unlock_token: token,
            ordered_page_indices: [0, 0, 1, 2],
          },
        }),
      "INVALID_INPUT",
      "Duplicate index permutation in reorder"
    );

    // Delete page index [1] (leaves 3 pages: old [3, 2, 1])
    const afterDeletePage = await driver.invoke("edit_document_pages_delete", {
      request: {
        document_id: doc1.id,
        unlock_token: token,
        page_indices: [1],
      },
    });
    assert.equal(afterDeletePage.page_count, 3, "DB page_count after deleting 1 page from 4-page PDF must be 3");
    const pdfAfterDelete = await driver.inspectPdf(newDoc1DiskPath);
    assert.equal(pdfAfterDelete.page_count, 3, "lopdf parsed page_count after delete must be 3");
    assert.deepEqual(
      pdfAfterDelete.page_dimensions,
      [dimsBeforeReorder[3], dimsBeforeReorder[2], dimsBeforeReorder[1]],
      "lopdf delete index 1 must leave exact pages [old3, old2, old1]"
    );

    // Deleting ALL pages must be rejected and leave the 3-page PDF uncorrupted!
    await assertRejectsIpc(
      () =>
        driver.invoke("edit_document_pages_delete", {
          request: {
            document_id: doc1.id,
            unlock_token: token,
            page_indices: [0, 1, 2],
          },
        }),
      "INVALID_INPUT",
      "Deleting all pages of an archived PDF must fail with INVALID_INPUT"
    );
    const pdfStillIntact = await driver.inspectPdf(newDoc1DiskPath);
    assert.equal(pdfStillIntact.page_count, 3);

    // Verify no leftover .tmp files leaked inside Archive folder after atomic lopdf edits!
    const allArchiveFiles = walkFiles(archiveRootMoved);
    const leakedTemps = allArchiveFiles.filter((f) => f.endsWith(".tmp") || f.includes(".tmp."));
    assert.deepEqual(leakedTemps, [], `Leaked temp files inside Archive folder: ${leakedTemps.join(", ")}`);

    // Also test Admin PIN-guarded delete_document on doc2
    const doc2MovedPath = path.join(archiveRootMoved, ...doc2.relative_path.split("/"));
    assert.ok(fs.existsSync(doc2MovedPath));
    await driver.invoke("delete_document", {
      documentId: doc2.id,
      unlockToken: token,
      deleteFile: true,
    });
    assert.ok(!fs.existsSync(doc2MovedPath), "delete_document with deleteFile=true must remove PDF on disk");

    // =========================================================================
    // PHASE G: Arabic CSV Ledger Export with UTF-8 BOM (EF BB BF)
    // =========================================================================
    step("G1. Verify Arabic CSV export starts with UTF-8 BOM (EF BB BF) and contains archived_by_scanner_name");
    const csvArPath = path.join(externalFilesDir, "ledger-ar.csv");
    const csvEnPath = path.join(externalFilesDir, "ledger-en.csv");

    const csvArRes = await driver.invoke("export_archive_csv", {
      query: {},
      outputPath: csvArPath,
      locale: "ar",
    });
    assert.equal(csvArRes.row_count, 2); // doc1 (3 pages) and relinked doc3 (1 page)
    const parsedAr = verifyUtf8BomCsvFile(csvArPath);
    assert.equal(parsedAr.headers.length, 13, `Expected 13 CSV columns per spec.md §8, got ${parsedAr.headers.length}: ${parsedAr.headers.join(" | ")}`);
    assert.equal(parsedAr.dataRows.length, 2);

    // Also verify English header export so we can verify exact column indices & RFC 4180 escaping
    await driver.invoke("export_archive_csv", {
      query: {},
      outputPath: csvEnPath,
      locale: "en",
    });
    const parsedEn = verifyUtf8BomCsvFile(csvEnPath);
    assert.equal(parsedEn.headers.length, 13);

    // Spec §8 column order:
    // 0: ref_number, 1: subject, 2: document_date, 3: direction, 4: sender_entity, 5: recipient_entity,
    // 6: tags, 7: page_count, 8: archived_by_scanner_name, 9: archived_by_scanner_id,
    // 10: notes, 11: relative_path, 12: created_at
    const doc1CsvRow = parsedAr.dataRows.find((r) => r[0] === "2026-418-معدل");
    assert.ok(doc1CsvRow, "CSV missing updated Arabic Document row 2026-418-معدل");
    assert.equal(doc1CsvRow[1], "اعتماد ميزانية الصيانة السنوية");
    assert.equal(doc1CsvRow[3], "وارد");
    assert.equal(doc1CsvRow[7], "3", "CSV page_count should reflect updated 3 pages after lopdf edits");
    assert.equal(doc1CsvRow[8], "هاتف أحمد - السكرتارية", "CSV column 9 (index 8) must be archived_by_scanner_name");
    assert.equal(doc1CsvRow[9], scanners[0].scannerId, "CSV column 10 (index 9) must be archived_by_scanner_id");
    assert.equal(
      doc1CsvRow[10],
      'تم التحديث بعد موافقة المدير، قسم "المالية"',
      "RFC 4180 quoted/comma/escaped-quote notes roundtrip mismatch"
    );
    assert.ok(!path.isAbsolute(doc1CsvRow[11]), "CSV relative_path column must be relative");

    // Final portable SQLite sanity check on moved Archive after all mutations
    const finalSqlite = inspectArchiveSqliteDb(archiveRootMoved);
    assert.equal(finalSqlite.documents.length, 2);

    // Hostile check: blank ref_number ("no-ref" fallback) + SQLite LIKE '%'/'_' wildcard escaping + zero leaked staging files
    step("G2. Hostile regressions: blank ref_number ('no-ref'), LIKE '%'/'_' escaping, and zero leaked staging files");
    await scanners[0].uploadPage({
      imageBytes: createTestPng({ width: 180, height: 240, pageMarker: 88 }),
    });
    const noRefDoc = await driver.invoke("archive_scan_session", {
      request: {
        session_id: "shared",
        ref_number: "",
        subject: "مذكرة داخلية بدون رقم إشاري",
        document_date: "2026-12-21",
        direction: "داخلي",
        sender_entity: "مكتب المتابعة",
        recipient_entity: "الأرشيف",
        tags: [],
        notes: "",
        compression_preset: "small",
        export_images: false,
      },
    });
    assert.equal(
      noRefDoc.relative_path,
      "2026-12/داخلي/no-ref - مذكرة داخلية بدون رقم إشاري - 2026-12-21.pdf",
      "Empty ref_number must archive cleanly using 'no-ref' filename fallback"
    );

    // SQLite LIKE wildcard injection test: searching for "100%" when no document contains literal "100%" must return 0!
    const pctSearch = await driver.invoke("search_documents", {
      query: { text: "%" },
    });
    assert.equal(pctSearch.total, 0, "Unescaped '%' in search_documents matched all documents!");

    if (driver.dataDir) {
      const stagingFiles = walkFiles(path.join(driver.dataDir, "staging"));
      assert.deepEqual(
        stagingFiles,
        [],
        `Leaked temp/staging files in dataDir/staging after all sessions archived: ${stagingFiles.join(", ")}`
      );
    }

    console.log(`\n[OK] ALL ${stepLog.length} LIVE E2E PHASES PASSED 100%!`);
  } finally {
    for (const sc of activeScanners) {
      sc.disconnectWs();
    }
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // ignore Windows transient handle release delay in temp cleanup
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx !== -1 ? args[idx + 1] : null;
  };

  const stationUrl = getArg("--station-url");
  const ipcUrl = getArg("--ipc-url");
  const driverBin =
    getArg("--driver-bin") ||
    path.resolve(__dirname, "station-driver", "target", "debug", "station-driver.exe");

  if (stationUrl && ipcUrl) {
    const client = new StationDriverClient({ stationUrl, ipcUrl, dataDir: null });
    await runLiveE2ESuite(client);
    return;
  }

  assert.ok(
    fs.existsSync(driverBin),
    `station-driver binary not found at ${driverBin}. Build tests/station-driver first or pass --station-url & --ipc-url.`
  );
  const runTmp = fs.mkdtempSync(path.join(os.tmpdir(), "archive-it-driver-"));
  const { child, client } = await launchStationDriver(driverBin, runTmp);
  try {
    await runLiveE2ESuite(client);
  } finally {
    child.kill();
    await sleep(200);
    try {
      fs.rmSync(runTmp, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("[FAIL] Live E2E Suite failed:", err);
    process.exit(1);
  });
}
