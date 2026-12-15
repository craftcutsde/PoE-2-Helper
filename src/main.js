'use strict';

const { app, BrowserWindow, globalShortcut, ipcMain, dialog, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const { Campaign } = require('./campaign');
const { Tracker } = require('./tracker');
const { Route } = require('./route');
const { findLogFile, replay, Tail } = require('./logwatcher');

const campaignData = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'campaign-1.0.json'), 'utf8'));
const campaign = new Campaign(campaignData);
const routeData = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'route-1.0.json'), 'utf8'));
const route = new Route(routeData, campaign);
const remindersData = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'reminders.json'), 'utf8'));

// Route view for the renderer: where you are in the chapter list.
function routeView(snap) {
  const ch = snap && snap.character;
  if (!ch) return null;
  const prog = route.progress(ch.history);
  const following = !selectedChar || selectedChar === snap.activeName;
  const cz = following ? snap.currentZone : null;
  const zoneKey = cz && cz.pos ? `${cz.pos.act}-${cz.pos.index}` : null;
  let current = zoneKey ? route.chapterForZone(zoneKey, prog) : -1;
  let inZone = current >= 0;
  // A campaign zone without its own route chapter (side areas such as the
  // Trial of Chaos): show that zone, and the route continues afterwards.
  let sideZone = null;
  if (current < 0 && zoneKey) {
    sideZone = zoneKey;
    inZone = true;
  }
  let n;
  if (current < 0) {
    // Continue from the last zone that is part of the route (history).
    let base = -1;
    for (let h = ch.history.length - 1; h >= 0 && base < 0; h--) {
      if (ch.history[h] !== 'town') base = route.chapterForZone(ch.history[h], prog);
    }
    if (base < 0) base = prog.pointer;
    const after = route.nextAfter(base, prog.entered);
    if (!sideZone) current = after;
    n = sideZone ? base : current;
  } else {
    n = current;
  }
  const next = [];
  const projected = prog.entered.slice();
  for (let k = 0; k < 3 && n >= 0; k++) {
    projected[n] = true; // pretend the chapters ahead get done in order
    n = route.nextAfter(n, projected);
    if (n >= 0) next.push(n);
  }
  return {
    current,
    sideZone,
    inZone,
    next,
    entered: prog.entered,
    skipped: prog.skipped,
    missing: current >= 0 ? route.missingRequirements(current, prog.entered) : [],
  };
}

// ---------- persistence ----------
function storePath(name) {
  return path.join(app.getPath('userData'), name);
}
function load(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(storePath(name), 'utf8'));
  } catch (_) {
    return fallback;
  }
}
function save(name, value) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(storePath(name), JSON.stringify(value, null, 2));
  } catch (err) {
    console.error('save failed', name, err);
  }
}

let settings;
let progress; // { [charName]: { rewards: { [rewardId]: bool }, manualPos } }

// ---------- state ----------
let win = null;
let tracker = null;
let tail = null;
let status = { state: 'starting', message: '' };
let selectedChar = null; // null = follow active character
let activeReminder = null; // { id, text } shown until dismissed
let clickThrough = false;

// Warn when the game is newer than the route data (major.minor differs).
function versionWarning(snap) {
  const v = snap && snap.gameVersion;
  const ours = campaignData.meta.gameVersion;
  if (!v || !ours) return null;
  const mm = (x) => String(x).split('.').slice(0, 2).join('.');
  return mm(v) === mm(ours) ? null : `Spielversion ${v}, die Daten sind für ${ours}. Route und Belohnungen können abweichen.`;
}

function sendState() {
  if (!win || win.isDestroyed()) return;
  const snap = tracker ? tracker.snapshot(selectedChar) : null;
  const name = snap && snap.character ? snap.character.name : null;
  const rv = routeView(snap);
  if (snap && snap.character) delete snap.character.history; // large, renderer doesn't need it
  win.webContents.send('state', {
    status,
    snapshot: snap,
    route: rv,
    progress: name ? progress[name] || { rewards: {} } : { rewards: {} },
    selectedChar,
    clickThrough,
    logPath: settings.logPath,
    reminder: activeReminder,
    autoHide: settings.autoHide !== false,
    compact: !!settings.compact,
    versionWarning: versionWarning(snap),
    opacity: settings.opacity || 0.92,
  });
}

