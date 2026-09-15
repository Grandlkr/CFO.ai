import { create } from 'zustand';

// Minimal shared in-app notification: any screen calls showToast(...) and
// the single <Toast /> mounted at the app root (app/_layout.tsx) renders it.
// Not a queue -- a second call while one is showing just replaces the text
// and restarts the auto-dismiss timer, which is the right behavior for the
// "report generated" style one-off confirmations this exists for.
interface ToastState {
  message: string | null;
  tone: 'default' | 'error';
  show: (message: string, tone?: 'default' | 'error') => void;
  hide: () => void;
}

export const useToastStore = create<ToastState>((set) => ({
  message: null,
  tone: 'default',
  show: (message, tone = 'default') => set({ message, tone }),
  hide: () => set({ message: null }),
}));
