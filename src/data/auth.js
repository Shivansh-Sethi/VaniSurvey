
import { AppError, ValidationError } from '../lib/errors.js';
import { resolveStorage } from './settings.js';

/**
 * Device-local accounts for the prototype: PINs are salted and hashed with PBKDF2-SHA256 (never stored),
 * repeated failures lock the account briefly, and sessions last one field shift.
 * This is NOT a substitute for server-side authentication - production must verify users on the backend.
 */

export const ROLES = Object.freeze({ enumerator: 'enumerator', supervisor: 'supervisor' });

const USERS_KEY = 'vs_users';
const SESSION_KEY = 'vs_session';
const LOCKS_KEY = 'vs_login_locks';
export const AUTH_POLICY = Object.freeze({ iterations: 150_000, sessionMs: 12 * 3_600_000, maxFailures: 5, lockMs: 60_000 });

export class AuthError extends AppError {}

const enc = new TextEncoder();
const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function normalizeUserId(id) {
  return String(id ?? '').trim().toUpperCase().replace(/\s+/g, '-');
}

function validateNewUser({ id, name, role, pin }) {
  if (!/^[A-Z0-9-]{2,20}$/.test(id)) throw new ValidationError('bad id', { userMessage: 'User ID must be 2-20 letters, digits or hyphens (e.g. ASHA-0423).' });
  if (!String(name ?? '').trim()) throw new ValidationError('bad name', { userMessage: 'Enter a name (up to 40 characters).' });
  if (!Object.values(ROLES).includes(role)) throw new ValidationError('bad role', { userMessage: 'Choose a role.' });
  if (!/^\d{4,6}$/.test(String(pin ?? ''))) throw new ValidationError('bad pin', { userMessage: 'PIN must be 4-6 digits.' });
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * @param {{ storage?: Storage, crypto?: Crypto, now?: () => number, iterations?: number, logger?: object }} deps
 */
export function createAuthStore({ storage, crypto = globalThis.crypto, now = Date.now, iterations = AUTH_POLICY.iterations, logger } = {}) {
  const store = resolveStorage(storage);
  const read = (key, fallback) => {
    try {
      return JSON.parse(store.getItem(key) || 'null') ?? fallback;
    } catch {
      return fallback;
    }
  };
  const write = (key, value) => store.setItem(key, JSON.stringify(value));
  const users = () => (Array.isArray(read(USERS_KEY, [])) ? read(USERS_KEY, []) : []);
  const publicUser = ({ id, name, role }) => ({ id, name, role });

  async function hashPin(pin, salt, iters) {
    const key = await crypto.subtle.importKey('raw', enc.encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iters }, key, 256);
    return new Uint8Array(bits);
  }

  async function addUser(input) {
    const user = { ...input, id: normalizeUserId(input.id), name: String(input.name ?? '').trim() };
    validateNewUser(user);
    const list = users();
    if (list.some((u) => u.id === user.id)) throw new ValidationError('duplicate', { userMessage: `User ${user.id} already exists.` });
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await hashPin(user.pin, salt, iterations);
    write(USERS_KEY, [...list, { id: user.id, name: user.name, role: user.role, salt: toB64(salt), hash: toB64(hash), iterations, created_at: now() }]);
    logger?.info('auth.user_created', { userId: user.id, role: user.role });
    return publicUser(user);
  }

  function currentUser() {
    const s = read(SESSION_KEY, null);
    if (!s || typeof s.userId !== 'string' || !(s.expiresAt > now())) return null;
    const u = users().find((x) => x.id === s.userId);
    return u ? publicUser(u) : null;
  }

  function requireSupervisor() {
    const u = currentUser();
    if (u?.role !== ROLES.supervisor) throw new AuthError('supervisor required', { userMessage: 'Only a supervisor can do this.' });
    return u;
  }

  return {
    hasUsers: () => users().length > 0,
    listUsers: () => users().map(publicUser),
    currentUser,
    /** First account on a device must be a supervisor; after that only a signed-in supervisor may add people. */
    async createUser(input) {
      if (users().length) requireSupervisor();
      else if (input.role !== ROLES.supervisor) throw new ValidationError('first user', { userMessage: 'The first account on this device must be a supervisor.' });
      return addUser(input);
    },
    /** Creates two demo accounts on an empty device so a walkthrough can start immediately. */
    async seedDemo() {
      if (users().length) throw new ValidationError('not empty', { userMessage: 'Demo accounts can only be created on a new device.' });
      await addUser({ id: 'SUP-001', name: 'Meena (Supervisor)', role: ROLES.supervisor, pin: '1234' });
      await addUser({ id: 'ASHA-0423', name: 'Sunita', role: ROLES.enumerator, pin: '1111' });
      return [{ id: 'SUP-001', pin: '1234', role: ROLES.supervisor }, { id: 'ASHA-0423', pin: '1111', role: ROLES.enumerator }];
    },
    async signIn(rawId, pin) {
      const id = normalizeUserId(rawId);
      const locks = read(LOCKS_KEY, {});
      const lock = locks[id];
      if (lock?.until > now()) {
        throw new AuthError('locked', { userMessage: `Too many wrong PINs. Try again in ${Math.ceil((lock.until - now()) / 1000)} seconds.` });
      }
      const user = users().find((u) => u.id === id);
      const ok = user ? timingSafeEqual(await hashPin(pin, fromB64(user.salt), user.iterations || iterations), fromB64(user.hash)) : false;
      if (!ok) {
        const failures = (lock?.failures || 0) + 1;
        locks[id] = failures >= AUTH_POLICY.maxFailures ? { failures: 0, until: now() + AUTH_POLICY.lockMs } : { failures };
        write(LOCKS_KEY, locks);
        logger?.warn('auth.sign_in_failed', { userId: id, failures });
        throw new AuthError('bad credentials', { userMessage: 'User ID or PIN is not correct.' });
      }
      delete locks[id];
      write(LOCKS_KEY, locks);
      write(SESSION_KEY, { userId: id, expiresAt: now() + AUTH_POLICY.sessionMs });
      logger?.info('auth.signed_in', { userId: id, role: user.role });
      return publicUser(user);
    },
    signOut() {
      store.removeItem(SESSION_KEY);
    },
    removeUser(id) {
      const me = requireSupervisor();
      const target = normalizeUserId(id);
      if (target === me.id) throw new ValidationError('self', { userMessage: 'You cannot remove your own account.' });
      const list = users();
      write(USERS_KEY, list.filter((u) => u.id !== target));
      logger?.info('auth.user_removed', { userId: target });
    },
    requireSupervisor,
  };
}
