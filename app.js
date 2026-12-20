/* Напоминалка: интерфейс, хранение, уведомления и заметки. */
(function () {
  'use strict';

  const S = window.Sched;
  const KEYS = {
    events: 'napominalka:events:v1',
    notes: 'napominalka:notes:v1',
    settings: 'napominalka:settings:v1',
  };
  const TICK_MS = 5000;
  const TABS = ['rem', 'notes', 'options'];

  const PALETTES = [
    { id: 'graphite', name: 'Графит', bg: '#16171a', block: '#2d2e33', accent: '#ff6b5b' },
    { id: 'midnight', name: 'Полночь', bg: '#0e1422', block: '#202b45', accent: '#6ea8ff' },
    { id: 'sea', name: 'Море', bg: '#0c1a1c', block: '#1c3134', accent: '#4fd1c5' },
    { id: 'plum', name: 'Слива', bg: '#17121d', block: '#2d2438', accent: '#c79dff' },
    { id: 'cherry', name: 'Вишня', bg: '#1b1215', block: '#34232a', accent: '#ff7aa2' },
    { id: 'light', name: 'Светлая', bg: '#f1f2f4', block: '#dcdee3', accent: '#d03a2c' },
  ];

  const ICON = {
    bell: '<path d="M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
    pin: '<path d="M9 3.5h6l-.8 5.5 3.3 3v2h-11v-2l3.3-3z"/><path d="M12 14v6.5"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
  };
  function icon(name, size) {
    const s = size || 20;
    return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[name] + '</svg>';
  }

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const inFrame = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();

  let events = [];
  let notes = [];
  let settings = { sound: true, palette: 'graphite' };
  let storageOk = true;
  let swReg = null;
  let installPrompt = null;
  let bannerDismissed = false;

  let tab = 'rem';
  let view = 'days';
  let selected = startOfDay(new Date());
  let noteQuery = '';
  let editingId = null;
  let noteState = { id: null, pinned: false };
  let noteTimer = null;
  let pushState = { kind: 'off', text: '' };
  let syncTimer = null;

  /* ---------- Даты ---------- */

  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function weekStart(d) { const x = startOfDay(d); return addDays(x, -((x.getDay() + 6) % 7)); }
  function dateStr(d) { return d.getFullYear() + '-' + S.pad(d.getMonth() + 1) + '-' + S.pad(d.getDate()); }
  function timeStr(d) { return S.pad(d.getHours()) + ':' + S.pad(d.getMinutes()); }
  function isWeekend(d) { return d.getDay() === 0 || d.getDay() === 6; }

  /* ---------- Хранение ---------- */

  function readList(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const list = JSON.parse(raw);
      return Array.isArray(list) ? list.filter(x => x && x.id) : [];
    } catch (e) {
      return fallback;
    }
  }
  function readEvents() { return readList(KEYS.events, events); }
  function readNotes() { return readList(KEYS.notes, notes); }

  function writeList(key, list) {
    try {
      localStorage.setItem(key, JSON.stringify(list));
    } catch (e) {
      storageOk = false;
      renderBanner();
    }
  }
  // skipSync: true, когда меняется только служебная отметка «уже показано»
  function saveEvents(skipSync) {
    writeList(KEYS.events, events);
    if (!skipSync) queueSync();
  }
  function saveNotes() { writeList(KEYS.notes, notes); }

  function saveSettings() {
    try { localStorage.setItem(KEYS.settings, JSON.stringify(settings)); } catch (e) { /* не критично */ }
  }

  function load() {
    try {
      localStorage.setItem('napominalka:probe', '1');
      localStorage.removeItem('napominalka:probe');
    } catch (e) {
      storageOk = false;
    }
    events = readEvents();
    notes = readNotes();
    try {
      const s = JSON.parse(localStorage.getItem(KEYS.settings) || 'null');
      if (s && typeof s === 'object') settings = Object.assign(settings, s);
    } catch (e) { /* настройки по умолчанию */ }
    try { bannerDismissed = sessionStorage.getItem('napominalka:banner') === '1'; } catch (e) { /* ничего */ }
  }

  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  /* ---------- Темы ---------- */

  function applyPalette(id) {
    const p = PALETTES.find(x => x.id === id) || PALETTES[0];
    document.documentElement.setAttribute('data-palette', p.id);
    const meta = $('#metaTheme');
    if (meta) meta.setAttribute('content', p.bg);
  }

  /* ---------- Проверка времени ---------- */

  function runTick() {
    // Если приложение открыто в нескольких вкладках, проверяет только одна
    try {
      if (navigator.locks && navigator.locks.request) {
        navigator.locks.request('napominalka-tick', { ifAvailable: true }, lock => { if (lock) tick(); }).catch(tick);
        return;
      }
    } catch (e) { /* в некоторых окнах блокировки недоступны */ }
    tick();
  }

  function tick() {
    events = readEvents();
    const now = Date.now();
    const fired = [];
    for (const ev of events) {
      const due = S.findDue(ev, now);
      if (due) {
        ev.lastOcc = due.getTime();
        fired.push([ev, due]);
      }
    }
    if (fired.length) {
      saveEvents(true);
      fired.forEach(([ev, due]) => fire(ev, due, now));
      render();
    }
  }

  function fire(ev, occ, now) {
    const when = S.whenText(occ, now);
    const body = ev.note ? when + '\n' + ev.note : when;
    // Если подключён сервер, системное уведомление пришлёт он, иначе было бы два одинаковых
    if (!settings.pushOn) systemNotify(ev.title, {
      body,
      tag: ev.id + ':' + occ.getTime(),
      timestamp: occ.getTime(),
      requireInteraction: true,
      vibrate: [200, 100, 200],
      icon: 'icons/icon-192.png',
      badge: 'icons/badge-96.png',
      data: { url: location.href },
    });
    showAlert(ev.title, body);
    chime();
    flashTitle(ev.title);
  }

  /* ---------- Уведомления ---------- */

  const notifSupported = 'Notification' in window;

  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function isStandalone() {
    return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  }
  function permission() {
    if (inFrame) return 'frame';
    if (!notifSupported) return 'unsupported';
    return Notification.permission;
  }

  async function systemNotify(title, options) {
    if (permission() !== 'granted') return false;
    try {
      const reg = swReg || (navigator.serviceWorker && await navigator.serviceWorker.getRegistration());
      if (reg && reg.showNotification) {
        await reg.showNotification(title, options);
        return true;
      }
    } catch (e) { /* попробуем обычный способ */ }
    try {
      const n = new Notification(title, options);
      n.onclick = () => { window.focus(); n.close(); };
      return true;
    } catch (e) {
      return false;
    }
  }

  async function askPermission() {
    unlockAudio();
    if (permission() !== 'default') return;
    let result;
    try {
      result = await Notification.requestPermission();
    } catch (e) {
      result = await new Promise(res => Notification.requestPermission(res));
    }
    render();
    if (result === 'granted') {
      systemNotify('Уведомления включены', {
        body: 'Теперь напоминания будут приходить сюда.',
        tag: 'napominalka-enabled', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png',
      });
    }
  }

  /* ---------- Сервер уведомлений (push) ---------- */

  function serverBase() { return String(settings.server || '').trim().replace(/\/+$/, ''); }

  function normalizeUrl(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
      if (u.protocol !== 'https:' && !local) return '';
      return (u.origin + u.pathname).replace(/\/+$/, '');
    } catch (e) {
      return '';
    }
  }

  function pushCapable() {
    return !inFrame && 'serviceWorker' in navigator && 'PushManager' in window && notifSupported;
  }

  function pushBlocker() {
    if (inFrame) return 'В предпросмотре сервер не подключить. Откройте приложение на сайте GitHub Pages.';
    if (isIOS() && !isStandalone()) return 'Сначала добавьте приложение на экран «Домой» (Поделиться → На экран «Домой») и откройте его с иконки.';
    if (!pushCapable()) return 'Этот браузер не поддерживает push-уведомления.';
    return '';
  }

  function b64uToBytes(str) {
    let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function sameKey(buf, b64) {
    if (!buf) return false;
    const a = new Uint8Array(buf);
    const b = b64uToBytes(b64);
    return a.length === b.length && a.every((x, i) => x === b[i]);
  }

  async function serverApi(path, body) {
    const base = serverBase();
    if (!base) throw new Error('укажите адрес сервера');
    let res;
    try {
      res = await fetch(base + path, body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : { cache: 'no-store' });
    } catch (e) {
      throw new Error('сервер не отвечает, проверьте адрес и интернет');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || 'сервер ответил ошибкой ' + res.status);
    return data;
  }

  function swReady(ms) {
    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('сервис-воркер не запустился, обновите страницу')), ms || 8000)),
    ]);
  }

  function setPush(kind, text) {
    pushState = { kind, text };
    renderPush();
  }

  function cronStatus(data) {
    const t = S.fmtTime(new Date());
    if (!data.lastCron) {
      return ['warn', 'Подключён, но сервер ещё ни разу не проверял расписание. Cloudflare включает его в течение 15 минут, подождите и нажмите «Переподключить». Если не помогло, проверьте Cron Trigger «* * * * *».'];
    }
    const ago = Math.round((data.now - data.lastCron) / 60000);
    if (ago > 3) return ['warn', 'Подключён, но сервер не проверял расписание ' + ago + ' мин. Проверьте Cron Trigger в Cloudflare.'];
    return ['ok', 'Подключён, напоминания отправлены на сервер в ' + t + '. Они придут, даже если закрыть приложение.'];
  }

  async function syncServer(givenSub) {
    if (!settings.pushOn || !serverBase() || !pushCapable()) return;
    const reg = await swReady();
    const sub = givenSub || await reg.pushManager.getSubscription();
    if (!sub) throw new Error('подписка на уведомления пропала, нажмите «Подключить»');
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'UTC';
    const data = await serverApi('/sync', { device: settings.device, subscription: sub.toJSON(), tz, events: readEvents() });
    settings.lastSync = Date.now();
    saveSettings();
    const [kind, text] = cronStatus(data);
    setPush(kind, text);
    return data;
  }

  function queueSync() {
    if (!settings.pushOn) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncServer().catch(e => setPush('error', 'Не удалось отправить напоминания на сервер: ' + e.message + '.'));
    }, 700);
  }

  async function connectPush() {
    unlockAudio();
    const blocker = pushBlocker();
    if (blocker) return setPush('error', blocker);
    const url = normalizeUrl($('#serverUrl').value);
    if (!url) return setPush('error', 'Вставьте адрес сервера. Он начинается с https:// и заканчивается на workers.dev.');
    settings.server = url;
    saveSettings();
    $('#serverUrl').value = url;

    // iOS разрешает спросить про уведомления только сразу после нажатия, поэтому это первый шаг
    let perm = Notification.permission;
    if (perm === 'default') {
      try { perm = await Notification.requestPermission(); } catch (e) { perm = await new Promise(r => Notification.requestPermission(r)); }
    }
    if (perm !== 'granted') {
      render();
      return setPush('error', 'Уведомления не разрешены. Разрешите их в настройках телефона (Настройки → Уведомления → Напоминалка) и нажмите «Подключить» снова.');
    }

    setPush('busy', 'Подключаю…');
    try {
      const info = await serverApi('/key');
      const reg = await swReady();
      let sub = await reg.pushManager.getSubscription();
      if (sub && !sameKey(sub.options && sub.options.applicationServerKey, info.publicKey)) {
        await sub.unsubscribe();
        sub = null;
      }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(info.publicKey) });
      if (!settings.device) settings.device = 'dev-' + newId().replace(/[^\w-]/g, '');
      settings.pushOn = true;
      saveSettings();
      await syncServer(sub);
      toast('Сервер подключён');
    } catch (e) {
      setPush('error', 'Не получилось подключить: ' + e.message + '.');
    }
    render();
  }

  async function disconnectPush() {
    if (!(await askConfirm('Отключить сервер? Напоминания перестанут приходить, когда приложение закрыто.', 'Отключить'))) return;
    try { await serverApi('/forget', { device: settings.device }); } catch (e) { /* сервер мог быть удалён */ }
    try {
      const reg = await swReady(3000);
      const sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
    } catch (e) { /* не важно */ }
    settings.pushOn = false;
    saveSettings();
    setPush('off', '');
    render();
  }

  async function testServer(delay) {
    try {
      await syncServer();
      await serverApi('/test', { device: settings.device, delay });
      toast(delay ? 'Уведомление придёт через 1–2 минуты. Закройте приложение, чтобы проверить.' : 'Отправлено. Уведомление придёт через пару секунд.');
    } catch (e) {
      setPush('error', 'Проверка не удалась: ' + e.message + '.');
      toast('Проверка не удалась');
    }
  }

  function renderPush() {
    const input = $('#serverUrl');
    if (document.activeElement !== input) input.value = settings.server || '';
    const el = $('#pushStatus');
    let kind = pushState.kind;
    let text = pushState.text;
    if (!settings.pushOn && kind !== 'error' && kind !== 'busy') {
      const blocker = pushBlocker();
      kind = blocker ? 'warn' : 'off';
      text = blocker || 'Не подключён';
    } else if (settings.pushOn && !text) {
      kind = 'ok';
      text = 'Подключён';
    }
    el.textContent = text;
    el.className = 'row-sub' + (kind === 'ok' ? ' is-ok' : kind === 'warn' ? ' is-warn' : kind === 'error' ? ' is-error' : '');
    $('#pushConnect').textContent = settings.pushOn ? 'Переподключить' : 'Подключить';
    $('#pushConnect').disabled = kind === 'busy';
    $('#pushDisconnect').hidden = !settings.pushOn;
    $('#testServerNow').hidden = !settings.pushOn;
    $('#testServerLater').hidden = !settings.pushOn;
  }

  /* ---------- Звук ---------- */

  let audioCtx = null;

  function unlockAudio() {
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) audioCtx = new Ctx();
      }
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    } catch (e) { /* звук необязателен */ }
  }

  function chime() {
    if (!settings.sound || !audioCtx) return;
    try {
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const t0 = audioCtx.currentTime + 0.05;
      [[0, 880], [0.22, 880], [0.44, 1175]].forEach(([dt, freq]) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t0 + dt);
        gain.gain.exponentialRampToValueAtTime(0.35, t0 + dt + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.2);
        osc.connect(gain).connect(audioCtx.destination);
        osc.start(t0 + dt);
        osc.stop(t0 + dt + 0.22);
      });
    } catch (e) { /* звук необязателен */ }
  }

  /* ---------- Мигающий заголовок вкладки ---------- */

  let flashTimer = null;
  const baseTitle = document.title;

  function flashTitle(text) {
    if (!document.hidden) return;
    clearInterval(flashTimer);
    let on = false;
    flashTimer = setInterval(() => {
      on = !on;
      document.title = on ? '(!) ' + text : baseTitle;
    }, 1000);
  }
  function stopFlash() {
    clearInterval(flashTimer);
    flashTimer = null;
    document.title = baseTitle;
  }

  /* ---------- Сообщения на странице ---------- */

  function showAlert(title, text) {
    const box = $('#alerts');
    const el = document.createElement('div');
    el.className = 'alert';
    el.setAttribute('role', 'alert');
    el.innerHTML = '<span class="alert-icon">' + icon('bell', 22) + '</span>' +
      '<div><p class="alert-title"></p><p class="alert-text"></p>' +
      '<button type="button" class="btn btn-sm">Понятно</button></div>';
    $('.alert-title', el).textContent = title;
    $('.alert-text', el).textContent = text;
    $('button', el).addEventListener('click', () => el.remove());
    box.prepend(el);
    const all = box.querySelectorAll('.alert');
    for (let i = 3; i < all.length; i++) all[i].remove();
  }

  function toast(text) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = text;
    $('#toasts').append(el);
    setTimeout(() => el.remove(), 3200);
  }

  function askConfirm(text, yesLabel) {
    return new Promise(resolve => {
      const dlg = $('#confirmDlg');
      const yesBtn = $('#confirmYes');
      const noBtn = $('#confirmNo');
      $('#confirmText').textContent = text;
      yesBtn.textContent = yesLabel || 'Да';
      function done(v) {
        yesBtn.removeEventListener('click', yes);
        noBtn.removeEventListener('click', no);
        dlg.removeEventListener('cancel', cancel);
        if (dlg.open) dlg.close();
        resolve(v);
      }
      function yes() { done(true); }
      function no() { done(false); }
      function cancel(e) { e.preventDefault(); done(false); }
      yesBtn.addEventListener('click', yes);
      noBtn.addEventListener('click', no);
      dlg.addEventListener('cancel', cancel);
      dlg.showModal();
      noBtn.focus();
    });
  }

  /* ---------- Вычисления для экрана ---------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function upcoming(now) {
    return events
      .filter(ev => ev.enabled !== false)
      .map(ev => ({ ev, next: S.nextOcc(ev, now) }))
      .filter(x => x.next)
      .sort((a, b) => a.next - b.next);
  }

  /* Напоминания на выбранный день. Частые (больше 4 раз за день) сворачиваются в одну строку. */
  function agendaFor(day) {
    const rows = [];
    const now = new Date();
    for (const ev of events) {
      if (ev.enabled === false) continue;
      let list = S.occurrencesOnDay(ev, day, 49);
      if (ev.repeat !== 'once' && ev.repeat !== 'interval' && ev.created) {
        const createdDay = startOfDay(new Date(ev.created));
        list = list.filter(o => o >= createdDay);
      }
      if (!list.length) continue;
      if (list.length > 4) {
        const next = list.find(o => o >= now) || list[0];
        rows.push({ ev, occ: next, many: list.length });
      } else {
        list.forEach(o => rows.push({ ev, occ: o }));
      }
    }
    return rows.sort((a, b) => a.occ - b.occ);
  }

  /* ---------- Отрисовка ---------- */

  function render() {
    renderBanner();
    renderNextLine();
    renderWeek();
    renderAgenda();
    renderAll();
    renderNotes();
    renderSettings();
  }

  function renderBanner() {
    const el = $('#banner');
    const perm = permission();
    let html = '';
    if (!storageOk) {
      html = '<p><b>Браузер не даёт сохранять данные.</b> Всё пропадёт после закрытия. Проверьте, не включён ли режим инкогнито.</p>';
    } else if (bannerDismissed) {
      html = '';
    } else if (perm === 'frame') {
      html = '<p><b>Это предпросмотр.</b> Системные уведомления здесь не работают, поэтому напоминания появятся на этой странице со звуком. На GitHub Pages придут и обычные уведомления.</p>' +
        '<button type="button" class="btn btn-sm" data-dismiss>Понятно</button>';
    } else if (isIOS() && !isStandalone()) {
      html = '<p><b>На iPhone уведомления работают только из приложения на экране «Домой».</b> Нажмите «Поделиться» → «На экран «Домой»», откройте приложение с иконки и подключите сервер в Настройках.</p><button type="button" class="btn btn-sm" data-dismiss>Понятно</button>';
    } else if (pushCapable() && !settings.pushOn && (isIOS() || perm === 'granted')) {
      html = '<p><b>Чтобы напоминания приходили, когда приложение закрыто</b>, подключите сервер уведомлений.</p>' +
        '<button type="button" class="btn btn-sm btn-accent" data-goto="options">Открыть настройки</button>' +
        '<button type="button" class="btn btn-sm" data-dismiss>Позже</button>';
    } else if (perm === 'unsupported') {
      html = '<p><b>Этот браузер не показывает уведомления.</b> Напоминания будут появляться на этой странице.</p><button type="button" class="btn btn-sm" data-dismiss>Понятно</button>';
    } else if (perm === 'default') {
      html = '<p><b>Включите уведомления</b>, чтобы напоминания приходили, даже когда приложение свёрнуто.</p>' +
        '<button type="button" class="btn btn-sm btn-accent" data-perm>Включить</button>';
    } else if (perm === 'denied') {
      html = '<p><b>Уведомления заблокированы.</b> Разрешите их в настройках сайта в браузере и обновите страницу.</p><button type="button" class="btn btn-sm" data-dismiss>Понятно</button>';
    }
    el.innerHTML = html;
    el.hidden = !html;
  }

  function renderNextLine() {
    const now = new Date();
    const ups = upcoming(now);
    const el = $('#nextLine');
    if (ups.length) {
      const u = ups[0];
      el.innerHTML = esc(S.cap(S.relative(u.next - now))) + ': <b>' + esc(u.ev.title) + '</b>';
    } else {
      el.textContent = events.length ? 'Ближайших напоминаний нет' : 'Нажмите «+», чтобы добавить первое напоминание';
    }
  }

  function renderWeek() {
    const today = startOfDay(new Date());
    const ws = weekStart(selected);
    $('#weekMonth').textContent = S.cap(S.MONTHS_NOM[selected.getMonth()]) + ' ' + selected.getFullYear();
    $('#todayBtn').hidden = S.sameDay(selected, today);
    let html = '';
    for (let i = 0; i < 7; i++) {
      const d = addDays(ws, i);
      const count = agendaFor(d).length;
      const isSel = S.sameDay(d, selected);
      const cls = 'day' +
        (S.sameDay(d, today) ? ' is-today' : '') +
        (isSel ? ' is-selected' : '') +
        (isWeekend(d) ? ' is-weekend' : '') +
        (d < today ? ' is-past' : '');
      const label = S.WD_FULL[d.getDay()] + ', ' + d.getDate() + ' ' + S.MONTHS_GEN[d.getMonth()] +
        (count ? ', напоминаний: ' + count : ', нет напоминаний');
      html += '<button type="button" role="tab" class="' + cls + '" data-date="' + dateStr(d) + '" aria-selected="' + isSel + '" aria-label="' + esc(label) + '">' +
        '<span class="day-wd">' + S.cap(S.WD_SHORT[d.getDay()]) + '</span>' +
        '<span class="day-num">' + d.getDate() + '</span>' +
        '<span class="day-dots">' + '<i></i>'.repeat(Math.min(count, 3)) + '</span></button>';
    }
    $('#weekDays').innerHTML = html;
  }

  function renderAgenda() {
    const now = new Date();
    const isToday = S.sameDay(selected, now);
    const rows = agendaFor(selected);
    $('#dayTitle').textContent = S.fmtDayTitle(selected, now);
    $('#agendaEmpty').hidden = rows.length > 0;
    $('#agenda').hidden = rows.length === 0;
    $('#agenda').innerHTML = rows.map(({ ev, occ, many }) => {
      const past = isToday && !many && occ < now;
      let sub = S.describe(ev, now);
      if (many) sub = (many >= 49 ? 'Весь день, ' : many + ' раз за день, ') + (ev.repeat === 'interval' ? S.everyText(ev) : 'каждый раз по расписанию');
      let rel = '';
      if (isToday && !past) rel = occ - now < 60000 ? 'Сейчас' : S.cap(S.relative(occ - now));
      if (past) rel = 'Прошло';
      return '<li class="item' + (past ? ' is-past' : '') + '">' +
        '<button type="button" class="item-main" data-edit="' + esc(ev.id) + '">' +
        '<span class="item-time">' + S.fmtTime(occ) + '</span>' +
        '<span><span class="item-title">' + esc(ev.title) + '</span>' +
        '<span class="item-sub">' + esc(sub) + '</span>' +
        (rel ? '<span class="item-rel">' + esc(rel) + '</span>' : '') +
        '</span></button></li>';
    }).join('');
  }

  function renderAll() {
    const now = new Date();
    const rows = events.map(ev => ({ ev, next: S.nextOcc(ev, now) }));
    const rank = x => (x.ev.enabled === false ? 1 : 0) + (x.next ? 0 : 2);
    rows.sort((a, b) => rank(a) - rank(b) || (a.next && b.next ? a.next - b.next : 0) || (b.ev.created || 0) - (a.ev.created || 0));

    $('#allEmpty').hidden = rows.length > 0;
    $('#allList').hidden = rows.length === 0;
    $('#allList').innerHTML = rows.map(({ ev, next }) => {
      const off = ev.enabled === false;
      const past = !next;
      const time = past ? (S.sortedTimes(ev)[0] || '—') : S.fmtTime(next);
      const rel = past ? 'Прошло' : off ? 'Выключено' : S.cap(S.fmtDay(next, now)) + ', ' + S.relative(next - now);
      return '<li class="item' + (off ? ' is-off' : '') + (past ? ' is-past' : '') + '">' +
        '<button type="button" class="item-main" data-edit="' + esc(ev.id) + '">' +
        '<span class="item-time">' + esc(time) + '</span>' +
        '<span><span class="item-title">' + esc(ev.title) + '</span>' +
        '<span class="item-sub">' + esc(S.describe(ev, now)) + '</span>' +
        '<span class="item-rel">' + esc(rel) + '</span></span></button>' +
        (past ? '' : '<input type="checkbox" class="switch" role="switch" data-toggle="' + esc(ev.id) + '"' + (off ? '' : ' checked') + ' aria-label="Включено: ' + esc(ev.title) + '">') +
        '</li>';
    }).join('');
    $('#clearPast').hidden = !rows.some(x => !x.next);
  }

  function highlight(text, q) {
    if (!q) return esc(text);
    const lower = text.toLowerCase();
    let out = '', i = 0, j;
    while ((j = lower.indexOf(q, i)) !== -1) {
      out += esc(text.slice(i, j)) + '<mark>' + esc(text.slice(j, j + q.length)) + '</mark>';
      i = j + q.length;
    }
    return out + esc(text.slice(i));
  }

  function noteParts(n) {
    let title = (n.title || '').trim();
    let text = n.text || '';
    if (!title) {
      const lines = text.split('\n');
      const idx = lines.findIndex(l => l.trim());
      title = idx >= 0 ? lines[idx].trim() : 'Без названия';
      text = idx >= 0 ? lines.slice(idx + 1).join('\n') : '';
    }
    return { title: title.slice(0, 120), text: text.trim().slice(0, 300) };
  }

  function noteDate(ts) {
    const d = new Date(ts || 0);
    const now = new Date();
    if (S.sameDay(d, now)) return 'Сегодня, ' + S.fmtTime(d);
    if (S.sameDay(d, addDays(now, -1))) return 'Вчера, ' + S.fmtTime(d);
    return d.getDate() + ' ' + S.MONTHS_SHORT[d.getMonth()] + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : '');
  }

  function renderNotes() {
    const q = noteQuery.trim().toLowerCase();
    const list = notes
      .filter(n => !q || ((n.title || '') + '\n' + (n.text || '')).toLowerCase().includes(q))
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updated || 0) - (a.updated || 0));

    $('#notesCount').textContent = notes.length ? notes.length + ' ' + S.plural(notes.length, ['заметка', 'заметки', 'заметок']) : '';
    $('#searchWrap').hidden = notes.length === 0;
    $('#notesEmpty').hidden = list.length > 0;
    $('#notesEmptyText').textContent = notes.length ? 'Ничего не нашлось' : 'Заметок пока нет';
    $('#notesEmptyBtn').hidden = notes.length > 0;
    $('#notesList').innerHTML = list.map(n => {
      const p = noteParts(n);
      return '<li><button type="button" class="note-card" data-note="' + esc(n.id) + '">' +
        '<span class="note-card-title">' + highlight(p.title, q) + '</span>' +
        (p.text ? '<span class="note-card-text">' + highlight(p.text, q) + '</span>' : '') +
        '<span class="note-card-meta">' + (n.pinned ? icon('pin', 14) : '') + esc(noteDate(n.updated)) + '</span>' +
        '</button></li>';
    }).join('');
  }

  function renderSettings() {
    const box = $('#palettes');
    if (!box.childElementCount) {
      box.innerHTML = PALETTES.map(p =>
        '<label class="palette"><input type="radio" name="palette" value="' + p.id + '">' +
        '<span class="palette-card"><span class="palette-preview" style="background:' + p.bg + '">' +
        '<i style="background:' + p.block + '"></i><i style="background:' + p.accent + '"></i>' +
        '<i style="background:' + p.block + '"></i><i style="background:' + p.block + '"></i></span>' +
        '<span class="palette-name">' + p.name + '</span></span></label>').join('');
    }
    $$('input[name="palette"]', box).forEach(r => { r.checked = r.value === (settings.palette || 'graphite'); });

    $('#soundToggle').checked = !!settings.sound;

    const perm = permission();
    const status = {
      frame: 'Недоступны в предпросмотре, работают на GitHub Pages',
      unsupported: isIOS() ? 'Добавьте приложение на экран «Домой»' : 'Не поддерживаются этим браузером',
      granted: 'Включены',
      default: 'Выключены',
      denied: 'Заблокированы в настройках браузера',
    }[perm] || '';
    $('#permStatus').textContent = status;
    $('#permAction').hidden = perm !== 'default';

    let hint;
    if (installPrompt) hint = 'Откроется отдельным окном, как обычное приложение';
    else if (isStandalone()) hint = 'Уже установлено';
    else if (inFrame) hint = 'Доступно на сайте GitHub Pages';
    else if (isIOS()) hint = 'Поделиться → На экран «Домой»';
    else hint = 'Меню браузера → «Установить приложение» или «Добавить на главный экран»';
    $('#installHint').textContent = hint;
    $('#installBtn').hidden = !installPrompt;
    renderPush();
  }

  /* ---------- Вкладки ---------- */

  function setTab(name) {
    tab = TABS.includes(name) ? name : 'rem';
    $$('.screen').forEach(s => { s.hidden = s.getAttribute('data-screen') !== tab; });
    $$('.tabbar [data-tab]').forEach(b => {
      if (b.getAttribute('data-tab') === tab) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    const fab = $('#fab');
    fab.hidden = tab === 'options';
    fab.setAttribute('aria-label', tab === 'notes' ? 'Новая заметка' : 'Новое напоминание');
    const hash = tab === 'rem' ? '' : '#' + tab;
    if ((location.hash || '') !== hash) {
      try { history.replaceState(null, '', location.pathname + location.search + hash); } catch (e) { /* не важно */ }
    }
    window.scrollTo(0, 0);
  }

  function setView(name) {
    view = name === 'all' ? 'all' : 'days';
    $$('.segmented [data-view]').forEach(b => b.setAttribute('aria-selected', String(b.getAttribute('data-view') === view)));
    $('#viewDays').hidden = view !== 'days';
    $('#viewAll').hidden = view !== 'all';
  }

  function selectDay(d) {
    selected = startOfDay(d);
    renderWeek();
    renderAgenda();
  }

  /* ---------- Редактор напоминания ---------- */

  const dialog = $('#editor');
  const form = $('#form');

  function buildFormOptions() {
    const order = [1, 2, 3, 4, 5, 6, 0];
    $('#dayBlocks').innerHTML = order.map(d =>
      '<label class="dayblock' + (d === 0 || d === 6 ? ' is-weekend' : '') + '">' +
      '<input type="checkbox" name="days" value="' + d + '" aria-label="' + S.WD_FULL[d] + '">' +
      '<span>' + S.cap(S.WD_SHORT[d]) + '</span></label>').join('');
    const domOpts = Array.from({ length: 31 }, (_, i) => '<option value="' + (i + 1) + '">' + (i + 1) + '</option>').join('');
    $('#fDom').innerHTML = domOpts;
    $('#fYDay').innerHTML = domOpts;
    $('#fYMonth').innerHTML = S.MONTHS_GEN.map((m, i) => '<option value="' + i + '">' + m + '</option>').join('');
  }

  function defaults(day) {
    const now = new Date();
    let d;
    if (!day || S.sameDay(day, now) || day < now) {
      d = new Date(now);
      d.setMinutes(0, 0, 0);
      d.setHours(d.getHours() + 1);
    } else {
      d = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0);
    }
    return {
      title: '', note: '', repeat: 'once',
      date: dateStr(d), times: [timeStr(d)],
      days: [d.getDay()], dom: d.getDate(),
      month: d.getMonth(), day: d.getDate(),
      every: 1, unit: 'hours', start: dateStr(d) + 'T' + timeStr(d),
      lead: 0,
    };
  }

  function addTimeSlot(value) {
    const wrap = document.createElement('div');
    wrap.className = 'time-slot';
    wrap.innerHTML = '<input type="time" aria-label="Время">' +
      '<button type="button" class="icon-btn" aria-label="Убрать это время">' + icon('x', 18) + '</button>';
    $('input', wrap).value = value || '';
    $('button', wrap).addEventListener('click', () => { wrap.remove(); syncTimeButtons(); });
    $('#times').append(wrap);
    syncTimeButtons();
    return wrap;
  }

  function syncTimeButtons() {
    const slots = $$('#times .time-slot');
    slots.forEach(s => { $('button', s).hidden = slots.length < 2; });
  }

  function syncRepeat() {
    const rep = form.elements.repeat.value || 'once';
    $$('[data-for]', form).forEach(el => {
      const key = el.getAttribute('data-for');
      el.hidden = key === 'times' ? rep === 'interval' : key !== rep;
    });
  }

  function syncUnitLabels() {
    const n = Math.max(1, parseInt($('#fEvery').value, 10) || 1);
    $$('#fUnit option').forEach(o => { o.textContent = S.plural(n, S.UNIT_FORMS[o.value]); });
  }

  function openEditor(ev, preset, day) {
    editingId = ev ? ev.id : null;
    const d = Object.assign(defaults(day), ev || {}, preset || {});
    $('#formTitle').textContent = ev ? 'Напоминание' : 'Новое напоминание';
    $('#delBtn').hidden = !ev;
    $('#formError').textContent = '';

    $('#fTitle').value = d.title || '';
    $('#fNote').value = d.note || '';
    $$('input[name="repeat"]', form).forEach(r => { r.checked = r.value === d.repeat; });
    $('#fDate').value = d.date || dateStr(new Date());
    $$('input[name="days"]', form).forEach(c => { c.checked = (d.days || []).includes(+c.value); });
    $('#fDom').value = String(d.dom || 1);
    $('#fYDay').value = String(d.day || 1);
    $('#fYMonth').value = String(d.month || 0);
    $('#fEvery').value = d.every || 1;
    $('#fUnit').value = d.unit || 'hours';
    $('#fStart').value = d.start || '';
    $('#fLead').value = String(d.lead || 0);
    $('#times').innerHTML = '';
    (d.times && d.times.length ? d.times : defaults(day).times).forEach(t => addTimeSlot(t));

    syncRepeat();
    syncUnitLabels();
    if (!dialog.open) dialog.showModal();
    $('.sheet-body', dialog).scrollTop = 0;
    if (!ev && !(preset && preset.title)) $('#fTitle').focus();
    registerHot();
  }

  function closeEditor() {
    if (dialog.open) dialog.close();
    editingId = null;
    registerHot();
  }

  function draftFromForm() {
    return {
      title: $('#fTitle').value,
      note: $('#fNote').value,
      repeat: form.elements.repeat.value || 'once',
      date: $('#fDate').value,
      days: $$('input[name="days"]:checked', form).map(c => +c.value),
      dom: +$('#fDom').value || 1,
      day: +$('#fYDay').value || 1,
      month: +$('#fYMonth').value || 0,
      every: +$('#fEvery').value || 1,
      unit: $('#fUnit').value,
      start: $('#fStart').value,
      times: $$('#times input').map(i => i.value).filter(Boolean),
      lead: +$('#fLead').value || 0,
    };
  }

  function readForm() {
    const title = $('#fTitle').value.trim();
    if (!title) return { error: 'Напишите, о чём напомнить.', focus: '#fTitle' };
    const repeat = form.elements.repeat.value || 'once';
    const data = { title, note: $('#fNote').value.trim(), repeat, lead: parseInt($('#fLead').value, 10) || 0 };

    if (repeat !== 'interval') {
      const times = $$('#times input').map(i => i.value).filter(v => S.parseTime(v));
      if (!times.length) return { error: 'Укажите время.', focus: '#times input' };
      data.times = Array.from(new Set(times)).sort();
    }
    switch (repeat) {
      case 'once': {
        const date = $('#fDate').value;
        if (!S.parseDate(date)) return { error: 'Выберите дату.', focus: '#fDate' };
        data.date = date;
        if (!S.nextOcc(data, new Date())) return { error: 'Это время уже прошло. Выберите время позже.', focus: '#fDate' };
        break;
      }
      case 'weekly': {
        const days = $$('input[name="days"]:checked', form).map(c => +c.value);
        if (!days.length) return { error: 'Отметьте хотя бы один день недели.', focus: '#dayBlocks input' };
        data.days = days.sort();
        break;
      }
      case 'monthly':
        data.dom = parseInt($('#fDom').value, 10) || 1;
        break;
      case 'yearly':
        data.day = parseInt($('#fYDay').value, 10) || 1;
        data.month = parseInt($('#fYMonth').value, 10) || 0;
        break;
      case 'interval': {
        const every = parseInt($('#fEvery').value, 10);
        if (!every || every < 1) return { error: 'Интервал должен быть не меньше 1.', focus: '#fEvery' };
        const start = $('#fStart').value;
        if (!S.parseDateTime(start)) return { error: 'Укажите, с какого момента начинать.', focus: '#fStart' };
        data.every = every;
        data.unit = $('#fUnit').value;
        data.start = start;
        break;
      }
    }
    return { data };
  }

  const SCHEDULE_KEYS = ['repeat', 'times', 'date', 'days', 'dom', 'day', 'month', 'every', 'unit', 'start', 'lead'];
  function scheduleSig(ev) { return JSON.stringify(SCHEDULE_KEYS.map(k => (ev[k] === undefined ? null : ev[k]))); }

  function onSubmit(e) {
    e.preventDefault();
    const res = readForm();
    if (res.error) {
      $('#formError').textContent = res.error;
      const f = $(res.focus, form);
      if (f) f.focus();
      return;
    }
    events = readEvents();
    const now = Date.now();
    const isNew = !editingId;
    const clean = {};
    SCHEDULE_KEYS.concat(['title', 'note']).forEach(k => { if (res.data[k] !== undefined) clean[k] = res.data[k]; });

    if (!isNew) {
      const idx = events.findIndex(x => x.id === editingId);
      if (idx >= 0) {
        const old = events[idx];
        const changed = scheduleSig(old) !== scheduleSig(clean);
        events[idx] = Object.assign({
          id: old.id, created: old.created,
          enabled: changed ? true : old.enabled,
          since: changed ? now : old.since,
          lastOcc: changed ? null : old.lastOcc,
        }, clean);
      }
    } else {
      events.push(Object.assign({ id: newId(), created: now, since: now, lastOcc: null, enabled: true }, clean));
    }
    saveEvents();
    closeEditor();
    render();
    toast(isNew ? 'Напоминание сохранено' : 'Изменения сохранены');
    unlockAudio();
    runTick();
  }

  async function onDelete() {
    const id = editingId;
    const ev = events.find(x => x.id === id);
    if (!ev) return closeEditor();
    if (!(await askConfirm('Удалить напоминание «' + ev.title + '»?', 'Удалить'))) return;
    events = readEvents().filter(x => x.id !== id);
    saveEvents();
    closeEditor();
    render();
    toast('Напоминание удалено');
  }

  /* ---------- Редактор заметки ---------- */

  const noteDlg = $('#noteEditor');

  function syncPin() {
    $('#notePin').setAttribute('aria-pressed', String(noteState.pinned));
    $('#notePin').setAttribute('aria-label', noteState.pinned ? 'Открепить заметку' : 'Закрепить заметку');
  }

  function updateStamp() {
    const n = notes.find(x => x.id === noteState.id);
    $('#nStamp').textContent = n ? 'Изменено: ' + noteDate(n.updated).toLowerCase() : '';
  }

  function openNote(id) {
    notes = readNotes();
    const n = id ? notes.find(x => x.id === id) : null;
    noteState = { id: n ? n.id : null, pinned: n ? !!n.pinned : false };
    $('#nTitle').value = n ? n.title || '' : '';
    $('#nText').value = n ? n.text || '' : '';
    syncPin();
    updateStamp();
    noteDlg.showModal();
    if (!n) $('#nTitle').focus();
    else $('#noteDone').focus();
  }

  function saveNoteNow() {
    const title = $('#nTitle').value.trim();
    const text = $('#nText').value;
    const empty = !title && !text.trim();
    notes = readNotes();
    const now = Date.now();
    let n = noteState.id ? notes.find(x => x.id === noteState.id) : null;
    if (!n) {
      if (empty) return;
      n = { id: noteState.id || newId(), title, text, pinned: noteState.pinned, created: now, updated: now };
      notes.unshift(n);
      noteState.id = n.id;
    } else if (n.title !== title || n.text !== text || !!n.pinned !== noteState.pinned) {
      n.title = title;
      n.text = text;
      n.pinned = noteState.pinned;
      n.updated = now;
    } else {
      return;
    }
    saveNotes();
    updateStamp();
    renderNotes();
  }

  function scheduleNoteSave() {
    clearTimeout(noteTimer);
    noteTimer = setTimeout(saveNoteNow, 400);
  }

  function closeNote() {
    clearTimeout(noteTimer);
    saveNoteNow();
    const n = notes.find(x => x.id === noteState.id);
    if (n && !(n.title || '').trim() && !(n.text || '').trim()) {
      notes = notes.filter(x => x.id !== n.id);
      saveNotes();
    }
    noteState = { id: null, pinned: false };
    if (noteDlg.open) noteDlg.close();
    renderNotes();
  }

  async function deleteNote() {
    clearTimeout(noteTimer);
    if (!noteState.id) {
      $('#nTitle').value = '';
      $('#nText').value = '';
      return closeNote();
    }
    if (!(await askConfirm('Удалить эту заметку?', 'Удалить'))) return;
    notes = readNotes().filter(x => x.id !== noteState.id);
    saveNotes();
    noteState = { id: null, pinned: false };
    if (noteDlg.open) noteDlg.close();
    renderNotes();
    toast('Заметка удалена');
  }

  function remindFromNote() {
    const title = $('#nTitle').value.trim();
    const text = $('#nText').value.trim();
    if (!title && !text) {
      toast('Сначала напишите что-нибудь в заметке');
      return;
    }
    const firstLine = (text.split('\n').find(l => l.trim()) || '').trim();
    closeNote();
    openEditor(null, { title: (title || firstLine).slice(0, 120), note: text.slice(0, 500) });
  }

  /* ---------- Резервная копия ---------- */

  function backupPayload() {
    return { app: 'napominalka', version: 2, exported: new Date().toISOString(), events: readEvents(), notes: readNotes() };
  }

  function exportFile() {
    const blob = new Blob([JSON.stringify(backupPayload(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'napominalka-' + dateStr(new Date()) + '.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    if (inFrame) toast('Если файл не скачался, нажмите «Скопировать текст»');
  }

  async function copyBackup() {
    const text = JSON.stringify(backupPayload());
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      ta.remove();
    }
    toast(ok ? 'Скопировано. На другом устройстве нажмите «Вставить текст».' : 'Не получилось скопировать. Используйте «Скачать файл».');
  }

  async function applyBackup(rawText) {
    let parsed;
    try { parsed = JSON.parse(rawText); } catch (e) { parsed = null; }
    const evList = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.events) ? parsed.events : null;
    const noteList = parsed && Array.isArray(parsed.notes) ? parsed.notes : [];
    if (!evList) {
      toast('Не получилось прочитать копию. Нужен текст или файл из этого приложения.');
      return false;
    }
    const now = Date.now();
    const evs = evList.filter(e => e && typeof e.title === 'string' && e.repeat).map(e => Object.assign({}, e, {
      id: e.id || newId(), since: now, lastOcc: null, enabled: e.enabled !== false,
    }));
    const nts = noteList.filter(n => n && (typeof n.title === 'string' || typeof n.text === 'string')).map(n => Object.assign({
      title: '', text: '', pinned: false, created: now, updated: now,
    }, n, { id: n.id || newId() }));
    if (!evs.length && !nts.length) {
      toast('В копии нет напоминаний и заметок');
      return false;
    }
    const msg = 'Заменить текущие данные копией? В ней напоминаний: ' + evs.length + ', заметок: ' + nts.length + '.';
    if (!(await askConfirm(msg, 'Заменить'))) return false;
    events = evs;
    notes = nts;
    saveEvents();
    saveNotes();
    render();
    toast('Копия восстановлена');
    return true;
  }

  /* ---------- Сохранение состояния при обновлении предпросмотра ---------- */

  function registerHot() {
    const hot = window.claude && window.claude.hot;
    if (!hot || !hot.snapshot) return;
    try {
      hot.snapshot(() => ({
        tab, view, sel: dateStr(selected),
        editor: dialog.open ? { id: editingId, draft: draftFromForm() } : null,
      }));
    } catch (e) { /* не важно */ }
  }

  /* ---------- События ---------- */

  function bind() {
    $('#fab').addEventListener('click', () => {
      unlockAudio();
      if (tab === 'notes') openNote(null);
      else openEditor(null, null, view === 'days' ? selected : null);
    });

    $$('.tabbar [data-tab]').forEach(b => b.addEventListener('click', () => { setTab(b.getAttribute('data-tab')); registerHot(); }));
    $$('.segmented [data-view]').forEach(b => b.addEventListener('click', () => { setView(b.getAttribute('data-view')); registerHot(); }));

    document.addEventListener('click', e => {
      const t = e.target;
      const edit = t.closest('[data-edit]');
      if (edit) {
        const ev = events.find(x => x.id === edit.getAttribute('data-edit'));
        if (ev) openEditor(ev);
        return;
      }
      const day = t.closest('[data-date]');
      if (day) {
        const p = S.parseDate(day.getAttribute('data-date'));
        if (p) selectDay(new Date(p[0], p[1], p[2]));
        registerHot();
        return;
      }
      const noteBtn = t.closest('[data-note]');
      if (noteBtn) { openNote(noteBtn.getAttribute('data-note')); return; }
      if (t.closest('[data-add-day]')) { openEditor(null, null, view === 'days' ? selected : null); return; }
      if (t.closest('[data-perm]')) { askPermission(); return; }
      const go = t.closest('[data-goto]');
      if (go) {
        setTab(go.getAttribute('data-goto'));
        const help = $('#serverHelp');
        if (help && !settings.server) help.open = true;
        const input = $('#serverUrl');
        if (input) input.scrollIntoView({ block: 'center' });
        return;
      }
      if (t.closest('[data-dismiss]')) {
        bannerDismissed = true;
        try { sessionStorage.setItem('napominalka:banner', '1'); } catch (err) { /* ничего */ }
        renderBanner();
      }
    });

    $('#prevWeek').addEventListener('click', () => { selectDay(addDays(selected, -7)); registerHot(); });
    $('#nextWeek').addEventListener('click', () => { selectDay(addDays(selected, 7)); registerHot(); });
    $('#todayBtn').addEventListener('click', () => { selectDay(new Date()); registerHot(); });

    // Смахивание недели влево и вправо
    let touchX = null, touchY = null;
    const strip = $('#weekDays');
    strip.addEventListener('touchstart', e => { touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; }, { passive: true });
    strip.addEventListener('touchend', e => {
      if (touchX === null) return;
      const dx = e.changedTouches[0].clientX - touchX;
      const dy = e.changedTouches[0].clientY - touchY;
      touchX = null;
      if (Math.abs(dx) > 50 && Math.abs(dy) < 40) selectDay(addDays(selected, dx < 0 ? 7 : -7));
    });

    $('#allList').addEventListener('change', e => {
      const t = e.target.closest('[data-toggle]');
      if (!t) return;
      events = readEvents();
      const ev = events.find(x => x.id === t.getAttribute('data-toggle'));
      if (!ev) return;
      ev.enabled = t.checked;
      if (t.checked) ev.since = Date.now(); // не догонять то, что было, пока напоминание было выключено
      saveEvents();
      render();
    });

    $('#clearPast').addEventListener('click', async () => {
      const now = new Date();
      const past = events.filter(ev => !S.nextOcc(ev, now));
      if (!past.length) return;
      if (!(await askConfirm('Удалить прошедшие напоминания (' + past.length + ')?', 'Удалить'))) return;
      events = readEvents().filter(ev => S.nextOcc(ev, now));
      saveEvents();
      render();
    });

    // Форма напоминания
    form.addEventListener('submit', onSubmit);
    form.addEventListener('change', e => { if (e.target.name === 'repeat') syncRepeat(); registerHot(); });
    form.addEventListener('input', registerHot);
    $('#fEvery').addEventListener('input', syncUnitLabels);
    $('#addTime').addEventListener('click', () => {
      const last = $$('#times input').map(i => i.value).filter(Boolean).pop();
      let next = '';
      if (last) {
        const [h, m] = S.parseTime(last);
        next = S.pad((h + 1) % 24) + ':' + S.pad(m);
      }
      $('input', addTimeSlot(next)).focus();
    });
    $$('.quick [data-days]').forEach(b => b.addEventListener('click', () => {
      const set = b.getAttribute('data-days').split(',').map(Number);
      $$('input[name="days"]', form).forEach(c => { c.checked = set.includes(+c.value); });
    }));
    $$('[data-close]', form).forEach(b => b.addEventListener('click', closeEditor));
    $('#delBtn').addEventListener('click', onDelete);
    dialog.addEventListener('close', () => { editingId = null; });

    // Заметки
    $('#noteSearch').addEventListener('input', e => { noteQuery = e.target.value; renderNotes(); });
    $('#notesEmptyBtn').addEventListener('click', () => openNote(null));
    $('#nTitle').addEventListener('input', scheduleNoteSave);
    $('#nText').addEventListener('input', scheduleNoteSave);
    $('#noteDone').addEventListener('click', closeNote);
    noteDlg.addEventListener('cancel', e => { e.preventDefault(); closeNote(); });
    $('#notePin').addEventListener('click', () => {
      noteState.pinned = !noteState.pinned;
      syncPin();
      saveNoteNow();
      toast(noteState.pinned ? 'Заметка закреплена сверху' : 'Заметка откреплена');
    });
    $('#noteRemind').addEventListener('click', remindFromNote);
    $('#noteDelete').addEventListener('click', deleteNote);

    // Настройки
    $('#palettes').addEventListener('change', e => {
      if (e.target.name !== 'palette') return;
      settings.palette = e.target.value;
      applyPalette(settings.palette);
      saveSettings();
    });
    $('#soundToggle').addEventListener('change', e => {
      settings.sound = e.target.checked;
      saveSettings();
      if (settings.sound) { unlockAudio(); chime(); }
    });
    $('#permAction').addEventListener('click', askPermission);
    $('#pushConnect').addEventListener('click', connectPush);
    $('#pushDisconnect').addEventListener('click', disconnectPush);
    $('#testServerNow').addEventListener('click', () => testServer(0));
    $('#testServerLater').addEventListener('click', () => testServer(60));
    $('#serverUrl').addEventListener('change', e => {
      const url = normalizeUrl(e.target.value);
      if (url && url !== settings.server) {
        settings.server = url;
        saveSettings();
        e.target.value = url;
      }
    });
    $('#testBtn').addEventListener('click', async () => {
      unlockAudio();
      if (permission() === 'default') await askPermission();
      toast('Проверка придёт через 5 секунд. Можно свернуть приложение.');
      setTimeout(() => {
        const body = 'Так будут выглядеть напоминания.';
        systemNotify('Проверка уведомлений', {
          body, tag: 'napominalka-test', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { url: location.href },
        });
        showAlert('Проверка уведомлений', body);
        chime();
        flashTitle('Проверка уведомлений');
      }, 5000);
    });
    $('#installBtn').addEventListener('click', async () => {
      if (!installPrompt) return;
      installPrompt.prompt();
      try { await installPrompt.userChoice; } catch (e) { /* передумали */ }
      installPrompt = null;
      renderSettings();
    });
    $('#exportBtn').addEventListener('click', exportFile);
    $('#copyBtn').addEventListener('click', copyBackup);
    $('#importBtn').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => applyBackup(String(reader.result));
      reader.readAsText(f);
    });
    $('#pasteBtn').addEventListener('click', () => {
      $('#pasteText').value = '';
      $('#pasteDlg').showModal();
      $('#pasteText').focus();
    });
    $('#pasteNo').addEventListener('click', () => $('#pasteDlg').close());
    $('#pasteYes').addEventListener('click', async () => {
      const text = $('#pasteText').value.trim();
      if (!text) { $('#pasteText').focus(); return; }
      $('#pasteDlg').close();
      await applyBackup(text);
    });

    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      installPrompt = e;
      renderSettings();
    });
    window.addEventListener('appinstalled', () => { installPrompt = null; renderSettings(); });

    // Браузер не даёт включить звук без действия пользователя: разблокируем по первому касанию
    document.addEventListener('pointerdown', unlockAudio, { passive: true });
    document.addEventListener('keydown', unlockAudio);

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        stopFlash();
        runTick();
        render();
        // Раз в 10 минут обновляем данные на сервере, когда приложение открывают
        if (settings.pushOn && Date.now() - (settings.lastSync || 0) > 10 * 60000) queueSync();
      }
    });
    window.addEventListener('focus', () => { stopFlash(); runTick(); });
    window.addEventListener('storage', e => {
      if (e.key === KEYS.events) { events = readEvents(); render(); }
      if (e.key === KEYS.notes) { notes = readNotes(); renderNotes(); }
    });
    window.addEventListener('hashchange', () => routeHash());
  }

  function routeHash() {
    const h = (location.hash || '').replace('#', '');
    if (h === 'new-note') { setTab('notes'); openNote(null); return; }
    if (h === 'new-reminder') { setTab('rem'); openEditor(null); return; }
    setTab(TABS.includes(h) ? h : 'rem');
  }

  function registerSW() {
    if (inFrame || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('sw.js').then(reg => { swReg = reg; }).catch(() => { /* например, при открытии файла с диска */ });
  }

  function start(hotData) {
    load();
    applyPalette(settings.palette);
    buildFormOptions();
    bind();
    registerSW();
    setView('days');
    routeHash();
    render();

    // Возвращаем вкладку и недописанное напоминание после обновления предпросмотра
    if (hotData && typeof hotData === 'object') {
      if (TABS.includes(hotData.tab)) setTab(hotData.tab);
      if (hotData.view) setView(hotData.view);
      const p = S.parseDate(hotData.sel);
      if (p) selectDay(new Date(p[0], p[1], p[2]));
      if (hotData.editor && hotData.editor.draft) {
        const ev = events.find(x => x.id === hotData.editor.id) || null;
        openEditor(ev, hotData.editor.draft);
      }
    }
    registerHot();

    if (settings.pushOn && pushCapable() && serverBase()) {
      setPush('busy', 'Проверяю связь с сервером…');
      syncServer().catch(e => setPush('error', 'Нет связи с сервером: ' + e.message + '.'));
    }

    runTick();
    setInterval(runTick, TICK_MS);
    setInterval(() => {
      if (!document.hidden && !dialog.open && !noteDlg.open) {
        renderNextLine();
        renderWeek();
        renderAgenda();
        renderAll();
      }
    }, 30000);
  }

  const hot = window.claude && window.claude.hot;
  if (hot && hot.ready) hot.ready(start);
  else start((hot && hot.data) || {});
})();
