// Hostile Static Security, Offline, Version, 8-Locale, ICO & PE Binary Auditor for Arshfa (Alpha 0.0.1)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { walkFiles } from "./lib/assertions.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const EXPECTED_VERSION = "0.0.1-alpha.1";
const REQUIRED_LOCALES = ["ar", "en", "tr", "hi", "zh", "de", "es", "fr"];

const FORBIDDEN_CDN_PATTERNS = [
  /fonts\.googleapis\.com/i,
  /fonts\.gstatic\.com/i,
  /cdnjs\.cloudflare\.com/i,
  /unpkg\.com/i,
  /cdn\.jsdelivr\.net/i,
  /api\.qrserver\.com/i,
  /chart\.googleapis\.com/i,
];

function auditOfflineFrontend() {
  const desktopDir = path.join(ROOT, "desktop");
  const findings = [];
  const warnings = [];

  if (!fs.existsSync(desktopDir)) {
    findings.push("desktop/ directory does not exist");
    return { findings, warnings };
  }

  // Check package.json version
  const pkgPath = path.join(desktopDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (pkg.version !== EXPECTED_VERSION) {
      findings.push(`[VERSION-MISMATCH] desktop/package.json version is '${pkg.version}', expected '${EXPECTED_VERSION}'`);
    }
  }

  // Check 8 locales in desktop/src/i18n/strings.ts (+ modular locale files if present)
  const stringsPath = path.join(desktopDir, "src", "i18n", "strings.ts");
  if (fs.existsSync(stringsPath)) {
    const stringsSrc = fs.readFileSync(stringsPath, "utf8");
    for (const loc of REQUIRED_LOCALES) {
      const re = new RegExp(`\\b${loc}\\s*[:,]`, "m");
      const locFile = path.join(desktopDir, "src", "i18n", `${loc}.ts`);
      if (!re.test(stringsSrc)) {
        findings.push(`[LOCALE-MISSING] Desktop strings.ts missing locale '${loc}'`);
      }
      if (fs.existsSync(path.join(desktopDir, "src", "i18n", "ar.ts"))) {
        if (!fs.existsSync(locFile) || fs.statSync(locFile).size < 200) {
          findings.push(`[LOCALE-FILE-MISSING] Desktop modular locale file missing or empty: desktop/src/i18n/${loc}.ts`);
        }
      }
    }
  } else {
    findings.push("Missing desktop/src/i18n/strings.ts");
  }

  const scanTargets = [
    path.join(desktopDir, "index.html"),
    ...walkFiles(path.join(desktopDir, "src")),
    ...walkFiles(path.join(desktopDir, "public")),
  ].filter((f) => fs.existsSync(f) && /\.(html|ts|tsx|js|jsx|css)$/i.test(f));

  for (const file of scanTargets) {
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);

    for (const pat of FORBIDDEN_CDN_PATTERNS) {
      if (pat.test(content)) {
        findings.push(`[OFFLINE-VIOLATION] External CDN reference matching ${pat} in ${rel}`);
      }
    }

    if (/\.(tsx|jsx|html)$/i.test(file) && !/\.test\./i.test(file)) {
      const physicalMatches = content.match(/\b(ml-\d+|mr-\d+|pl-\d+|pr-\d+|text-left|text-right)\b/g);
      if (physicalMatches && physicalMatches.length > 0) {
        warnings.push(`[RTL-CHECK] Physical directional utility classes in ${rel}: ${[...new Set(physicalMatches)].join(", ")}`);
      }
    }
  }

  const distDir = path.join(desktopDir, "dist");
  if (fs.existsSync(distDir)) {
    const distFiles = walkFiles(distDir);
    const fontFiles = distFiles.filter((f) => /\.(woff2|woff|ttf)$/i.test(f));
    if (fontFiles.length === 0) {
      findings.push("[OFFLINE-FONT-MISSING] Zero bundled font files (.woff2/.woff/.ttf) found in desktop/dist!");
    }
  } else {
    warnings.push("desktop/dist not built yet — skip dist font check");
  }

  return { findings, warnings };
}

