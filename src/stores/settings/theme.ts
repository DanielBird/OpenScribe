// The theme on the page (Phase 52): at the start, and whenever the preference changes (settings.ts).
import { savedTheme, type Theme } from './prefs';

/** Shows `theme`. Light is the page without an attribute (tokens.css). */
export function applyTheme(theme: Theme): void {
  const { dataset } = document.documentElement;
  if (theme === 'light') delete dataset.theme;
  else dataset.theme = theme;
}

/** Shows the saved theme. `main.ts` calls it before anything else, so it must not create a store (DECISIONS.md D67). */
export function applySavedTheme(): void {
  applyTheme(savedTheme());
}
