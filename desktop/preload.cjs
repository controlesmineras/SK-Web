const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('skDesktop',Object.freeze({
  bootstrap:()=>ipcRenderer.invoke('sk:bootstrap'),
  connect:credentials=>ipcRenderer.invoke('sk:connect',credentials),
  disconnect:()=>ipcRenderer.invoke('sk:disconnect'),
  refresh:()=>ipcRenderer.invoke('sk:refresh'),
  openSnapshot:()=>ipcRenderer.invoke('sk:open-snapshot'),
  saveSnapshot:()=>ipcRenderer.invoke('sk:save-snapshot'),
  openHistory:()=>ipcRenderer.invoke('sk:open-history'),
  queryHistory:filters=>ipcRenderer.invoke('sk:query-history',filters),
  prepareImport:()=>ipcRenderer.invoke('sk:prepare-import'),
  saveImport:()=>ipcRenderer.invoke('sk:save-import'),
  saveImportTemplate:()=>ipcRenderer.invoke('sk:save-import-template'),
  exportInventory:()=>ipcRenderer.invoke('sk:export-inventory'),
  exportHistory:filters=>ipcRenderer.invoke('sk:export-history',filters),
  openAdmin:()=>ipcRenderer.invoke('sk:open-admin')
}));