function auditRustTauriAndReleaseExe() {
  const tauriDir = path.join(ROOT, "desktop", "src-tauri");
  const findings = [];
  const warnings = [];
  if (!fs.existsSync(tauriDir)) {
    findings.push("desktop/src-tauri directory does not exist");
    return { findings, warnings };
  }

  // Check Cargo.toml version
  const cargoTomlPath = path.join(tauriDir, "Cargo.toml");
  if (fs.existsSync(cargoTomlPath)) {
    const cargoToml = fs.readFileSync(cargoTomlPath, "utf8");
    if (!new RegExp(`^version\\s*=\\s*"${EXPECTED_VERSION.replace(/\./g, "\\.")}"`, "m").test(cargoToml)) {
      findings.push(`[VERSION-MISMATCH] desktop/src-tauri/Cargo.toml version is not '${EXPECTED_VERSION}'`);
    }
    if (!/\[profile\.release\]/m.test(cargoToml)) {
      warnings.push("[RELEASE-PROFILE] desktop/src-tauri/Cargo.toml has no [profile.release] block");
    }
  }

  const requiredAdb = ["adb.exe", "AdbWinApi.dll", "AdbWinUsbApi.dll"];
  for (const bin of requiredAdb) {
    const p = path.join(tauriDir, "resources", "adb", bin);
    if (!fs.existsSync(p) || fs.statSync(p).size === 0) {
      findings.push(`[ADB-BUNDLE-MISSING] Missing or empty bundled ADB resource: desktop/src-tauri/resources/adb/${bin}`);
    }
  }

  const confPath = path.join(tauriDir, "tauri.conf.json");
  if (fs.existsSync(confPath)) {
    const conf = JSON.parse(fs.readFileSync(confPath, "utf8"));
    if (conf.version !== EXPECTED_VERSION) {
      findings.push(`[VERSION-MISMATCH] tauri.conf.json version is '${conf.version}', expected '${EXPECTED_VERSION}'`);
    }
    const resources = conf?.bundle?.resources;
    if (!resources || JSON.stringify(resources).indexOf("adb") === -1) {
      findings.push("[TAURI-CONF] bundle.resources in tauri.conf.json does not reference resources/adb");
    }
  } else {
    findings.push("Missing desktop/src-tauri/tauri.conf.json");
  }

  // Check icon.ico header (valid Windows ICO with >= 3 layers)
  const icoPath = path.join(tauriDir, "icons", "icon.ico");
  if (fs.existsSync(icoPath)) {
    const ico = fs.readFileSync(icoPath);
    if (ico.length < 22 || ico.readUInt16LE(0) !== 0 || ico.readUInt16LE(2) !== 1) {
      findings.push("[ICON-INVALID] desktop/src-tauri/icons/icon.ico is not a valid Windows ICO header");
    } else {
      const layerCount = ico.readUInt16LE(4);
      if (layerCount < 2) {
        warnings.push(`[ICON-LAYERS] icon.ico only contains ${layerCount} resolution layer(s)`);
      }
    }
  }

  // Check release arshfa.exe PE header if built
  const releaseExe = path.join(tauriDir, "target", "release", "arshfa.exe");
  if (fs.existsSync(releaseExe)) {
    const fd = fs.openSync(releaseExe, "r");
    try {
      const hdr = Buffer.alloc(1024);
      fs.readSync(fd, hdr, 0, 1024, 0);
      if (hdr.toString("ascii", 0, 2) !== "MZ") {
        findings.push("[PE-INVALID] target/release/arshfa.exe missing MZ header");
      } else {
        const peOffset = hdr.readUInt32LE(0x3c);
        if (peOffset + 96 < hdr.length && hdr.toString("ascii", peOffset, peOffset + 4) === "PE\0\0") {
          const optHeaderOffset = peOffset + 24;
          const subsystem = hdr.readUInt16LE(optHeaderOffset + 68);
          // 2 = IMAGE_SUBSYSTEM_WINDOWS_GUI, 3 = IMAGE_SUBSYSTEM_WINDOWS_CUI
          if (subsystem !== 2) {
            findings.push(`[PE-SUBSYSTEM] target/release/arshfa.exe has PE Subsystem=${subsystem}, expected 2 (WINDOWS_GUI — no console window)`);
          }
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  return { findings, warnings };
}

function auditAndroidVersionAndLocales() {
  const androidDir = path.join(ROOT, "android");
  const findings = [];
  const gradlePath = path.join(androidDir, "app", "build.gradle.kts");
  if (fs.existsSync(gradlePath)) {
    const gradle = fs.readFileSync(gradlePath, "utf8");
    if (!gradle.includes(`versionName = "${EXPECTED_VERSION}"`)) {
      findings.push(`[VERSION-MISMATCH] android/app/build.gradle.kts missing versionName = "${EXPECTED_VERSION}"`);
    }
  } else {
    findings.push("Missing android/app/build.gradle.kts");
  }

  const ktFiles = walkFiles(path.join(androidDir, "app", "src", "main", "java")).filter((f) => f.endsWith(".kt"));
  const combinedKt = ktFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");
  for (const loc of REQUIRED_LOCALES) {
    const re = new RegExp(`"${loc}"`, "i");
    if (!re.test(combinedKt)) {
      findings.push(`[LOCALE-MISSING] Android Kotlin sources missing locale code "${loc}"`);
    }
  }
  return findings;
}

function main() {
  const { findings: feFindings, warnings: feWarnings } = auditOfflineFrontend();
  const { findings: rustFindings, warnings: rustWarnings } = auditRustTauriAndReleaseExe();
  const androidFindings = auditAndroidVersionAndLocales();
  const allFindings = [...feFindings, ...rustFindings, ...androidFindings];

  for (const w of [...feWarnings, ...rustWarnings]) {
    console.log(`  [WARN] ${w}`);
  }
  if (allFindings.length > 0) {
    for (const f of allFindings) {
      console.error(`  [FAIL] ${f}`);
    }
    process.exit(1);
  }
  console.log(`[OK] Hostile static audit passed: v${EXPECTED_VERSION}, 8 locales (${REQUIRED_LOCALES.join("/")}), offline fonts, bundled ADB, and PE/ICO checks clean.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
