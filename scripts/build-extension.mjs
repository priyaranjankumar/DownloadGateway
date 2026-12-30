#!/usr/bin/env node
/**
 * Deterministic, zero-dependency packager for the Chrome and Firefox MV3 extensions.
 *
 * Usage:
 *   node scripts/build-extension.mjs [chrome|firefox|all]
 *
 * Outputs (under dist/):
 *   - dist/chrome/
 *   - dist/download-gateway-chrome-v<version>.zip
 *   - dist/firefox/
 *   - dist/download-gateway-firefox-v<version>.zip
 *   - dist/SHA256SUMS.txt
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const CHROME_SRC = path.join(REPO_ROOT, 'extension', 'chrome');
const FIREFOX_SRC = path.join(REPO_ROOT, 'extension', 'firefox');
const DIST_DIR = path.join(REPO_ROOT, 'dist');

const IGNORED_FILENAMES = new Set(['.DS_Store', 'Thumbs.db']);
const VERSION_RE = /^\d+(?:\.\d+){1,3}$/;
const MIN_VERSION_RE = /^\d+(?:\.\d+){0,2}$/;
const GECKO_EMAIL_ID_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const GECKO_UUID_ID_RE = /^\{[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\}$/;

const PYTHON_ZIP_SCRIPT = `
import os, sys, zipfile

src_dir = sys.argv[1]
out_zip = sys.argv[2]
fixed_dt = (2020, 1, 1, 0, 0, 0)

files = []
for root, dirs, names in os.walk(src_dir):
    dirs.sort()
    for name in sorted(names):
        full = os.path.join(root, name)
        rel = os.path.relpath(full, src_dir).replace(os.sep, "/")
        files.append((rel, full))
files.sort(key=lambda item: item[0])

with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for rel, full in files:
        with open(full, "rb") as fh:
            data = fh.read()
        info = zipfile.ZipInfo(rel, date_time=fixed_dt)
        info.compress_type = zipfile.ZIP_DEFLATED
        info.create_system = 3  # Unix
        info.external_attr = 0o100644 << 16
        zf.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
`;

const PYTHON_LIST_ZIP_SCRIPT = `
import json, sys, zipfile

with zipfile.ZipFile(sys.argv[1], "r") as zf:
    print(json.dumps(sorted(zf.namelist())))
`;

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

function readJson(filePath, label) {
  if (!fs.existsSync(filePath)) {
    fail(`Missing ${label}: ${path.relative(REPO_ROOT, filePath)}`);
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      fail(`${label} must be a JSON object`);
    }
    return parsed;
  } catch (err) {
    fail(`Invalid JSON in ${label} (${path.relative(REPO_ROOT, filePath)}): ${err.message}`);
  }
}

function listFilesSorted(dirPath, prefix = '') {
  const out = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesSorted(full, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

function copyExtensionTree(srcDir, destDir, { excludeTopLevel = new Set() } = {}) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });

  function copyRecursive(currentSrc, currentDest, isTopLevel) {
    const entries = fs.readdirSync(currentSrc, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (IGNORED_FILENAMES.has(entry.name)) continue;
      if (isTopLevel && excludeTopLevel.has(entry.name)) continue;

      const from = path.join(currentSrc, entry.name);
      const to = path.join(currentDest, entry.name);
      if (entry.isDirectory()) {
        fs.mkdirSync(to, { recursive: true });
        copyRecursive(from, to, false);
      } else if (entry.isFile()) {
        fs.copyFileSync(from, to);
        fs.chmodSync(to, 0o644);
      } else if (entry.isSymbolicLink()) {
        fail(`Unexpected symlink in extension source: ${path.relative(REPO_ROOT, from)}`);
      }
    }
  }

  copyRecursive(srcDir, destDir, true);
}

function collectManifestReferencedFiles(manifest) {
  const refs = new Set();
  const addRef = (value, field) => {
    if (typeof value !== 'string' || value.trim() === '') {
      fail(`Manifest field "${field}" must be a non-empty string path`);
    }
    refs.add({ field, file: value });
  };
  const addIconField = (value, field) => {
    if (!value) return;
    if (typeof value === 'string') {
      addRef(value, field);
      return;
    }
    if (typeof value === 'object' && !Array.isArray(value)) {
      for (const [size, iconPath] of Object.entries(value)) {
        addRef(iconPath, `${field}.${size}`);
      }
      return;
    }
    fail(`Manifest field "${field}" must be a string or object`);
  };

  addIconField(manifest.icons, 'icons');

  if (manifest.action && typeof manifest.action === 'object') {
    addIconField(manifest.action.default_icon, 'action.default_icon');
    if (manifest.action.default_popup !== undefined) {
      addRef(manifest.action.default_popup, 'action.default_popup');
    }
  }

  if (manifest.background && typeof manifest.background === 'object') {
    if (manifest.background.service_worker !== undefined) {
      addRef(manifest.background.service_worker, 'background.service_worker');
    }
    if (manifest.background.scripts !== undefined) {
      if (!Array.isArray(manifest.background.scripts) || manifest.background.scripts.length === 0) {
        fail('Manifest field "background.scripts" must be a non-empty array');
      }
      manifest.background.scripts.forEach((script, idx) => {
        addRef(script, `background.scripts[${idx}]`);
      });
    }
  }

  if (manifest.options_page !== undefined) {
    addRef(manifest.options_page, 'options_page');
  }
  if (manifest.options_ui && typeof manifest.options_ui === 'object' && manifest.options_ui.page !== undefined) {
    addRef(manifest.options_ui.page, 'options_ui.page');
  }
  if (manifest.devtools_page !== undefined) {
    addRef(manifest.devtools_page, 'devtools_page');
  }
  if (manifest.side_panel && typeof manifest.side_panel === 'object' && manifest.side_panel.default_path !== undefined) {
    addRef(manifest.side_panel.default_path, 'side_panel.default_path');
  }
  if (manifest.sidebar_action && typeof manifest.sidebar_action === 'object') {
    if (manifest.sidebar_action.default_panel !== undefined) {
      addRef(manifest.sidebar_action.default_panel, 'sidebar_action.default_panel');
    }
    addIconField(manifest.sidebar_action.default_icon, 'sidebar_action.default_icon');
  }
  if (Array.isArray(manifest.content_scripts)) {
    manifest.content_scripts.forEach((entry, i) => {
      if (Array.isArray(entry.js)) {
        entry.js.forEach((file, j) => addRef(file, `content_scripts[${i}].js[${j}]`));
      }
      if (Array.isArray(entry.css)) {
        entry.css.forEach((file, j) => addRef(file, `content_scripts[${i}].css[${j}]`));
      }
    });
  }
  if (Array.isArray(manifest.web_accessible_resources)) {
    manifest.web_accessible_resources.forEach((entry, i) => {
      if (entry && Array.isArray(entry.resources)) {
        entry.resources.forEach((res, j) => {
          if (typeof res === 'string' && !res.includes('*')) {
            addRef(res, `web_accessible_resources[${i}].resources[${j}]`);
          }
        });
      }
    });
  }

  return [...refs];
}

function assertReferencedFilesExist(manifest, distDir, target) {
  const rootResolved = path.resolve(distDir);
  const refs = collectManifestReferencedFiles(manifest);
  for (const { field, file } of refs) {
    const normalized = file.replace(/\\/g, '/');
    if (normalized.startsWith('/') || normalized.split('/').includes('..')) {
      fail(`[${target}] Unsafe path in manifest "${field}": ${file}`);
    }
    const candidate = path.resolve(rootResolved, normalized);
    if (!candidate.startsWith(`${rootResolved}${path.sep}`)) {
      fail(`[${target}] Path escapes dist dir in manifest "${field}": ${file}`);
    }
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
      fail(`[${target}] Missing file referenced by manifest "${field}": ${file}`);
    }
  }
}

function validateChromeManifest(manifest) {
  if (manifest.manifest_version !== 3) {
    fail(`[chrome] Expected manifest_version 3, got ${manifest.manifest_version}`);
  }
  if (Object.hasOwn(manifest, 'browser_specific_settings')) {
    fail('[chrome] Chrome manifest must NOT contain "browser_specific_settings"');
  }
  if (!manifest.background || typeof manifest.background.service_worker !== 'string' || !manifest.background.service_worker.trim()) {
    fail('[chrome] Chrome manifest must define "background.service_worker"');
  }
  if (manifest.background.scripts !== undefined) {
    fail('[chrome] Chrome manifest must NOT define "background.scripts"');
  }
}

function validateFirefoxManifest(manifest) {
  if (manifest.manifest_version !== 3) {
    fail(`[firefox] Expected manifest_version 3, got ${manifest.manifest_version}`);
  }
  if (!manifest.background || typeof manifest.background !== 'object') {
    fail('[firefox] Firefox manifest must define "background"');
  }
  if (Object.hasOwn(manifest.background, 'service_worker')) {
    fail('[firefox] Firefox manifest must NOT contain "background.service_worker"');
  }
  if (!Array.isArray(manifest.background.scripts) || manifest.background.scripts.length === 0
    || !manifest.background.scripts.every((s) => typeof s === 'string' && s.trim() !== '')) {
    fail('[firefox] Firefox manifest must define non-empty string array "background.scripts"');
  }

  const gecko = manifest.browser_specific_settings?.gecko;
  if (!gecko || typeof gecko !== 'object') {
    fail('[firefox] Firefox manifest must define "browser_specific_settings.gecko"');
  }
  if (typeof gecko.id !== 'string' || !(GECKO_EMAIL_ID_RE.test(gecko.id) || GECKO_UUID_ID_RE.test(gecko.id))) {
    fail(`[firefox] Invalid browser_specific_settings.gecko.id: ${JSON.stringify(gecko.id)}`);
  }
  if (typeof gecko.strict_min_version !== 'string' || !MIN_VERSION_RE.test(gecko.strict_min_version)) {
    fail(`[firefox] Invalid browser_specific_settings.gecko.strict_min_version: ${JSON.stringify(gecko.strict_min_version)}`);
  }

  const dcp = gecko.data_collection_permissions;
  if (!dcp || typeof dcp !== 'object' || Array.isArray(dcp)) {
    fail('[firefox] Firefox manifest must define "browser_specific_settings.gecko.data_collection_permissions"');
  }
  if (!Array.isArray(dcp.required) || dcp.required.length === 0
    || !dcp.required.every((item) => typeof item === 'string' && item.trim() !== '')) {
    fail('[firefox] "data_collection_permissions.required" must be a non-empty array of strings');
  }
  if (dcp.required.includes('none') && dcp.required.length > 1) {
    fail('[firefox] "none" in data_collection_permissions.required must be exclusive');
  }
  if (dcp.optional !== undefined) {
    if (!Array.isArray(dcp.optional) || !dcp.optional.every((item) => typeof item === 'string' && item.trim() !== '')) {
      fail('[firefox] "data_collection_permissions.optional" must be an array of non-empty strings');
    }
    if (dcp.optional.includes('none')) {
      fail('[firefox] "none" is not allowed in data_collection_permissions.optional');
    }
  }
}

function createDeterministicZip(srcDir, outZip) {
  fs.rmSync(outZip, { force: true });
  try {
    execFileSync('python3', ['-c', PYTHON_ZIP_SCRIPT, srcDir, outZip], { stdio: 'inherit' });
  } catch (err) {
    fail(`Failed to create deterministic zip with python3: ${err.message}`);
  }
}

function readZipEntries(zipPath) {
  const stdout = execFileSync('python3', ['-c', PYTHON_LIST_ZIP_SCRIPT, zipPath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return JSON.parse(stdout);
}

function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function buildTarget(target, srcDir, manifest, validator) {
  const version = manifest.version;
  const outDir = path.join(DIST_DIR, target);
  const zipName = `download-gateway-${target}-v${version}.zip`;
  const zipPath = path.join(DIST_DIR, zipName);

  validator(manifest);

  copyExtensionTree(srcDir, outDir);

  if (target === 'chrome' && fs.existsSync(path.join(outDir, 'firefox'))) {
    fail('[chrome] dist/chrome/ must NOT contain a firefox/ directory');
  }

  assertReferencedFilesExist(manifest, outDir, target);

  createDeterministicZip(outDir, zipPath);

  const diskFiles = listFilesSorted(outDir);
  const zipEntries = readZipEntries(zipPath);

  if (target === 'chrome') {
    const leaked = zipEntries.filter((entry) => entry === 'firefox' || entry.startsWith('firefox/'));
    if (leaked.length > 0) {
      fail(`[chrome] Chrome zip contains forbidden firefox/ entries: ${leaked.join(', ')}`);
    }
  }

  if (JSON.stringify(diskFiles) !== JSON.stringify(zipEntries)) {
    fail(`[${target}] Zip entries do not match dist/${target}/ contents`);
  }

  const size = fs.statSync(zipPath).size;
  console.log(`Built ${path.relative(REPO_ROOT, zipPath)} (${zipEntries.length} files, ${size} bytes)`);
  return { zipName, zipPath };
}

function parseTarget(argv) {
  if (argv.length > 1) {
    fail('Usage: node scripts/build-extension.mjs [chrome|firefox|all]');
  }
  const target = (argv[0] ?? 'all').toLowerCase();
  if (!['chrome', 'firefox', 'all'].includes(target)) {
    fail(`Unknown target "${target}". Usage: node scripts/build-extension.mjs [chrome|firefox|all]`);
  }
  return target;
}

function main() {
  const target = parseTarget(process.argv.slice(2));

  const chromeManifest = readJson(path.join(CHROME_SRC, 'manifest.json'), 'Chrome manifest');
  const firefoxManifest = readJson(path.join(FIREFOX_SRC, 'manifest.json'), 'Firefox manifest');

  if (typeof chromeManifest.version !== 'string' || !VERSION_RE.test(chromeManifest.version)) {
    fail(`Invalid Chrome manifest version: ${JSON.stringify(chromeManifest.version)}`);
  }
  if (typeof firefoxManifest.version !== 'string' || !VERSION_RE.test(firefoxManifest.version)) {
    fail(`Invalid Firefox manifest version: ${JSON.stringify(firefoxManifest.version)}`);
  }
  if (chromeManifest.version !== firefoxManifest.version) {
    fail(`Manifest version mismatch: Chrome=${chromeManifest.version}, Firefox=${firefoxManifest.version}`);
  }

  fs.mkdirSync(DIST_DIR, { recursive: true });

  const built = [];
  if (target === 'chrome' || target === 'all') {
    built.push(buildTarget('chrome', CHROME_SRC, chromeManifest, validateChromeManifest));
  }
  if (target === 'firefox' || target === 'all') {
    built.push(buildTarget('firefox', FIREFOX_SRC, firefoxManifest, validateFirefoxManifest));
  }

  const checksumLines = built
    .sort((a, b) => a.zipName.localeCompare(b.zipName))
    .map(({ zipName, zipPath }) => `${sha256File(zipPath)}  ${zipName}`);

  const sumsPath = path.join(DIST_DIR, 'SHA256SUMS.txt');
  fs.writeFileSync(sumsPath, `${checksumLines.join('\n')}\n`, 'utf8');
  console.log(`Wrote ${path.relative(REPO_ROOT, sumsPath)}:`);
  for (const line of checksumLines) {
    console.log(`  ${line}`);
  }
}

main();
