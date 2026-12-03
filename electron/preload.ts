import { contextBridge } from "electron";

/**
 * Superfície mínima e somente leitura exposta ao renderer.
 * Nada de `fs`, `child_process`, `ipcRenderer` arbitrário ou Node no renderer.
 */
contextBridge.exposeInMainWorld(
  "nexoraDesktop",
  Object.freeze({
    isDesktop: true,
    platform: process.platform,
    versions: Object.freeze({
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    })
  })
);
