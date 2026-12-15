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
  if (current < 0) {
    const lp = following && snap.lastPos ? `${snap.lastPos.act}-${snap.lastPos.index}` : null;
    const base = lp ? route.chapterForZone(lp, prog) : prog.pointer;
    current = route.nextAfter(base >= 0 ? base : prog.pointer, prog.entered);
  }
  const next = [];
  const projected = prog.entered.slice();
  let n = current;
  for (let k = 0; k < 3 && n >= 0; k++) {
    projected[n] = true; // pretend the chapters ahead get done in order
    n = route.nextAfter(n, projected);
    if (n >= 0) next.push(n);
  }
  return {
    current,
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
let clickThrough = false;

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
    sendState();
    tail = new Tail(settings.logPath, offset, (ev) => {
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

// ---------- window ----------
function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const b = settings.bounds || { width: 380, height: 520, x: workArea.x + workArea.width - 400, y: workArea.y + 80 };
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
    if (win.isVisible()) win.hide();
    else win.showInactive();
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
ipcMain.on('minimize', () => win && win.hide());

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
        try { console.log('[dom]', await win.webContents.executeJavaScript("window.__err || document.getElementById('guide').innerText.slice(0,800)")); } catch (e) { console.log('[dom-err]', e.message); }
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.POE2H_SCREENSHOT, img.toPNG());
        app.quit();
      }, 3000);
    }
  });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (tail) tail.stop();
  });
  app.on('window-all-closed', () => app.quit());
}
