// Protocol & Fixture Validator for Archive it (Node v24+, zero external dependencies)
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROTOCOL_DIR = path.resolve(__dirname, "..", "protocol");

function readJson(relPath) {
  const full = path.join(PROTOCOL_DIR, relPath);
  assert.ok(fs.existsSync(full), `Missing protocol file: ${relPath}`);
  const raw = fs.readFileSync(full, "utf8");
  return JSON.parse(raw);
}

// Lightweight Draft 2020-12 JSON Schema subset validator tailored to Archive it protocol schemas
function validateAgainstSchema(value, schema) {
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((sub) => validateAgainstSchema(value, sub).ok);
    if (matches.length !== 1) {
      return { ok: false, reason: `Expected exactly 1 oneOf branch to match, got ${matches.length}` };
    }
    return { ok: true };
  }

  if (Object.prototype.hasOwnProperty.call(schema, "const")) {
    if (value !== schema.const) {
      return { ok: false, reason: `Expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}` };
    }
  }

  if (schema.type) {
    const allowedTypes = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actualType =
      value === null
        ? "null"
        : Array.isArray(value)
          ? "array"
          : Number.isInteger(value)
            ? "integer"
            : typeof value;

    const typeOk = allowedTypes.some((t) => {
      if (t === "integer") return typeof value === "number" && Number.isInteger(value);
      if (t === "number") return typeof value === "number" && Number.isFinite(value);
      return actualType === t;
    });
    if (!typeOk) {
      return { ok: false, reason: `Type mismatch: expected ${allowedTypes.join("|")}, got ${actualType}` };
    }
  }

  if (schema.enum && !schema.enum.includes(value)) {
    return { ok: false, reason: `Value ${JSON.stringify(value)} not in enum` };
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      return { ok: false, reason: `String shorter than minLength ${schema.minLength}` };
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      return { ok: false, reason: `String longer than maxLength ${schema.maxLength}` };
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      return { ok: false, reason: `String ${JSON.stringify(value)} failed pattern ${schema.pattern}` };
    }
    if (schema.format === "date-time") {
      const isoRe = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
      if (!isoRe.test(value) || Number.isNaN(Date.parse(value))) {
        return { ok: false, reason: `Invalid RFC3339 date-time: ${value}` };
      }
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      return { ok: false, reason: `Number ${value} < minimum ${schema.minimum}` };
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      return { ok: false, reason: `Number ${value} > maximum ${schema.maximum}` };
    }
  }

  if (Array.isArray(value)) {
    if (schema.items) {
      for (const item of value) {
        const res = validateAgainstSchema(item, schema.items);
        if (!res.ok) return res;
      }
    }
    if (schema.uniqueItems) {
      const set = new Set(value.map((v) => JSON.stringify(v)));
      if (set.size !== value.length) {
        return { ok: false, reason: "Duplicate items in uniqueItems array" };
      }
    }
  }

  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    if (schema.required) {
      for (const reqKey of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(value, reqKey)) {
          return { ok: false, reason: `Missing required field '${reqKey}'` };
        }
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const key of Object.keys(value)) {
        if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) {
          return { ok: false, reason: `Unexpected additional property '${key}'` };
        }
      }
    }
    if (schema.properties) {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        if (Object.prototype.hasOwnProperty.call(value, key)) {
          const res = validateAgainstSchema(value[key], propSchema);
          if (!res.ok) return { ok: false, reason: `${key}: ${res.reason}` };
        }
      }
    }
  }

  return { ok: true };
}

// Reference implementation of protocol/spec.md Section 7 Deterministic Windows Filename Sanitizer
const RESERVED_NAMES = new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);

