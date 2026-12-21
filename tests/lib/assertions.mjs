// Assertions, RFC 4180 CSV inspector, and SQLite Archive Portability inspector (Node v24+)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Parses an RFC 4180 CSV string (after stripping UTF-8 BOM) into an array of string arrays.
 * Supports quoted fields containing commas, escaped quotes (""), and CRLF/LF newlines.
 */
export function parseRfc4180Csv(csvText) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < csvText.length) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
    } else {
      if (ch === '"') {
        inQuotes = true;
        i++;
      } else if (ch === ",") {
        row.push(field);
        field = "";
        i++;
      } else if (ch === "\r") {
        if (csvText[i + 1] === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
        i++;
      } else if (ch === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
        i++;
      } else {
        field += ch;
        i++;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Verifies a CSV file on disk starts with UTF-8 BOM (EF BB BF) and returns parsed rows.
 */
export function verifyUtf8BomCsvFile(csvFilePath) {
  assert.ok(fs.existsSync(csvFilePath), `CSV export file does not exist: ${csvFilePath}`);
  const rawBuf = fs.readFileSync(csvFilePath);
  assert.ok(rawBuf.length >= 4, "CSV export file is too small");
  assert.equal(rawBuf[0], 0xef, "CSV byte 0 must be 0xEF (UTF-8 BOM)");
  assert.equal(rawBuf[1], 0xbb, "CSV byte 1 must be 0xBB (UTF-8 BOM)");
  assert.equal(rawBuf[2], 0xbf, "CSV byte 2 must be 0xBF (UTF-8 BOM)");

  const textWithoutBom = rawBuf.subarray(3).toString("utf8");
  const rows = parseRfc4180Csv(textWithoutBom);
  assert.ok(rows.length >= 1, "CSV must contain at least a header row");
  return { byteSize: rawBuf.length, headers: rows[0], dataRows: rows.slice(1) };
}

/**
 * Directly inspects <archiveRoot>/archive-it.db (or legacy arshfa.db) using Node v24 built-in node:sqlite
 * to assert zero absolute paths, zero backslashes, zero '..' traversal, and returns all rows.
 */
export function inspectArchiveSqliteDb(archiveRoot, dbFilename = "archive-it.db") {
  const dbPath = path.join(archiveRoot, dbFilename);
  assert.ok(fs.existsSync(dbPath), `Missing portable SQLite index at ${dbPath}`);
  const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r) => r.name);

    assert.ok(tables.includes("documents"), `${dbFilename} missing 'documents' table (found: ${tables.join(", ")})`);

    const docs = db.prepare("SELECT * FROM documents ORDER BY id ASC").all();
    for (const d of docs) {
      const rel = d.relative_path;
      assert.equal(typeof rel, "string", `Document ${d.id} relative_path must be string`);
      assert.ok(!path.isAbsolute(rel), `Non-portable absolute path in ${dbFilename}: ${rel}`);
      assert.ok(!/^[A-Za-z]:/.test(rel), `Drive letter leaked into ${dbFilename} relative_path: ${rel}`);
      assert.ok(!rel.includes("\\"), `Backslash leaked into ${dbFilename} relative_path: ${rel}`);
      assert.ok(!rel.includes(".."), `Path traversal '..' leaked into ${dbFilename} relative_path: ${rel}`);
      assert.match(
        rel,
        /^\d{4}-(0[1-9]|1[0-2])\/(وارد|صادر|داخلي)\/.+\.pdf$/,
        `relative_path '${rel}' violates ADR-0007 layout <YYYY-MM>/<Direction>/<Ref> - <Subject> - <Date>.pdf`
      );
    }

    return { dbFilename, tables, documents: docs };
  } finally {
    db.close();
  }
}

/**
 * Recursively lists files in a directory relative to root.
 */
export function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}