async function startLog() {
  if (tail) tail.stop();
  tail = null;
  tracker = new Tracker(campaign, { sinceDate: campaignData.meta.releaseDate });

  if (!settings.logPath || !fs.existsSync(settings.logPath)) {
    settings.logPath = findLogFile();
    save('settings.json', settings);
  }
  if (!settings.logPath) {
    status = { state: 'nolog', message: 'Client.txt nicht gefunden. Bitte manuell auswählen.' };
    sendState();
    return;
  }

  status = { state: 'loading', message: 'Lese bisherigen Fortschritt aus dem Log…' };
  sendState();
  try {
    const offset = await replay(settings.logPath, (ev) => tracker.handle(ev));
    tracker.flush();
    status = { state: 'live', message: '' };
    checkReminders(true);
    sendState();
    tail = new Tail(settings.logPath, offset, (ev) => {
      if (ev.type === 'focus') onGameFocus(ev.focused);
      if (ev.type === 'level' || ev.type === 'zone') setTimeout(checkReminders, 0);
      if (tracker.handle(ev)) {
        tracker.flush();
        sendState();
      }
    });
  } catch (err) {
    status = { state: 'error', message: `Log konnte nicht gelesen werden: ${err.message}` };
    sendState();
  }
}

// ---------- auto hide (game focus) ----------
// The game logs "[WINDOW] Gained focus" / "Lost focus". When you switch to
// another program, the overlay hides; when you come back, it shows again
// without taking the focus. Clicking the overlay itself does not hide it.
let manualHidden = false;
let autoHidden = false;
let focusTimer = null;

function onGameFocus(focused) {
  if (settings.autoHide === false || !win || win.isDestroyed()) return;
  clearTimeout(focusTimer);
  if (focused) {
    if (autoHidden && !manualHidden) win.showInactive();
    autoHidden = false;
    return;
  }
  focusTimer = setTimeout(() => {
    if (!win || win.isDestroyed() || win.isFocused() || tracker.focused !== false) return;
    if (win.isVisible()) {
      autoHidden = true;
      win.hide();
    }
  }, 700);
}

// ---------- reminders ----------
// Pop-up hints at a level or when entering a zone (data/reminders.json, can
// be extended in settings.json under "reminders"). Each fires once per
// character.
function checkReminders(initial) {
  const snap = tracker && tracker.snapshot();
  const ch = snap && snap.character;
  if (!ch) return;
  const p = (progress[ch.name] = progress[ch.name] || { rewards: {} });
  p.reminders = p.reminders || {};
  const all = [...remindersData, ...(settings.reminders || [])];
  const cz = snap.currentZone;
  let changed = false;
  for (const r of all) {
    const id = r.id || `${r.level || ''}|${r.zone || ''}`;
    if (p.reminders[id]) continue;
    const hit = (r.level && ch.level >= r.level) || (r.zone && cz && cz.name === r.zone);
    if (!hit) continue;
    p.reminders[id] = true;
    changed = true;
    // On start only mark what is already behind you, don't pop old ones.
    if (!initial) activeReminder = { id, text: r.text };
  }
  if (changed) {
    save('progress.json', progress);
    sendState();
  }
}

