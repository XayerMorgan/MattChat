const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("mattchatDesktop", {
  isElectron: true,
  platform: process.platform,
});
