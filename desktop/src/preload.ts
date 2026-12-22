// 提供給網站的最小介面：讓網站知道自己在 Mac 版裡，並能請程式打開系統瀏覽器登入或系統權限設定。
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("interviewloopDesktop", {
  isDesktop: true,
  platform: process.platform,
  openLogin: () => ipcRenderer.invoke("open-login"),
  openPrivacySettings: (pane: "microphone" | "screen") => ipcRenderer.invoke("open-privacy-settings", pane),
});
