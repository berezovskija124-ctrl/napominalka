/* Напоминалка: сервер уведомлений для Cloudflare Workers.
   Этот файл собран автоматически: вставьте его целиком в редактор воркера. */

/* ----- Логика расписания (та же, что в приложении, schedule.js) ----- */
/* Расчёт расписания напоминаний и форматирование дат по-русски.
   Без зависимостей от страницы, поэтому эти функции можно проверять отдельно. */
(function (root) {
  'use strict';

  const MINUTE = 60 * 1000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  // Пропущенное напоминание (компьютер спал, вкладка была закрыта)
  // показываем, если с момента срабатывания прошло не больше 12 часов.
  const GRACE = 12 * HOUR;

  const WD_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const WD_FULL = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  const MONTHS_NOM = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
  const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

  const F_MIN = ['минуту', 'минуты', 'минут'];
  const F_HOUR = ['час', 'часа', 'часов'];
  const F_DAY = ['день', 'дня', 'дней'];

  const UNIT_FORMS = {
    minutes: ['минута', 'минуты', 'минут'],
    hours: ['час', 'часа', 'часов'],
    days: ['день', 'дня', 'дней'],
    weeks: ['неделя', 'недели', 'недель'],
  };
  const UNIT_EVERY_ONE = { minutes: 'каждую минуту', hours: 'каждый час', days: 'каждый день', weeks: 'каждую неделю' };
  const UNIT_EVERY_ACC = { minutes: F_MIN, hours: F_HOUR, days: F_DAY, weeks: ['неделю', 'недели', 'недель'] };

  const LEADS = {
    0: 'в момент события',
    5: 'за 5 минут',
    10: 'за 10 минут',
    15: 'за 15 минут',
    30: 'за 30 минут',
    60: 'за час',
    120: 'за 2 часа',
    1440: 'за день',
  };

  function plural(n, forms) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function parseTime(t) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
    if (!m) return null;
    const h = +m[1], min = +m[2];
    if (h > 23 || min > 59) return null;
    return [h, min];
  }

  function parseDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    return m ? [+m[1], +m[2] - 1, +m[3]] : null;
  }

  function parseDateTime(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(s || ''));
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0) : null;
  }

  function at(y, mo, d, h, m) { return new Date(y, mo, d, h, m, 0, 0); }
  function daysInMonth(y, mo) { return new Date(y, mo + 1, 0).getDate(); }

  function sortedTimes(ev) {
    const list = (ev.times || []).filter(t => parseTime(t));
    return Array.from(new Set(list)).sort();
  }

  /* Ближайшее срабатывание для одного времени суток, не раньше from. */
  function nextForTime(ev, h, m, from) {
    const fy = from.getFullYear(), fm = from.getMonth(), fd = from.getDate();
    switch (ev.repeat) {
      case 'once': {
        const p = parseDate(ev.date);
        if (!p) return null;
        const c = at(p[0], p[1], p[2], h, m);
        return c >= from ? c : null;
      }
      case 'daily': {
        let c = at(fy, fm, fd, h, m);
        if (c < from) c = at(fy, fm, fd + 1, h, m);
        return c;
      }
      case 'weekly': {
        const days = ev.days || [];
        if (!days.length) return null;
        for (let i = 0; i <= 7; i++) {
          const c = at(fy, fm, fd + i, h, m);
          if (c >= from && days.includes(c.getDay())) return c;
        }
        return null;
      }
      case 'monthly': {
        const dom = Math.min(31, Math.max(1, ev.dom | 0));
        for (let i = 0; i <= 13; i++) {
          const first = new Date(fy, fm + i, 1);
          const y = first.getFullYear(), mo = first.getMonth();
          const c = at(y, mo, Math.min(dom, daysInMonth(y, mo)), h, m);
          if (c >= from) return c;
        }
        return null;
      }
      case 'yearly': {
        const mo = Math.min(11, Math.max(0, ev.month | 0));
        const day = Math.min(31, Math.max(1, ev.day | 0));
        for (let i = 0; i <= 2; i++) {
          const y = fy + i;
          const c = at(y, mo, Math.min(day, daysInMonth(y, mo)), h, m);
          if (c >= from) return c;
        }
        return null;
      }
      default:
        return null;
    }
  }

  function nextInterval(ev, from) {
    const start = parseDateTime(ev.start);
    if (!start) return null;
    if (from <= start) return start;
    const n = Math.max(1, Math.floor(+ev.every || 1));
    if (ev.unit === 'minutes' || ev.unit === 'hours') {
      const step = n * (ev.unit === 'minutes' ? MINUTE : HOUR);
      const k = Math.ceil((from - start) / step);
      return new Date(start.getTime() + k * step);
    }
    // Дни и недели считаем по календарю, чтобы переход на летнее время не сдвигал час.
    const stepDays = n * (ev.unit === 'weeks' ? 7 : 1);
    const sy = start.getFullYear(), smo = start.getMonth(), sd = start.getDate();
    const sh = start.getHours(), sm = start.getMinutes();
    let k = Math.max(0, Math.floor((from - start) / (stepDays * DAY)));
    if (k > 0 && at(sy, smo, sd + (k - 1) * stepDays, sh, sm) >= from) k--;
    for (let guard = 0; guard < 1000; guard++, k++) {
      const c = at(sy, smo, sd + k * stepDays, sh, sm);
      if (c >= from) return c;
    }
    return null;
  }

  /* Ближайшее срабатывание события (момент самого события), не раньше from. */
  function nextOcc(ev, from) {
    if (!ev) return null;
    if (ev.repeat === 'interval') return nextInterval(ev, from);
    let best = null;
    for (const t of sortedTimes(ev)) {
      const [h, m] = parseTime(t);
      const c = nextForTime(ev, h, m, from);
      if (c && (!best || c < best)) best = c;
    }
    return best;
  }

  /* Какое срабатывание пора показать прямо сейчас.
     Возвращает момент события (Date) или null. Если пропущено несколько подряд,
     возвращает последнее, чтобы после сна компьютера не сыпалась пачка уведомлений. */
  function findDue(ev, now) {
    if (!ev || ev.enabled === false) return null;
    const lead = (+ev.lead || 0) * MINUTE;
    let base = +ev.since || 0;
    if (ev.lastOcc != null) base = Math.max(base, +ev.lastOcc + 1000);
    base = Math.max(base, now - GRACE + lead);
    let occ = nextOcc(ev, new Date(base));
    let due = null;
    for (let guard = 0; occ && occ.getTime() - lead <= now && guard < 5000; guard++) {
      due = occ;
      occ = nextOcc(ev, new Date(occ.getTime() + 1000));
    }
    return due;
  }

  /* Все срабатывания события в течение одного календарного дня (не больше max). */
  function occurrencesOnDay(ev, day, max) {
    max = max || 48;
    const start = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    const out = [];
    let occ = nextOcc(ev, start);
    while (occ && occ < end && out.length < max) {
      out.push(occ);
      occ = nextOcc(ev, new Date(occ.getTime() + 1000));
    }
    return out;
  }

  /* ---------- Тексты ---------- */

  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  function joinRu(arr) {
    if (arr.length <= 1) return arr.join('');
    return arr.slice(0, -1).join(', ') + ' и ' + arr[arr.length - 1];
  }

  function fmtTime(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  /* «сегодня», «завтра», «вчера» или «пн, 22 дек» (+ год, если не текущий). */
  function fmtDay(d, now) {
    now = now || new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (sameDay(d, now)) return 'сегодня';
    if (sameDay(d, tomorrow)) return 'завтра';
    if (sameDay(d, yesterday)) return 'вчера';
    let s = WD_SHORT[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS_SHORT[d.getMonth()];
    if (d.getFullYear() !== now.getFullYear()) s += ' ' + d.getFullYear();
    return s;
  }

  /* «Сегодня, 20 декабря», «Завтра, 21 декабря», «Вторник, 22 декабря». */
  function fmtDayTitle(d, now) {
    now = now || new Date();
    const base = d.getDate() + ' ' + MONTHS_GEN[d.getMonth()] + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : '');
    const rel = fmtDay(d, now);
    if (rel === 'сегодня' || rel === 'завтра' || rel === 'вчера') return cap(rel) + ', ' + base;
    return cap(WD_FULL[d.getDay()]) + ', ' + base;
  }

  function relative(ms) {
    if (ms < MINUTE) return 'меньше чем через минуту';
    const totalMin = Math.floor(ms / MINUTE);
    if (totalMin < 60) return 'через ' + totalMin + ' ' + plural(totalMin, F_MIN);
    const h = Math.floor(totalMin / 60), m = totalMin % 60;
    if (h < 24) return 'через ' + h + ' ' + plural(h, F_HOUR) + (m ? ' ' + m + ' ' + plural(m, F_MIN) : '');
    const d = Math.floor(h / 24), hh = h % 24;
    if (d < 3) return 'через ' + d + ' ' + plural(d, F_DAY) + (hh ? ' ' + hh + ' ' + plural(hh, F_HOUR) : '');
    return 'через ' + d + ' ' + plural(d, F_DAY);
  }

  function daysText(days) {
    const set = Array.from(new Set(days || [])).sort();
    const key = set.join(',');
    if (key === '1,2,3,4,5') return 'по будням';
    if (key === '0,6') return 'по выходным';
    if (set.length === 7) return 'каждый день';
    // Неделя начинается с понедельника
    const order = set.slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    return order.map(d => WD_SHORT[d]).join(', ');
  }

  function everyText(ev) {
    const n = Math.max(1, Math.floor(+ev.every || 1));
    const unit = UNIT_EVERY_ACC[ev.unit] ? ev.unit : 'hours';
    if (n === 1) return UNIT_EVERY_ONE[unit];
    return 'каждые ' + n + ' ' + plural(n, UNIT_EVERY_ACC[unit]);
  }

  function leadText(lead) {
    lead = +lead || 0;
    if (LEADS[lead]) return LEADS[lead];
    return 'за ' + lead + ' ' + plural(lead, F_MIN);
  }

  function describe(ev, now) {
    now = now || new Date();
    const times = 'в ' + joinRu(sortedTimes(ev));
    let s = '';
    switch (ev.repeat) {
      case 'once': {
        const p = parseDate(ev.date);
        if (p) s = p[2] + ' ' + MONTHS_GEN[p[1]] + (p[0] !== now.getFullYear() ? ' ' + p[0] : '') + ' ' + times;
        break;
      }
      case 'daily': s = 'каждый день ' + times; break;
      case 'weekly': s = daysText(ev.days) + ' ' + times; break;
      case 'monthly': s = 'каждый месяц ' + ev.dom + '-го числа ' + times; break;
      case 'yearly': s = 'каждый год ' + ev.day + ' ' + MONTHS_GEN[ev.month] + ' ' + times; break;
      case 'interval': {
        const st = parseDateTime(ev.start);
        s = everyText(ev) + (st ? ', начиная с ' + st.getDate() + ' ' + MONTHS_SHORT[st.getMonth()] + ' ' + fmtTime(st) : '');
        break;
      }
    }
    if (+ev.lead) s += ', напомню ' + leadText(ev.lead);
    return cap(s);
  }

  /* Строка для уведомления: «Через 10 минут, в 10:00», «Сейчас, 10:00», «Пропущено: было вчера в 09:00». */
  function whenText(occ, now) {
    const nowD = new Date(now);
    const diff = occ.getTime() - now;
    // +30 секунд: уведомление приходит чуть позже расчётного момента, округляем до ближайшей минуты
    if (diff >= MINUTE) return cap(relative(diff + 30000)) + ', в ' + fmtTime(occ);
    if (diff < -2 * MINUTE) {
      const day = sameDay(occ, nowD) ? '' : fmtDay(occ, nowD) + ' ';
      return 'Пропущено: было ' + day + 'в ' + fmtTime(occ);
    }
    return 'Сейчас, ' + fmtTime(occ);
  }

  root.Sched = {
    MINUTE, HOUR, DAY, GRACE,
    WD_SHORT, WD_FULL, MONTHS_NOM, MONTHS_GEN, MONTHS_SHORT, UNIT_FORMS, LEADS,
    plural, pad, parseTime, parseDate, parseDateTime, daysInMonth, sortedTimes,
    nextOcc, findDue, occurrencesOnDay,
    cap, fmtTime, fmtDay, fmtDayTitle, sameDay, relative, daysText, everyText, leadText, describe, whenText,
  };
})(typeof window !== 'undefined' ? window : globalThis);

