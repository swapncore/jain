/**
 * Share utilities — the verdict as a link, a sentence and an image.
 *
 * Everything shared says what the result card says: product, status word,
 * the mode it was judged in, and the card's one summary sentence. No reason
 * codes, no second status word, and never a status without its mode (a
 * "Jain-friendly" with no mode misleads a Temple or Paryushan reader).
 */
import { PROFILE_DEFAULT } from "../config/shared-config.js";

// ─── Status colours for canvas rendering ─────────────────────────────────────
const STATUS_COLORS = {
  GREEN:   { bg: "#f0fdf4", accent: "#15803d", text: "#14532d" },
  YELLOW:  { bg: "#fffbeb", accent: "#b45309", text: "#78350f" },
  ORANGE:  { bg: "#fff7ed", accent: "#c2410c", text: "#7c2d12" },
  RED:     { bg: "#fff1f2", accent: "#be123c", text: "#881337" },
  UNKNOWN: { bg: "#f9fafb", accent: "#4b5563", text: "#1f2937" },
};

// The product moved from jain.swapncore.com to jaini.shallweai.com. The old host
// is only a redirect now, but if anything still renders this page there, new
// links must carry the new host. Other origins (localhost, previews) are kept.
const OLD_ORIGIN = "https://jain.swapncore.com";
const NEW_ORIGIN = "https://jaini.shallweai.com";

export function getShareUrl(barcode, profileId) {
  const origin = window.location.origin === OLD_ORIGIN ? NEW_ORIGIN : window.location.origin;
  const base = origin + window.location.pathname;
  const params = new URLSearchParams({ b: barcode });
  if (profileId && profileId !== PROFILE_DEFAULT) params.set("p", profileId);
  return `${base}?${params}`;
}

/**
 * The text that travels with a share: "Twix: Jain-restricted in Temple mode.
 * Contains vanilla extract, which is made with alcohol, not allowed in Temple
 * mode." Pure, so it can be tested.
 */
export function buildShareText({ productName, statusLabel, modeLabel, summary }) {
  const name = String(productName || "").trim();
  const head = `${name ? `${name}: ` : ""}${statusLabel}${modeLabel ? ` in ${modeLabel} mode` : ""}.`;
  return [head, String(summary || "").trim(), "Checked with Jaini."].filter(Boolean).join(" ");
}

/**
 * Greedy word wrap for canvas text. `measure` returns the width of a string
 * in the current font. At most maxLines lines; a cut-off last line ends in an
 * ellipsis. Pure given `measure`.
 */
export function wrapText(measure, text, maxWidth, maxLines = 2) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  let i = 0;
  for (; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i];
    if (!line || measure(next) <= maxWidth) { line = next; continue; }
    lines.push(line);
    line = words[i];
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && line) { lines.push(line); line = ""; i = words.length; }
  const truncated = i < words.length || !!line;
  if (truncated && lines.length) {
    let last = lines[lines.length - 1];
    while (last.length > 1 && measure(`${last}…`) > maxWidth) last = last.slice(0, -1).trimEnd();
    lines[lines.length - 1] = `${last.replace(/[\s.,;:]+$/, "")}…`;
  }
  // A single word wider than the line: shorten it rather than overflow.
  return lines.map(l => {
    if (measure(l) <= maxWidth) return l;
    let s = l.replace(/…$/, "");
    while (s.length > 1 && measure(`${s}…`) > maxWidth) s = s.slice(0, -1);
    return `${s}…`;
  });
}

// Load logo image once and cache it
let _logoImg = null;
function _loadLogo() {
  if (_logoImg) return Promise.resolve(_logoImg);
  // First try: grab the already-loaded header logo (avoids CORS issues entirely)
  const headerLogo = document.querySelector(".header-logo-img");
  if (headerLogo && headerLogo.naturalWidth > 0 && headerLogo.complete) {
    _logoImg = headerLogo;
    return Promise.resolve(headerLogo);
  }
  // Fallback: load fresh (same-origin, no crossOrigin to avoid CORS failures)
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { _logoImg = img; resolve(img); };
    img.onerror = () => resolve(null);
    img.src = "./logo-transparent.png";
  });
}

