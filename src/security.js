const crypto = require('crypto');

/**
 * Módulo central de Cibersegurança — NyxCipher Technology
 * - Hash de senha com scrypt + salt aleatório (zero texto puro)
 * - Comparação em tempo constante (anti timing-attack)
 * - Sessões Admin com tokens opacos e cookies HttpOnly/SameSite=Strict
 * - Rate limiting por IP (anti brute-force e anti-flood)
 * - Validação real de imagens via Magic Bytes (JPEG, PNG, WebP)
 * - Sanitização anti-CSV Injection e validação estrita de URLs
 */

const SESSION_COOKIE_NAME = 'nyx_admin_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 horas

// --- 1. Hash de senha (scrypt) ---
function hashPin(pin, existingSalt = null) {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(pin), salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPin(pin, storedHash, storedSalt) {
  if (!pin || !storedHash || !storedSalt) return false;
  try {
    const derived = crypto.scryptSync(String(pin), storedSalt, 64);
    const expected = Buffer.from(storedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch (_) {
    return false;
  }
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// --- 2. Gerenciador de Sessões Admin ---
class SessionManager {
  constructor() {
    this.sessions = new Map(); // tokenHash -> { expiresAt, ip }
    setInterval(() => this.cleanup(), 10 * 60 * 1000).unref();
  }

  hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
  }

  create(ip) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    this.sessions.set(tokenHash, {
      expiresAt: Date.now() + SESSION_TTL_MS,
      ip: ip || ''
    });
    return rawToken;
  }

  verify(rawToken) {
    if (!rawToken || typeof rawToken !== 'string' || rawToken.length < 32) return false;
    const tokenHash = this.hashToken(rawToken);
    const entry = this.sessions.get(tokenHash);
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) {
      this.sessions.delete(tokenHash);
      return false;
    }
    return true;
  }

  revoke(rawToken) {
    if (!rawToken) return;
    this.sessions.delete(this.hashToken(rawToken));
  }

  revokeAll() {
    this.sessions.clear();
  }

  cleanup() {
    const now = Date.now();
    for (const [k, v] of this.sessions.entries()) {
      if (now > v.expiresAt) this.sessions.delete(k);
    }
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map[key] = decodeURIComponent(val);
  }
  return map;
}

function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return proto.includes('https') || Boolean(req.socket && req.socket.encrypted);
}

function buildSessionCookie(token, req, clear = false) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    clear ? 'Max-Age=0' : `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// --- 3. Rate Limiter por IP ---
class RateLimiter {
  constructor() {
    this.buckets = new Map();
    setInterval(() => this.cleanup(), 5 * 60 * 1000).unref();
  }

  check(key, limit, windowMs) {
    const now = Date.now();
    let entry = this.buckets.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, entry);
    }
    entry.count += 1;
    return {
      allowed: entry.count <= limit,
      remaining: Math.max(0, limit - entry.count),
      retryAfterSec: Math.ceil((entry.resetAt - now) / 1000)
    };
  }

  reset(key) {
    this.buckets.delete(key);
  }

  cleanup() {
    const now = Date.now();
    for (const [k, v] of this.buckets.entries()) {
      if (now > v.resetAt) this.buckets.delete(k);
    }
  }
}

// --- 4. Validação real de imagem por Magic Bytes ---
function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: '.jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: '.png' };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mimeType: 'image/webp', ext: '.webp' };
  }

  return null;
}

// --- 5. Sanitizadores ---
function sanitizePublicUrl(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  try {
    const parsed = new URL(str);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return str.replace(/\/+$/, '');
  } catch (_) {
    return null;
  }
}

function sanitizeFilename(raw, fallback = 'foto.jpg') {
  const clean = String(raw || '')
    .replace(/[\r\n\0/\\:*?"<>|]/g, '_')
    .trim()
    .slice(0, 120);
  return clean || fallback;
}

function csvSafeCell(value) {
  let str = String(value == null ? '' : value);
  // Previne CSV Formula Injection no Excel/LibreOffice (=, +, -, @, TAB, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

// --- 6. Cabeçalhos HTTP de Segurança ---
function getSecurityHeaders(req, isUploadAsset = false) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin'
  };

  if (isUploadAsset) {
    headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
  } else {
    headers['Content-Security-Policy'] =
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
  }

  if (isSecureRequest(req)) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

module.exports = {
  SESSION_COOKIE_NAME,
  hashPin,
  verifyPin,
  safeEqual,
  SessionManager,
  parseCookies,
  isSecureRequest,
  buildSessionCookie,
  getClientIp,
  RateLimiter,
  detectImageType,
  sanitizePublicUrl,
  sanitizeFilename,
  csvSafeCell,
  getSecurityHeaders
};