/* ================================================================
   Сервер уведомлений Напоминалки (Cloudflare Worker)

   Что делает:
   - хранит копию ваших напоминаний в базе D1;
   - каждую минуту проверяет, не пора ли что-то напомнить;
   - отправляет push-уведомление на телефон, даже если приложение закрыто.

   Нужно: привязка базы D1 с именем DB и Cron Trigger «* * * * *».
   Ключи шифрования создаются сами при первом запуске.
   ================================================================ */

const S = globalThis.Sched;
const SEND_GRACE = 30 * 60 * 1000;   // если проверка опоздала, отправляем ещё 30 минут
const MAX_PER_RUN = 20;              // не больше 20 уведомлений за одну проверку
const MAX_EVENTS = 300;
const EVENT_FIELDS = ['id', 'title', 'note', 'repeat', 'times', 'date', 'days', 'dom', 'day', 'month', 'every', 'unit', 'start', 'lead', 'enabled', 'since'];

const enc = new TextEncoder();

/* ---------- Кодирование ---------- */

function b64u(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64u(str) {
  let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/* ---------- Часовые пояса ----------
   Расписание считается «по стенным часам» пользователя: 09:00 — это 09:00 в его поясе.
   Внутри мы переводим время в «стенное», считаем следующее срабатывание и переводим обратно. */

const dtfCache = new Map();

function validTz(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: String(tz) });
    return String(tz);
  } catch (e) {
    return 'UTC';
  }
}

