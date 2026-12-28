const crypto = require("node:crypto");

const DEFAULT_PUBLIC_APP_ORIGIN = "https://www.flwdesk.com";
const LEGACY_PUBLIC_APP_HOSTS = new Set(["flwdesk.com"]);

const ACCESS_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ACCESS_CODE_LENGTH = 8;

function normalizeBaseOrigin(value) {
  const normalizedValue = String(value || "").trim().replace(/\/+$/, "");
  if (!normalizedValue) {
    return "";
  }

  try {
    const parsed = new URL(normalizedValue);
    if (LEGACY_PUBLIC_APP_HOSTS.has(parsed.hostname.toLowerCase())) {
      return DEFAULT_PUBLIC_APP_ORIGIN;
    }
    return parsed.origin.replace(/\/+$/, "");
  } catch {
    const legacyHostPattern = /^https?:\/\/flwdesk\.com(?:\/.*)?$/i;
    if (legacyHostPattern.test(normalizedValue)) {
      return DEFAULT_PUBLIC_APP_ORIGIN;
    }
    return normalizedValue;
  }
}

function resolveAppOrigin() {
  const explicitOrigin =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    process.env.SITE_URL?.trim() ||
    "";

  if (explicitOrigin) {
    return normalizeBaseOrigin(explicitOrigin);
  }

  const officialLinkUrl =
    process.env.OFFICIAL_ACCOUNT_LINK_URL?.trim() ||
    `${DEFAULT_PUBLIC_APP_ORIGIN}/discord/link/start`;

  if (officialLinkUrl) {
    try {
      return normalizeBaseOrigin(new URL(officialLinkUrl).origin);
    } catch {
      // Ignore invalid URL and continue to fallbacks below.
    }
  }

  return DEFAULT_PUBLIC_APP_ORIGIN;
}

function buildTranscriptUrl(protocol) {
  return `${resolveAppOrigin()}/transcripts/${encodeURIComponent(
    String(protocol || "").trim().toUpperCase(),
  )}`;
}

function normalizeTranscriptAccessCode(code) {
  return String(code || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 32);
}

function formatTranscriptAccessCode(code) {
  const normalized = normalizeTranscriptAccessCode(code);
  if (!normalized) return "";
  return normalized.match(/.{1,4}/g)?.join("-") || normalized;
}

function buildTranscriptAccessUrl(protocol, code) {
  const formattedCode = formatTranscriptAccessCode(code);
  const baseUrl = buildTranscriptUrl(protocol).replace(/\/+$/, "");
  return formattedCode ? `${baseUrl}/${encodeURIComponent(formattedCode)}` : baseUrl;
}

function createTranscriptAccessCode() {
  let code = "";
  for (let index = 0; index < ACCESS_CODE_LENGTH; index += 1) {
    code += ACCESS_CODE_ALPHABET[crypto.randomInt(ACCESS_CODE_ALPHABET.length)];
  }
  return code;
}

// Self-contained hash: the site verifies it without sharing a secret with the bot.
function hashTranscriptAccessCode(protocol, code) {
  const salt = crypto.randomBytes(16);
  const input = `${String(protocol || "").trim().toUpperCase()}:${normalizeTranscriptAccessCode(code)}`;
  const key = crypto.scryptSync(input, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

module.exports = {
  buildTranscriptAccessUrl,
  buildTranscriptUrl,
  createTranscriptAccessCode,
  formatTranscriptAccessCode,
  hashTranscriptAccessCode,
  normalizeTranscriptAccessCode,
  resolveAppOrigin,
};
