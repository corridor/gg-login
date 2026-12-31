// All the window can do: get the state, and ask for one of the actions in main.js.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gg', {
  onState: (show) => ipcRenderer.on('state', (_, state) => show(state)),
  do: (type, more) => ipcRenderer.send('do', type, more),
});