function tzOffset(tz, ms) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    dtfCache.set(tz, f);
  }
  const p = {};
  for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUTC - Math.floor(ms / 1000) * 1000;
}

function toWall(tz, ms) { return ms + tzOffset(tz, ms); }

function fromWall(tz, wall) {
  const guess = wall - tzOffset(tz, wall);
  return wall - tzOffset(tz, guess);
}

/* Следующее срабатывание: момент события (occ) и момент уведомления (fire), в обычном времени UTC.
   slack — насколько в прошлое можно заглянуть: пропущенное раньше этого не догоняем,
   чтобы после перерыва не пришла пачка старых уведомлений. */
function computeNext(ev, tz, minOcc, now, slack) {
  if (!ev || ev.enabled === false) return null;
  const lead = (+ev.lead || 0) * 60000;
  const back = slack === undefined ? 60000 : slack;
  const base = Math.max(minOcc || 0, +ev.since || 0, now + lead - back);
  const occWall = S.nextOcc(ev, new Date(toWall(tz, base)));
  if (!occWall) return null;
  const occ = fromWall(tz, occWall.getTime());
  return { occ, fire: occ - lead };
}

/* Самое свежее срабатывание, которое уже пора показать (не раньше minOcc и не старше SEND_GRACE). */
function latestDue(ev, tz, minOcc, now) {
  const lead = (+ev.lead || 0) * 60000;
  const base = Math.max(minOcc || 0, now + lead - SEND_GRACE);
  let wallOcc = S.nextOcc(ev, new Date(toWall(tz, base)));
  let found = null;
  for (let i = 0; wallOcc && i < 2000; i++) {
    const occ = fromWall(tz, wallOcc.getTime());
    if (occ - lead > now) break;
    found = occ;
    wallOcc = S.nextOcc(ev, new Date(wallOcc.getTime() + 1000));
  }
  return found;
}