export function sanitizeComponent(input, fallback, maxUtf16Units) {
  // 1. Forbidden chars + ASCII control chars (0x00..0x1F, 0x7F) -> " "
  let s = String(input).replace(/[/\\:*?"<>|\x00-\x1f\x7f]/g, " ");
  // 2. Replace every ".." with " "
  while (s.includes("..")) {
    s = s.replace(/\.\./g, " ");
  }
  // 3. Collapse consecutive whitespace to single ASCII space
  s = s.replace(/\s+/g, " ");
  // 4. Trim leading & trailing spaces and dots
  s = s.replace(/^[ .]+|[ .]+$/g, "");
  // 5. Truncate cleanly on Unicode code-point boundaries within maxUtf16Units & re-trim trailing spaces/dots
  if (s.length > maxUtf16Units) {
    let acc = "";
    for (const cp of s) {
      if (acc.length + cp.length > maxUtf16Units) break;
      acc += cp;
    }
    s = acc.replace(/[ .]+$/g, "");
  }
  // 6. Fallback when empty
  if (s.length === 0) {
    s = fallback;
  }
  // 7. Prefix "_" if stem before first "." (trimmed) is a Windows reserved device name
  const stemBeforeDot = s.split(".")[0].trim().toUpperCase();
  if (RESERVED_NAMES.has(stemBeforeDot)) {
    s = `_${s}`;
    if (s.length > maxUtf16Units) {
      let acc = "";
      for (const cp of s) {
        if (acc.length + cp.length > maxUtf16Units) break;
        acc += cp;
      }
      s = acc.replace(/[ .]+$/g, "") || fallback;
    }
  }
  return s;
}

export function buildExpectedRelativePath({ ref_number, subject, document_date, direction }) {
  assert.match(document_date, /^\d{4}-\d{2}-\d{2}$/, `Invalid document_date: ${document_date}`);
  assert.ok(["وارد", "صادر", "داخلي"].includes(direction), `Invalid direction: ${direction}`);
  const yyyyMm = document_date.slice(0, 7);
  const cleanRef = sanitizeComponent(ref_number, "no-ref", 40);
  const cleanSubject = sanitizeComponent(subject, "untitled", 100);
  return `${yyyyMm}/${direction}/${cleanRef} - ${cleanSubject} - ${document_date}.pdf`;
}

function run() {
  let checks = 0;

  assert.ok(fs.existsSync(path.join(PROTOCOL_DIR, "spec.md")), "protocol/spec.md must exist");
  assert.ok(fs.existsSync(path.join(PROTOCOL_DIR, "tauri-ipc.md")), "protocol/tauri-ipc.md must exist");

  const qrSchema = readJson("schemas/qr-pairing.schema.json");
  const healthSchema = readJson("schemas/health-response.schema.json");
  const wsScannerSchema = readJson("schemas/ws-scanner-to-station.schema.json");
  const wsStationSchema = readJson("schemas/ws-station-to-scanner.schema.json");
  const ackSchema = readJson("schemas/page-upload-ack.schema.json");
  const archiveSchema = readJson("schemas/archive-metadata.schema.json");

  const suitePairs = [
    ["qr-pairing", qrSchema, readJson("fixtures/qr-pairing.valid.json"), readJson("fixtures/qr-pairing.invalid.json")],
    ["health-response", healthSchema, readJson("fixtures/health-response.valid.json"), []],
    ["page-upload-ack", ackSchema, readJson("fixtures/page-upload-ack.valid.json"), readJson("fixtures/page-upload-ack.invalid.json")],
    ["archive-metadata", archiveSchema, readJson("fixtures/archive-metadata.valid.json"), readJson("fixtures/archive-metadata.invalid.json")],
  ];

  for (const [label, schema, validCases, invalidCases] of suitePairs) {
    for (const c of validCases) {
      const res = validateAgainstSchema(c.payload, schema);
      assert.ok(res.ok, `[${label}] valid case '${c.name}' failed: ${res.reason}`);
      checks++;
    }
    for (const c of invalidCases) {
      const res = validateAgainstSchema(c.payload, schema);
      assert.ok(!res.ok, `[${label}] invalid case '${c.name}' unexpectedly passed schema!`);
      checks++;
    }
  }

  const wsValid = readJson("fixtures/ws-messages.valid.json");
  const wsInvalid = readJson("fixtures/ws-messages.invalid.json");
  for (const c of wsValid.scanner_to_station) {
    const res = validateAgainstSchema(c.payload, wsScannerSchema);
    assert.ok(res.ok, `[ws.scanner_to_station] valid '${c.name}' failed: ${res.reason}`);
    checks++;
  }
  for (const c of wsValid.station_to_scanner) {
    const res = validateAgainstSchema(c.payload, wsStationSchema);
    assert.ok(res.ok, `[ws.station_to_scanner] valid '${c.name}' failed: ${res.reason}`);
    checks++;
  }
  for (const c of wsInvalid.scanner_to_station) {
    const res = validateAgainstSchema(c.payload, wsScannerSchema);
    assert.ok(!res.ok, `[ws.scanner_to_station] invalid '${c.name}' unexpectedly passed!`);
    checks++;
  }
  for (const c of wsInvalid.station_to_scanner) {
    const res = validateAgainstSchema(c.payload, wsStationSchema);
    assert.ok(!res.ok, `[ws.station_to_scanner] invalid '${c.name}' unexpectedly passed!`);
    checks++;
  }

  // Validate filename sanitization cases
  const sanCases = readJson("fixtures/filename-sanitization.cases.json");
  for (const c of sanCases) {
    const actual = buildExpectedRelativePath(c);
    if (c.expected_relative_path) {
      assert.equal(actual, c.expected_relative_path, `[sanitizer] '${c.name}' mismatch`);
    }
    if (c.max_subject_utf16_len) {
      const cleanSubj = sanitizeComponent(c.subject, "untitled", c.max_subject_utf16_len);
      assert.ok(cleanSubj.length <= c.max_subject_utf16_len, `[sanitizer] '${c.name}' exceeded max len`);
      assert.ok(!cleanSubj.includes("\uFFFD"), `[sanitizer] '${c.name}' produced broken UTF-8/UTF-16 surrogate`);
    }
    // Universal safety invariants on output relative path
    assert.ok(!actual.includes(".."), `[sanitizer] '${c.name}' contains '..'`);
    assert.ok(!actual.includes("\\"), `[sanitizer] '${c.name}' contains backslash`);
    assert.match(actual, /^\d{4}-\d{2}\/(وارد|صادر|داخلي)\/[^/\\:*?"<>|]+\.pdf$/);
    checks++;
  }

  console.log(`[OK] Protocol validation passed (${checks} schema & sanitizer fixture assertions).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run();
}
