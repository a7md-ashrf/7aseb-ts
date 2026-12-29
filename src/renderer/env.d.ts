/// <reference types="vite/client" />
import type { HasebBridge } from '@shared/ipc';

declare global {
  interface Window {
    haseb: HasebBridge;
  }
}

export {};
