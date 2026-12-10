'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('memAPI', {
  onStats: (callback) => on('stats', callback),
  onMode: (callback) => on('mode', callback),
  onConfig: (callback) => on('config', callback),
  onIcons: (callback) => on('icons', callback),
  onAnim: (callback) => on('anim', callback),
  onI18n: (callback) => on('i18n', callback),
  animProgress: (seq, progress) => ipcRenderer.send('anim-progress', { seq, progress }),
  setMode: (mode, focus = true) => ipcRenderer.send('set-mode', mode, focus),
  collapse: () => ipcRenderer.send('set-mode', 'collapsed', false),
  dragStart: () => ipcRenderer.send('drag-start'),
  dragMove: (dx, dy) => ipcRenderer.send('drag-move', dx, dy),
  dragEnd: (dragged) => ipcRenderer.send('drag-end', Boolean(dragged)),
  getStats: () => ipcRenderer.invoke('get-stats'),
  getConfig: () => ipcRenderer.invoke('get-config'),
  getI18n: () => ipcRenderer.invoke('get-i18n'),
  setConfig: (key, value) => ipcRenderer.invoke('set-config', key, value),
  getAutostart: () => ipcRenderer.invoke('get-autostart'),
  setAutostart: (enabled) => ipcRenderer.invoke('set-autostart', Boolean(enabled)),
  killProcess: (key) => ipcRenderer.invoke('kill-process', key),
  cleanProcesses: () => ipcRenderer.invoke('clean-processes'),
  scanTmpfs: () => ipcRenderer.invoke('scan-tmpfs'),
  cleanTmpfs: () => ipcRenderer.invoke('clean-tmpfs'),
});