function bodyText(ev, occ, now, tz) {
  const when = S.whenText(new Date(toWall(tz, occ)), toWall(tz, now));
  const note = ev.note ? String(ev.note).slice(0, 300) : '';
  return note ? when + '\n' + note : when;
}

/* ---------- База ---------- */

let schemaReady = false;

async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, sub TEXT NOT NULL, tz TEXT NOT NULL, origin TEXT, updated INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS events (device_id TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, last_sent INTEGER, next_occ INTEGER, next_fire INTEGER, PRIMARY KEY (device_id, id))'),
    db.prepare('CREATE INDEX IF NOT EXISTS events_next_fire ON events (next_fire)'),
  ]);
  schemaReady = true;
}

async function getConfig(db, k) {
  const row = await db.prepare('SELECT v FROM config WHERE k = ?').bind(k).first();
  return row ? row.v : null;
}

function setConfig(db, k, v) {
  return db.prepare('INSERT INTO config (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, v);
}

/* ---------- Ключи VAPID ---------- */

let vapidCache = null;

async function getVapid(db) {
  if (vapidCache) return vapidCache;
  let raw = await getConfig(db, 'vapid');
  if (!raw) {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const pub = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
    await db.prepare('INSERT OR IGNORE INTO config (k, v) VALUES (?, ?)').bind('vapid', JSON.stringify({ jwk, pub })).run();
    raw = await getConfig(db, 'vapid');
  }
  const v = JSON.parse(raw);
  v.key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  vapidCache = v;
  return v;
}

const jwtCache = new Map();

// Apple просит не обновлять токен чаще раза в час, поэтому храним его около 11 часов.
async function vapidToken(db, vapid, aud, subject) {
  const key = 'jwt:' + aud + ' ' + subject;
  const now = Math.floor(Date.now() / 1000);
  let cached = jwtCache.get(key);
  if (!cached) {
    const raw = await getConfig(db, key);
    if (raw) cached = JSON.parse(raw);
  }
  if (cached && cached.exp - now > 3600) {
    jwtCache.set(key, cached);
    return cached.t;
  }
  const exp = now + 12 * 3600;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud, exp, sub: subject })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapid.key, enc.encode(head + '.' + claims)));
  const t = head + '.' + claims + '.' + b64u(sig);
  cached = { t, exp };
  jwtCache.set(key, cached);
  await setConfig(db, key, JSON.stringify(cached)).run();
  return t;
}

