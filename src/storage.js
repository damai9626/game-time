import { PLAYER_IDS, RULE_KEYS, SCHEMA_VERSION, createData, settleExpired, validOverrideMinutes } from './model.js';
import { addDays, easternDay, validDay, wallTime } from './time.js';

export const STORAGE_KEY = 'game-time.household';
const LOCK_KEY = 'game-time.household.write';
const PIN_ITERATIONS = 210_000;

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function validName(value) {
  return typeof value === 'string' && value === value.trim() && value.length > 0
    && [...value].length <= 18 && !/[\u0000-\u001F\u007F]/u.test(value);
}

export function validRule(rule) {
  return object(rule) && ['minutes', 'opens', 'closes'].every(key => Number.isInteger(rule[key]))
    && rule.minutes >= 0 && rule.minutes <= 1440
    && rule.opens >= 0 && rule.closes < 1440 && rule.opens < rule.closes;
}

function validPin(pin) {
  return pin === null || (object(pin) && pin.method === 'PBKDF2-SHA256'
    && pin.iterations === PIN_ITERATIONS && /^[a-f0-9]{32}$/.test(pin.salt)
    && /^[a-f0-9]{64}$/.test(pin.hash));
}

function validTimestamp(value) {
  return Number.isSafeInteger(value) && value >= Date.UTC(1999, 11, 31) && value < Date.UTC(9999, 0, 1);
}

export function validateData(data) {
  check(object(data) && data.schemaVersion === SCHEMA_VERSION, 'Unsupported data version.');
  check(object(data.players) && PLAYER_IDS.every(id => validName(data.players[id])), 'Invalid player names.');
  check(object(data.rules) && RULE_KEYS.every(key => validRule(data.rules[key])), 'Invalid game rules.');
  check(object(data.dayOverrides) && Object.entries(data.dayOverrides).every(([date, override]) => {
    if (!validDay(date) || !object(override)) return false;
    if (override.kind === 'custom') return validOverrideMinutes(override.minutes);
    return ['holiday', 'closed'].includes(override.kind) && !Object.hasOwn(override, 'minutes');
  }), 'Invalid day settings.');
  check(validPin(data.pin), 'Invalid PIN information.');
  check(Array.isArray(data.records) && object(data.active), 'Invalid session data.');

  const ids = new Set();
  const sessions = {allen: [], ethan: []};
  function readSession(record) {
    check(object(record) && PLAYER_IDS.includes(record.player) && typeof record.id === 'string'
      && /^[a-zA-Z0-9-]{1,80}$/.test(record.id) && !ids.has(record.id) && validDay(record.day)
      && validTimestamp(record.start) && easternDay(record.start) === record.day, 'Invalid or duplicate session.');
    ids.add(record.id);
    sessions[record.player].push(record);
  }

  for (const record of data.records) {
    readSession(record);
    check(validTimestamp(record.end) && record.end >= record.start
      && record.end <= wallTime(addDays(record.day, 1), 0)
      && record.durationSeconds === Math.floor((record.end - record.start) / 1000)
      && typeof record.automatic === 'boolean' && typeof record.modified === 'boolean', 'Invalid session end or duration.');
  }
  for (const [player, record] of Object.entries(data.active)) {
    readSession(record);
    check(player === record.player && validTimestamp(record.cutoff) && record.cutoff > record.start
      && easternDay(record.cutoff) === record.day && validTimestamp(record.expected)
      && record.expected >= record.start && record.expected <= record.cutoff, 'Invalid running timer.');
  }
  for (const list of Object.values(sessions)) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++) {
      const previous = list[i - 1];
      check(list[i].start >= (previous.end ?? previous.cutoff), 'Sessions for a player overlap.');
    }
  }
  return data;
}

export function exportBackup(data, now) {
  return JSON.stringify({type: 'Game Time Backup', createdAt: new Date(now).toISOString(), data}, null, 2);
}

function readVersionedData(data) {
  if (object(data) && data.schemaVersion === 1) {
    const {holidays, ...original} = data;
    check(object(holidays) && Object.entries(holidays).every(([date, value]) => validDay(date) && value === true), 'Invalid holiday dates.');
    data = {
      ...original, schemaVersion: 2,
      dayOverrides: Object.fromEntries(Object.keys(holidays).map(date => [date, {kind: 'holiday'}])),
    };
  }
  return validateData(data);
}

export function parseBackup(contents) {
  let backup;
  try {
    backup = JSON.parse(contents);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  check(object(backup) && backup.type === 'Game Time Backup' && typeof backup.createdAt === 'string'
    && validTimestamp(Date.parse(backup.createdAt)), 'This file is not a Game Time backup.');
  backup.data = readVersionedData(backup.data);
  return backup;
}

function bytesToHex(bytes) {
  return [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
}

async function pinHash(pin, salt) {
  check(globalThis.crypto?.subtle, 'Open Game Time on HTTPS or localhost to use a PIN.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = Uint8Array.from(salt.match(/../g), pair => Number.parseInt(pair, 16));
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: PIN_ITERATIONS,
  }, key, 256);
  return bytesToHex(new Uint8Array(bits));
}

export async function createPin(pin) {
  check(/^[0-9]{6}$/.test(pin), 'Use exactly six digits for the PIN.');
  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  return {method: 'PBKDF2-SHA256', iterations: PIN_ITERATIONS, salt, hash: await pinHash(pin, salt)};
}

export async function verifyPin(saved, pin) {
  return Boolean(saved && /^[0-9]{6}$/.test(pin) && await pinHash(pin, saved.salt) === saved.hash);
}

export function loadData(storage = localStorage) {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return createData();
  return readVersionedData(JSON.parse(raw));
}

export async function transact(change, {storage = localStorage, now = Date.now, locks = globalThis.navigator?.locks} = {}) {
  async function run() {
    const original = storage.getItem(STORAGE_KEY);
    const data = loadData(storage);
    const time = now();
    const settled = settleExpired(data, time);
    const result = await change(data, time);
    if (settled || result !== false) {
      check(storage.getItem(STORAGE_KEY) === original, 'Data changed in another tab. Please try again.');
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(result?.replacement ?? data));
      } catch {
        throw new Error('The browser could not save this change. Check storage space and site settings.');
      }
    }
  }
  return locks ? locks.request(LOCK_KEY, run) : run();
}
