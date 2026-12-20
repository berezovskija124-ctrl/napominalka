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