/* ---------- Шифрование (RFC 8291, aes128gcm) ---------- */

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

async function encryptPayload(text, p256dh, auth) {
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));

  const keyInfo = concat(enc.encode('WebPush: info'), new Uint8Array([0]), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, concat(enc.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])), 16);
  const nonce = await hkdf(salt, ikm, concat(enc.encode('Content-Encoding: nonce'), new Uint8Array([0])), 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plain = concat(enc.encode(text), new Uint8Array([2]));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plain));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

/* Отправка одного push. Возвращает HTTP-код ответа push-сервиса (0 — сеть недоступна). */
async function sendPush(db, env, sub, payload, origin) {
  const vapid = await getVapid(db);
  const aud = new URL(sub.endpoint).origin;
  const subject = env.VAPID_SUBJECT || (origin && /^https:\/\//.test(origin) ? origin : 'mailto:napominalka@example.com');
  const token = await vapidToken(db, vapid, aud, subject);
  const body = await encryptPayload(JSON.stringify(payload), sub.keys.p256dh, sub.keys.auth);
  try {
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: 'vapid t=' + token + ', k=' + vapid.pub,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'high',
      },
      body,
    });
    if (!res.ok) console.log('push', res.status, await res.text().catch(() => ''));
    return res.status;
  } catch (e) {
    console.log('push network error', String(e));
    return 0;
  }
}

/* ---------- Проверка расписания (раз в минуту) ---------- */

async function runDue(env, now) {
  const db = env.DB;
  await ensureSchema(db);
  const { results } = await db.prepare(
    'SELECT e.device_id, e.id, e.data, e.last_sent, e.next_occ, e.next_fire, d.sub, d.tz, d.origin ' +
    'FROM events e JOIN devices d ON d.id = e.device_id ' +
    'WHERE e.next_fire IS NOT NULL AND e.next_fire <= ? ORDER BY e.next_fire LIMIT ?'
  ).bind(now, MAX_PER_RUN).all();

  const writes = [setConfig(db, 'last_cron', String(now))];
  const dead = new Set();
  let sent = 0;

  for (const r of results) {
    const ev = JSON.parse(r.data);
    const lead = (+ev.lead || 0) * 60000;
    // Если проверки пропускались, показываем одно, самое свежее срабатывание, а не пачку старых
    const occ = ev.test ? r.next_occ : latestDue(ev, r.tz, r.next_occ, now);
    if (occ !== null && !dead.has(r.device_id)) {
      const payload = {
        title: String(ev.title || 'Напоминание').slice(0, 120),
        body: ev.test ? String(ev.note || '') : bodyText(ev, occ, now, r.tz),
        tag: ev.id + ':' + occ,
        ts: occ,
      };
      const status = await sendPush(db, env, JSON.parse(r.sub), payload, r.origin);
      if (status === 404 || status === 410) dead.add(r.device_id);
      else if (status >= 200 && status < 300) sent++;
      else if (status === 0 || status === 429 || status >= 500) continue; // временная ошибка: попробуем через минуту
    }
    if (ev.test) {
      writes.push(db.prepare('DELETE FROM events WHERE device_id = ? AND id = ?').bind(r.device_id, r.id));
      continue;
    }
    // Следующее срабатывание строго в будущем
    const after = Math.max((occ !== null ? occ : r.next_occ) + 1000, now + lead + 1);
    const nx = computeNext(ev, r.tz, after, now, 0);
    writes.push(db.prepare('UPDATE events SET last_sent = ?, next_occ = ?, next_fire = ? WHERE device_id = ? AND id = ?')
      .bind(occ !== null ? occ : r.last_sent, nx ? nx.occ : null, nx ? nx.fire : null, r.device_id, r.id));
  }
  for (const id of dead) {
    writes.push(db.prepare('DELETE FROM events WHERE device_id = ?').bind(id));
    writes.push(db.prepare('DELETE FROM devices WHERE id = ?').bind(id));
  }
  await db.batch(writes);
  return { due: results.length, sent, removedDevices: dead.size };
}

