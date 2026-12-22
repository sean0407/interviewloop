"use client";
// 網站在 Mac 版程式裡執行時，程式會提供 window.interviewloopDesktop（見 desktop/src/preload.ts）。
import { useSyncExternalStore } from "react";

export type DesktopBridge = {
  isDesktop: true;
  platform: string;
  openLogin: () => Promise<void>;
  openPrivacySettings: (pane: "microphone" | "screen") => Promise<void>;
};

export function getDesktop(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { interviewloopDesktop?: DesktopBridge }).interviewloopDesktop ?? null;
}

const noop = () => () => {};
export function useDesktop(): DesktopBridge | null {
  return useSyncExternalStore(noop, getDesktop, () => null);
}
