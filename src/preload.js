'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('helper', {
  getCampaign: () => ipcRenderer.invoke('get-campaign'),
  getRoute: () => ipcRenderer.invoke('get-route'),
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
  requestState: () => ipcRenderer.send('request-state'),
  onNav: (cb) => ipcRenderer.on('nav', (_e, d) => cb(d)),
  setReward: (character, rewardId, done) => ipcRenderer.send('set-reward', { character, rewardId, done }),
  resetRewards: (character) => ipcRenderer.send('reset-rewards', { character }),
  selectChar: (name) => ipcRenderer.send('select-char', name),
  chooseLog: () => ipcRenderer.send('choose-log'),
  setOpacity: (v) => ipcRenderer.send('set-opacity', v),
  toggleClickThrough: () => ipcRenderer.send('toggle-click-through'),
  minimize: () => ipcRenderer.send('minimize'),
  dismissReminder: () => ipcRenderer.send('dismiss-reminder'),
  setAutoHide: (on) => ipcRenderer.send('set-auto-hide', on),
  setCompact: (on) => ipcRenderer.send('set-compact', on),
  quit: () => ipcRenderer.send('quit'),
});