/* ---------- HTTP ---------- */

function cors(req, env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || req.headers.get('Origin') || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(req, env, data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors(req, env)),
  });
}

function fail(req, env, message, status) {
  return json(req, env, { ok: false, error: message }, status || 400);
}

function validSub(sub, env) {
  if (!sub || typeof sub.endpoint !== 'string' || !sub.keys) return false;
  const httpOk = env.ALLOW_HTTP === '1' && /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(sub.endpoint);
  if (!/^https:\/\//.test(sub.endpoint) && !httpOk) return false;
  try {
    return unb64u(sub.keys.p256dh).length === 65 && unb64u(sub.keys.auth).length === 16;
  } catch (e) {
    return false;
  }
}

function cleanEvent(ev) {
  const out = {};
  for (const k of EVENT_FIELDS) if (ev[k] !== undefined) out[k] = ev[k];
  out.title = String(out.title || '').slice(0, 120);
  out.note = String(out.note || '').slice(0, 500);
  return out;
}

async function handleSync(req, env) {
  const body = await req.json().catch(() => null);
  if (!body) return fail(req, env, 'Пустой запрос');
  const device = String(body.device || '');
  if (!/^[\w-]{8,80}$/.test(device)) return fail(req, env, 'Неверный идентификатор устройства');
  if (!validSub(body.subscription, env)) return fail(req, env, 'Неверная подписка на уведомления');
  const tz = validTz(body.tz);
  const list = Array.isArray(body.events) ? body.events.filter(e => e && typeof e.id === 'string' && !e.id.startsWith('__')).slice(0, MAX_EVENTS) : [];
  const now = Date.now();
  const db = env.DB;
  await ensureSchema(db);

  const existing = await db.prepare('SELECT id, last_sent FROM events WHERE device_id = ?').bind(device).all();
  const lastSent = new Map(existing.results.map(r => [r.id, r.last_sent]));
  const sub = { endpoint: body.subscription.endpoint, keys: { p256dh: body.subscription.keys.p256dh, auth: body.subscription.keys.auth } };
  const origin = req.headers.get('Origin') || '';

  const writes = [
    db.prepare('INSERT INTO devices (id, sub, tz, origin, updated) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET sub = excluded.sub, tz = excluded.tz, origin = excluded.origin, updated = excluded.updated')
      .bind(device, JSON.stringify(sub), tz, origin, now),
    db.prepare("DELETE FROM events WHERE device_id = ? AND substr(id, 1, 2) <> '__'").bind(device),
  ];
  let next = null;
  for (const raw of list) {
    const ev = cleanEvent(raw);
    const ls = lastSent.has(ev.id) ? lastSent.get(ev.id) : null;
    const nx = computeNext(ev, tz, ls != null ? ls + 1000 : 0, now);
    if (nx && (next === null || nx.fire < next)) next = nx.fire;
    writes.push(db.prepare('INSERT INTO events (device_id, id, data, last_sent, next_occ, next_fire) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(device, ev.id, JSON.stringify(ev), ls, nx ? nx.occ : null, nx ? nx.fire : null));
  }
  await db.batch(writes);
  const lastCron = +(await getConfig(db, 'last_cron')) || null;
  return json(req, env, { ok: true, events: list.length, next, lastCron, now });
}

async function handleTest(req, env) {
  const body = await req.json().catch(() => null);
  const device = String((body && body.device) || '');
  const db = env.DB;
  await ensureSchema(db);
  const row = await db.prepare('SELECT sub, origin FROM devices WHERE id = ?').bind(device).first();
  if (!row) return fail(req, env, 'Устройство не подключено. Нажмите «Подключить».', 404);
  const delay = Math.min(10 * 60, Math.max(0, +(body && body.delay) || 0));
  const now = Date.now();
  if (delay > 0) {
    const at = now + delay * 1000;
    const ev = { id: '__test__', test: true, title: 'Проверка уведомлений', note: 'Пришло с сервера по расписанию', repeat: 'once' };
    await db.prepare('INSERT INTO events (device_id, id, data, last_sent, next_occ, next_fire) VALUES (?, ?, ?, NULL, ?, ?) ON CONFLICT(device_id, id) DO UPDATE SET data = excluded.data, next_occ = excluded.next_occ, next_fire = excluded.next_fire')
      .bind(device, '__test__', JSON.stringify(ev), at, at).run();
    return json(req, env, { ok: true, scheduled: at });
  }
  const status = await sendPush(db, env, JSON.parse(row.sub), {
    title: 'Проверка уведомлений', body: 'Сервер на связи. Так будут приходить напоминания.', tag: 'napominalka-test', ts: now,
  }, row.origin);
  if (status === 404 || status === 410) {
    await db.batch([
      db.prepare('DELETE FROM events WHERE device_id = ?').bind(device),
      db.prepare('DELETE FROM devices WHERE id = ?').bind(device),
    ]);
    return fail(req, env, 'Подписка устарела. Нажмите «Подключить» ещё раз.', 410);
  }
  if (status < 200 || status >= 300) return fail(req, env, 'Сервис уведомлений ответил ошибкой ' + status, 502);
  return json(req, env, { ok: true, status });
}

async function handleForget(req, env) {
  const body = await req.json().catch(() => null);
  const device = String((body && body.device) || '');
  const db = env.DB;
  await ensureSchema(db);
  await db.batch([
    db.prepare('DELETE FROM events WHERE device_id = ?').bind(device),
    db.prepare('DELETE FROM devices WHERE id = ?').bind(device),
  ]);
  return json(req, env, { ok: true });
}

async function handleStatus(req, env) {
  const db = env.DB;
  await ensureSchema(db);
  const vapid = await getVapid(db);
  const lastCron = +(await getConfig(db, 'last_cron')) || null;
  return { publicKey: vapid.pub, lastCron, now: Date.now() };
}

function statusPage(info) {
  const ago = info.lastCron ? Math.round((info.now - info.lastCron) / 60000) : null;
  const cron = ago === null
    ? 'Расписание ещё ни разу не запускалось. Cloudflare включает его в течение 15 минут после сборки, подождите. Если не заработает, проверьте Cron Trigger «* * * * *» в Settings → Trigger events.'
    : ago <= 3 ? 'Расписание работает: последняя проверка ' + (ago < 1 ? 'меньше минуты' : ago + ' мин') + ' назад.'
      : 'Расписание не запускалось ' + ago + ' мин. Проверьте Cron Trigger «* * * * *».';
  return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Сервер Напоминалки</title><body style="font:17px/1.5 system-ui,sans-serif;max-width:34rem;margin:2rem auto;padding:0 1rem;background:#16171a;color:#ececee">' +
    '<h1 style="font-size:1.6rem">Сервер Напоминалки работает</h1>' +
    '<p>База подключена.</p><p>' + cron + '</p>' +
    '<p style="color:#9d9ea7">Скопируйте адрес этой страницы и вставьте его в Напоминалке: Настройки → Сервер уведомлений.</p></body>';
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req, env) });
    const url = new URL(req.url);
    if (!env.DB) {
      const msg = 'Не подключена база. Откройте Settings → Bindings, добавьте D1 database с именем переменной DB и нажмите Deploy.';
      if (url.pathname === '/') return new Response('<!doctype html><meta charset="utf-8"><p style="font:18px system-ui;margin:2rem">' + msg + '</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      return fail(req, env, msg, 500);
    }
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        return new Response(statusPage(await handleStatus(req, env)), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }
      if (req.method === 'GET' && url.pathname === '/key') return json(req, env, Object.assign({ ok: true }, await handleStatus(req, env)));
      if (req.method === 'POST' && url.pathname === '/sync') return await handleSync(req, env);
      if (req.method === 'POST' && url.pathname === '/test') return await handleTest(req, env);
      if (req.method === 'POST' && url.pathname === '/forget') return await handleForget(req, env);
      return fail(req, env, 'Нет такого адреса', 404);
    } catch (e) {
      console.log('error', e && e.stack || String(e));
      return fail(req, env, 'Ошибка сервера: ' + (e && e.message || e), 500);
    }
  },

  async scheduled(controller, env, ctx) {
    if (!env.DB) return;
    ctx.waitUntil(runDue(env, controller.scheduledTime || Date.now()).then(r => {
      if (r.due) console.log('cron', JSON.stringify(r));
    }));
  },
};