// ---------- window ----------
function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const b = settings.bounds || { width: 360, height: 600, x: workArea.x + workArea.width - 380, y: workArea.y + 80 };
  win = new BrowserWindow({
    ...b,
    minWidth: 260,
    minHeight: 160,
    frame: false,
    transparent: true,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    hasShadow: false,
    title: 'PoE2 Helper',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // 'screen-saver' level keeps it above borderless-fullscreen games.
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setOpacity(settings.opacity || 0.92);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  const saveBounds = () => {
    if (win && !win.isDestroyed()) {
      settings.bounds = win.getBounds();
      save('settings.json', settings);
    }
  };
  win.on('moved', saveBounds);
  win.on('resized', saveBounds);
  win.webContents.on('did-finish-load', sendState);
}

function setClickThrough(on) {
  clickThrough = on;
  if (win) win.setIgnoreMouseEvents(on, { forward: true });
  sendState();
}

function registerShortcuts() {
  const hk = settings.hotkeys;
  const reg = (acc, fn) => {
    try {
      if (!globalShortcut.register(acc, fn)) console.warn('Hotkey belegt:', acc);
    } catch (err) {
      console.warn('Hotkey ungültig:', acc, err.message);
    }
  };
  reg(hk.toggle, () => {
    if (!win) return;
    autoHidden = false;
    if (win.isVisible()) {
      manualHidden = true;
      win.hide();
    } else {
      manualHidden = false;
      win.showInactive();
    }
  });
  reg(hk.clickThrough, () => setClickThrough(!clickThrough));
  reg(hk.next, () => win && win.webContents.send('nav', 1));
  reg(hk.prev, () => win && win.webContents.send('nav', -1));
}

// ---------- IPC ----------
ipcMain.handle('get-campaign', () => campaignData);
ipcMain.handle('get-route', () => route.chapters);
ipcMain.on('request-state', () => sendState());
ipcMain.on('set-reward', (_e, { character, rewardId, done }) => {
  if (!character) return;
  progress[character] = progress[character] || { rewards: {} };
  progress[character].rewards[rewardId] = done;
  save('progress.json', progress);
  sendState();
});
ipcMain.on('reset-rewards', (_e, { character }) => {
  if (!character || !progress[character]) return;
  progress[character].rewards = {};
  save('progress.json', progress);
  sendState();
});
ipcMain.on('select-char', (_e, name) => {
  selectedChar = name || null;
  sendState();
});
ipcMain.on('choose-log', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Client.txt von Path of Exile 2 auswählen',
    filters: [{ name: 'Client.txt', extensions: ['txt'] }],
    properties: ['openFile'],
  });
  if (!res.canceled && res.filePaths[0]) {
    settings.logPath = res.filePaths[0];
    save('settings.json', settings);
    startLog();
  }
});
ipcMain.on('set-opacity', (_e, value) => {
  settings.opacity = Math.min(1, Math.max(0.3, Number(value) || 0.92));
  if (win) win.setOpacity(settings.opacity);
  save('settings.json', settings);
});
ipcMain.on('toggle-click-through', () => setClickThrough(!clickThrough));
ipcMain.on('quit', () => app.quit());
ipcMain.on('minimize', () => {
  manualHidden = true;
  if (win) win.hide();
});
ipcMain.on('dismiss-reminder', () => {
  activeReminder = null;
  sendState();
});
ipcMain.on('set-compact', (_e, on) => {
  settings.compact = !!on;
  save('settings.json', settings);
  sendState();
});
ipcMain.on('set-auto-hide', (_e, on) => {
  settings.autoHide = !!on;
  save('settings.json', settings);
  sendState();
});

// ---------- app ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => win && win.showInactive());
  app.whenReady().then(() => {
    settings = load('settings.json', {});
    settings.hotkeys = Object.assign(
      { toggle: 'Control+Alt+H', clickThrough: 'Control+Alt+L', next: 'Control+Alt+Right', prev: 'Control+Alt+Left' },
      settings.hotkeys || {}
    );
    progress = load('progress.json', {});
    createWindow();
    if (process.env.POE2H_SCREENSHOT) {
      win.webContents.on('console-message', (e, level, msg, line, src) => console.log('[renderer]', e.message || msg, e.lineNumber || line));
    }
    registerShortcuts();
    startLog();
    if (process.env.POE2H_SCREENSHOT) {
      // Development aid: capture the window once and exit.
      setTimeout(async () => {
        if (process.env.POE2H_EVAL) {
          await win.webContents.executeJavaScript(process.env.POE2H_EVAL);
          await new Promise((r) => setTimeout(r, 500));
        }
        try { console.log('[dom]', await win.webContents.executeJavaScript("window.__err || document.getElementById('guide').innerText.slice(0,800)")); } catch (e) { console.log('[dom-err]', e.message); }
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.POE2H_SCREENSHOT, img.toPNG());
        app.quit();
      }, Number(process.env.POE2H_SCREENSHOT_DELAY) || 3000);
    }
  });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (tail) tail.stop();
  });
  app.on('window-all-closed', () => app.quit());
}
