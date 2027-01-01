// The theme on the page (Phase 52): at the start, and whenever the preference changes (settings.ts).
import { setWindowTheme } from '../../desktop/windowTheme';
import { savedTheme, type Theme } from './prefs';

/** Shows `theme`, in the desktop app's window too. Light is the page without an attribute (tokens.css). */
export function applyTheme(theme: Theme): void {
  const { dataset } = document.documentElement;
  if (theme === 'light') delete dataset.theme;
  else dataset.theme = theme;
  // Light as well: after F5 the window still has the theme from before.
  if (__DESKTOP__) setWindowTheme(theme);
}

/** Shows the saved theme. `main.ts` calls it before anything else, so it must not create a store (DECISIONS.md D67). */
export function applySavedTheme(): void {
  applyTheme(savedTheme());
}
