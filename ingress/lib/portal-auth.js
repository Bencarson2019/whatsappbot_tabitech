import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const N = 2 ** 15;
const R = 8;
const P = 1;
const KEY_LENGTH = 32;
const MAX_MEM = 64 * 1024 * 1024;

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 200;

/** Random token for a session cookie or an invite link. Only its sha256 is stored. */
export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const hashToken = (token) => crypto.createHash('sha256').update(String(token), 'utf8').digest();

/** scrypt$N$r$p$salt$key. The cost is stored with each hash so it can be raised later. */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { N, r: R, p: P, maxmem: MAX_MEM });
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

async function matches(password, stored) {
  const [scheme, n, r, p, salt, key] = String(stored).split('$');
  if (scheme !== 'scrypt' || !key) return false;
  const expected = Buffer.from(key, 'base64');
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length,
    { N: Number(n), r: Number(r), p: Number(p), maxmem: MAX_MEM });
  return crypto.timingSafeEqual(actual, expected);
}

let dummyHash;
/** With no stored hash the same work is done anyway, so response time does not reveal which emails exist. */
export async function verifyPassword(password, stored) {
  if (stored) return matches(password, stored);
  dummyHash ??= hashPassword(newToken());
  await matches(password, await dummyHash);
  return false;
}

// __Host- makes the browser insist on Secure, Path=/ and no Domain. Browsers also accept it on http://localhost.
export const SESSION_COOKIE = '__Host-wa_session';

const LANGUAGE_COOKIE = '__Host-wa_lang';

function readCookie(req, name) {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0 && part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return '';
}
export function readSessionToken(req) {
  const value = readCookie(req, SESSION_COOKIE);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
/** Language last used on this device, for the sign-in screen (after sign-in, the person's own setting applies). */
export function readLanguage(req) {
  const value = readCookie(req, LANGUAGE_COOKIE);
  return value === 'fr' || value === 'en' ? value : null;
}

const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };
export const setSessionCookie = (res, token, expires) => res.cookie(SESSION_COOKIE, token, { ...cookieOptions, expires: new Date(expires) });
export const clearSessionCookie = (res) => res.clearCookie(SESSION_COOKIE, cookieOptions);
export const setLanguageCookie = (res, language) => res.cookie(LANGUAGE_COOKIE, language, { ...cookieOptions, maxAge: 365 * 24 * 3600 * 1000 });