/** The card's status mark, drawn as shapes (no font glyphs that vary by device). */
function drawStatusIcon(ctx, status, cx, cy, r, color) {
  ctx.save();
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  if (status === "YELLOW") {
    // Warning triangle with an exclamation mark.
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy + r * 0.82);
    ctx.lineTo(cx - r, cy + r * 0.82);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.3); ctx.lineTo(cx, cy + r * 0.2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy + r * 0.52, 1.8, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  if (status === "UNKNOWN" && ctx.setLineDash) ctx.setLineDash([5, 5]);
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  if (ctx.setLineDash) ctx.setLineDash([]);

  ctx.beginPath();
  if (status === "GREEN") {
    ctx.moveTo(cx - r * 0.45, cy + r * 0.02);
    ctx.lineTo(cx - r * 0.1, cy + r * 0.38);
    ctx.lineTo(cx + r * 0.48, cy - r * 0.32);
    ctx.stroke();
  } else if (status === "RED") {
    ctx.moveTo(cx - r * 0.36, cy - r * 0.36); ctx.lineTo(cx + r * 0.36, cy + r * 0.36);
    ctx.moveTo(cx + r * 0.36, cy - r * 0.36); ctx.lineTo(cx - r * 0.36, cy + r * 0.36);
    ctx.stroke();
  } else if (status === "ORANGE") {
    ctx.font = `bold ${Math.round(r * 1.3)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("?", cx, cy + 1);
  } else {
    ctx.moveTo(cx - r * 0.4, cy); ctx.lineTo(cx + r * 0.4, cy);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draw the share image from the card's own answer.
 *
 * @param {object} v
 * @param {string} v.status       GREEN | YELLOW | ORANGE | RED | UNKNOWN
 * @param {string} v.statusLabel  the status word on the card ("Jain-restricted")
 * @param {string} v.modeLabel    "Temple" (drawn as "Temple mode")
 * @param {string} v.summary      the card's one summary sentence
 * @param {string} v.productName
 * @param {string} [v.brand]
 * @returns {Promise<HTMLCanvasElement>}
 */
export async function buildVerdictImage({ status, statusLabel, modeLabel, summary, productName, brand }) {
  const W = 600, PAD = 32, SCALE = 2;
  const col = STATUS_COLORS[status] || STATUS_COLORS.UNKNOWN;
  const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";
  const F_NAME = `bold 24px ${FONT}`;
  const F_BRAND = `15px ${FONT}`;
  const F_STATUS = `bold 30px ${FONT}`;
  const F_MODE = `600 16px ${FONT}`;
  const F_SUMMARY = `18px ${FONT}`;
  const F_FOOT = `14px ${FONT}`;

  const logo = await _loadLogo();

  // Pass 1: measure, so the image is exactly as tall as its content.
  const c = document.createElement("canvas");
  let ctx = c.getContext("2d");
  const measure = (font) => (s) => { ctx.font = font; return ctx.measureText(s).width; };
  const innerW = W - PAD * 2;
  const nameLines = wrapText(measure(F_NAME), productName || "Unnamed product", innerW, 2);
  const brandLine = brand ? wrapText(measure(F_BRAND), brand, innerW, 1)[0] : "";
  const statusLines = wrapText(measure(F_STATUS), statusLabel || "", innerW - 60, 2);
  const summaryLines = wrapText(measure(F_SUMMARY), summary || "", innerW, 4);

  const nameH = nameLines.length * 30;
  const brandH = brandLine ? 24 : 0;
  const statusH = Math.max(52, statusLines.length * 34 + (modeLabel ? 24 : 0));
  const summaryH = summaryLines.length * 26;
  const H = PAD + nameH + brandH + 22 + statusH + (summaryH ? 18 + summaryH : 0) + 26 + 1 + 52;

  c.width = W * SCALE;
  c.height = H * SCALE;
  ctx = c.getContext("2d");
  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";

  // Background + left accent bar
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = col.accent;
  ctx.fillRect(0, 0, 8, H);

  // 1. What was checked
  let y = PAD;
  ctx.fillStyle = "#111827";
  ctx.font = F_NAME;
  nameLines.forEach(l => { y += 30; ctx.fillText(l, PAD, y - 6); });
  if (brandLine) {
    ctx.fillStyle = "#4b5563";
    ctx.font = F_BRAND;
    y += 24;
    ctx.fillText(brandLine, PAD, y - 6);
  }

  // 2. The answer: mark, status word, the mode it was judged in
  y += 22;
  drawStatusIcon(ctx, status, PAD + 22, y + 26, 20, col.accent);
  ctx.fillStyle = col.text;
  ctx.font = F_STATUS;
  let sy = y;
  statusLines.forEach(l => { sy += 34; ctx.fillText(l, PAD + 60, sy - 6); });
  if (modeLabel) {
    ctx.font = F_MODE;
    ctx.fillStyle = col.accent;
    ctx.fillText(`${modeLabel} mode`, PAD + 60, sy + 16);
  }
  y += statusH;

  // 3. The same sentence the card shows
  if (summaryLines.length) {
    y += 18;
    ctx.fillStyle = "#1f2937";
    ctx.font = F_SUMMARY;
    summaryLines.forEach(l => { y += 26; ctx.fillText(l, PAD, y - 6); });
  }

  // Footer: logo and address
  y += 26;
  ctx.fillStyle = "rgba(17,24,39,0.12)";
  ctx.fillRect(PAD, y, innerW, 1);
  const footY = y + 1;
  if (logo && logo.naturalHeight > 0) {
    const logoH = 30;
    const logoW = Math.round(logo.naturalWidth * (logoH / logo.naturalHeight));
    ctx.drawImage(logo, PAD, footY + 11, logoW, logoH);
  } else {
    ctx.fillStyle = "#0b5b6f";
    ctx.font = `bold 18px ${FONT}`;
    ctx.fillText("Jaini", PAD, footY + 33);
  }
  ctx.fillStyle = "#4b5563";
  ctx.font = F_FOOT;
  ctx.textAlign = "right";
  ctx.fillText("jaini.shallweai.com", W - PAD, footY + 32);
  ctx.textAlign = "left";

  return c;
}

/**
 * Share the verdict on screen.
 *
 * @param {object} v the card's answer: {barcode, status, statusLabel, modeLabel,
 *        profileId, summary, productName, brand}
 * @param {object} opts
 * @param {Function} opts.onToast  callback(message, ms) for the copy fallback
 */
export async function handleShare(v, { onToast } = {}) {
  const url = getShareUrl(v.barcode, v.profileId);
  const text = buildShareText(v);
  const title = `Jaini: ${v.productName ? `${v.productName}: ` : ""}${v.statusLabel}`;

  // Try to share as image first (modern browsers + mobile)
  if (navigator.share && navigator.canShare) {
    try {
      const canvas = await buildVerdictImage(v);
      const blob = await new Promise(res => canvas.toBlob(res, "image/png"));
      const file = new File([blob], "jaini-verdict.png", { type: "image/png" });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ title, text, url, files: [file] });
        return;
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }

  // Fallback: share URL only
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }

  // Last resort: copy URL to clipboard
  try {
    await navigator.clipboard.writeText(url);
    onToast?.("Link copied to clipboard");
  } catch {
    onToast?.("Share: " + url, 8000);
  }
}

export function timeAgo(isoString) {
  if (!isoString) return "";
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return "";
  const diffMs  = Date.now() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1)  return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH   = Math.floor(diffMin / 60);
  if (diffH < 24)   return `${diffH}h ago`;
  const diffD   = Math.floor(diffH / 24);
  return `${diffD}d ago`;
}
