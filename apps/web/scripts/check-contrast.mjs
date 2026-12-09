import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const globalsPath = resolve(process.cwd(), "src/app/globals.css");
const css = readFileSync(globalsPath, "utf8");

const rootMatch = css.match(/:root\s*\{([\s\S]*?)\n\}/);
if (!rootMatch) {
  console.error("Could not find :root block in src/app/globals.css");
  process.exit(1);
}

const rawTokens = {};
const tokenRegex = /--([a-z0-9-]+)\s*:\s*([^;]+);/gi;
for (const match of rootMatch[1].matchAll(tokenRegex)) {
  const [, name, value] = match;
  rawTokens[name] = value.trim();
}

function resolveColor(name, seen = new Set()) {
  if (seen.has(name)) {
    throw new Error(`Circular CSS variable reference: ${name}`);
  }
  seen.add(name);
  const val = rawTokens[name];
  if (!val) {
    throw new Error(`Missing token --${name} in :root`);
  }
  const hexMatch = val.match(/^(#[0-9a-fA-F]{6})\b/);
  if (hexMatch) {
    return hexMatch[1].toUpperCase();
  }
  const varMatch = val.match(/^var\(--([a-z0-9-]+)\)/);
  if (varMatch) {
    return resolveColor(varMatch[1], seen);
  }
  throw new Error(`Token --${name} ("${val}") did not resolve to a 6-digit hex color`);
}

function hexToRgb(hex) {
  const clean = hex.slice(1);
  return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16) / 255);
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

const checks = [
  // Normal text pairs (>= 4.5:1)
  { fg: "ink", bg: "page", min: 4.5, kind: "text" },
  { fg: "ink", bg: "paper", min: 4.5, kind: "text" },
  { fg: "muted", bg: "page", min: 4.5, kind: "text" },
  { fg: "muted", bg: "paper", min: 4.5, kind: "text" },
  { fg: "paper", bg: "kale", min: 4.5, kind: "text" },
  { fg: "paper", bg: "kale-hover", min: 4.5, kind: "text" },
  { fg: "paper", bg: "flag-stockout", min: 4.5, kind: "text" },
  { fg: "flag-stockout", bg: "paper", min: 4.5, kind: "text" },
  { fg: "flag-stockout", bg: "flag-stockout-soft", min: 4.5, kind: "text" },
  { fg: "flag-expiry", bg: "paper", min: 4.5, kind: "text" },
  { fg: "flag-overstock", bg: "paper", min: 4.5, kind: "text" },
  { fg: "flag-normal", bg: "paper", min: 4.5, kind: "text" },
  { fg: "ink", bg: "kale-soft", min: 4.5, kind: "text" },
  { fg: "muted", bg: "kale-soft", min: 4.5, kind: "text" },
  { fg: "kale", bg: "paper", min: 4.5, kind: "text" },
  // Graphical UI component pairs (>= 3.0:1)
  { fg: "kale", bg: "kale-soft", min: 3.0, kind: "graphic" },
  { fg: "flag-stockout", bg: "page", min: 3.0, kind: "graphic" },
  { fg: "flag-expiry", bg: "page", min: 3.0, kind: "graphic" },
  { fg: "flag-overstock", bg: "page", min: 3.0, kind: "graphic" },
];

let failed = 0;
console.log("WCAG 2.1 Contrast Check (apps/web/src/app/globals.css)\n");
for (const check of checks) {
  const fgHex = resolveColor(check.fg);
  const bgHex = resolveColor(check.bg);
  const ratio = contrastRatio(fgHex, bgHex);
  const ok = ratio >= check.min;
  if (!ok) failed += 1;
  const status = ok ? "PASS" : "FAIL";
  console.log(
    `${status.padEnd(5)} [${check.kind.padEnd(7)}] ${check.fg} (${fgHex}) / ${check.bg} (${bgHex}) -> ${ratio.toFixed(2)}:1 (min ${check.min}:1)`
  );
}

console.log("");
if (failed > 0) {
  console.error(`${failed} contrast check(s) failed.`);
  process.exit(1);
}
console.log(`All ${checks.length} contrast checks passed.`);
