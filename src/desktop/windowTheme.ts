// Gives the desktop app's window the page's theme (src-tauri/src/window_theme.rs, Phase 52): its title bar, the colour
// behind the page, and `prefers-color-scheme`, which System follows.
import { invokeCommand } from './ipc';

/** As Rust names them. */
type WindowTheme = 'system' | 'light' | 'dark';

/** The latest choice that hasn't been sent. */
let waiting: WindowTheme | null = null;
let sending = false;

/**
 * Tells the window. Each command is a request of its own, and nothing promises that two arrive in order, so one is sent
 * at a time and the last choice wins. Never throws: a failure is logged, and the page keeps its theme.
 */
export function setWindowTheme(theme: WindowTheme): void {
  waiting = theme;
  if (!sending) void send();
}

async function send(): Promise<void> {
  sending = true;
  while (waiting) {
    const theme = waiting;
    waiting = null;
    try {
      await invokeCommand('set_window_theme', { theme });
    } catch (error) {
      console.error('DeScribe: the window’s theme could not be set', error);
    }
  }
  sending = false;
}
