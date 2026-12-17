'use strict';

// Small bridge for the dashboard. The phone pages and output windows do not use
// this API.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('beamNative', {
  checkLocalNetwork: () => ipcRenderer.invoke('beam:check-local-network'),
  openLocalNetworkSettings: () => ipcRenderer.invoke('beam:open-local-network-settings'),
  restartServer: () => ipcRenderer.invoke('beam:restart-server'),
});
