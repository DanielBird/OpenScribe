import { describe, expect, it } from 'vitest';
import { SPEAKER_COLOR_COUNT } from '../speakerColor';
import tokens from './tokens.css?raw';

type Theme = 'light' | 'dark';

function readColor(name: string, theme: Theme): string {
  const match = tokens.match(
    new RegExp(`--${name}:\\s*light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\);`, 'i'),
  );
  const color = match?.[theme === 'light' ? 1 : 2];
  if (!color) throw new Error(`Token --${name} is missing or not light-dark(#rrggbb, #rrggbb)`);
  return color;
}

/** The speaker colours are the same in both themes. */
function readSpeakerColor(number: number): string {
  const color = tokens.match(new RegExp(`--speaker-${number}:\\s*(#[0-9a-f]{6});`, 'i'))?.[1];
  if (!color) throw new Error(`Token --speaker-${number} is missing or not a #rrggbb colour`);
  return color;
}

// WCAG 2 relative luminance and contrast ratio.
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT_COLORS = [
  'color-text',
  'color-text-muted',
  'color-text-subtle',
  'color-accent',
  'color-danger',
  'color-warning',
  'color-success',
];

describe.each<Theme>(['light', 'dark'])('design tokens, %s theme', (theme) => {
  const ratio = (a: string, b: string) => contrast(readColor(a, theme), readColor(b, theme));

  it.each(TEXT_COLORS)('%s has >= 4.5:1 contrast on --color-bg', (name) => {
    expect(ratio(name, 'color-bg')).toBeGreaterThanOrEqual(4.5);
  });

  it('form control outlines have >= 3:1 contrast on --color-bg (WCAG 1.4.11)', () => {
    expect(ratio('color-border-strong', 'color-bg')).toBeGreaterThanOrEqual(3);
  });

  it.each(['color-accent', 'color-accent-hover', 'color-danger', 'color-danger-hover'])(
    '--color-on-accent text on %s has >= 4.5:1 contrast',
    (name) => {
      expect(ratio('color-on-accent', name)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('accent text on a hovered button has >= 4.5:1 contrast', () => {
    expect(ratio('color-accent', 'color-button-hover')).toBeGreaterThanOrEqual(4.5);
  });

  it('warning text on the warning background has >= 4.5:1 contrast', () => {
    expect(ratio('color-warning', 'color-warning-bg')).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['color-text', 'color-text-muted', 'color-accent', 'color-danger'])(
    '%s has >= 4.5:1 contrast on --color-raised',
    (name) => {
      expect(ratio(name, 'color-raised')).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(['color-text', 'color-text-muted'])(
    '%s has >= 4.5:1 contrast on --color-track',
    (name) => {
      expect(ratio(name, 'color-track')).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('placeholders have >= 4.5:1 contrast on --color-bg', () => {
    expect(ratio('color-placeholder', 'color-bg')).toBeGreaterThanOrEqual(4.5);
  });

  it('text on the search highlight has >= 4.5:1 contrast', () => {
    expect(ratio('color-text', 'color-highlight')).toBeGreaterThanOrEqual(4.5);
  });
});

// Not for light, where --color-text-subtle is 4.27:1 and --color-placeholder 4.33:1 on --color-surface, and several
// speaker colours are below 3:1.
describe('design tokens, only in the dark theme', () => {
  const surface = readColor('color-surface', 'dark');

  it.each([...TEXT_COLORS, 'color-placeholder'])(
    '%s has >= 4.5:1 contrast on --color-surface',
    (name) => {
      expect(contrast(readColor(name, 'dark'), surface)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(['color-bg', 'color-surface', 'color-track'])(
    '--color-raised is lighter than %s',
    (name) => {
      const [raised, behind] = [readColor('color-raised', 'dark'), readColor(name, 'dark')];
      expect(luminance(raised)).toBeGreaterThan(luminance(behind));
      expect(contrast(raised, behind)).toBeGreaterThanOrEqual(1.2);
    },
  );

  it('form control outlines have >= 3:1 contrast on --color-surface', () => {
    expect(contrast(readColor('color-border-strong', 'dark'), surface)).toBeGreaterThanOrEqual(3);
  });

  it.each(Array.from({ length: SPEAKER_COLOR_COUNT }, (_, i) => i + 1))(
    'speaker-%i has >= 3:1 contrast on --color-bg and --color-surface',
    (number) => {
      const color = readSpeakerColor(number);
      expect(contrast(color, readColor('color-bg', 'dark'))).toBeGreaterThanOrEqual(3);
      expect(contrast(color, surface)).toBeGreaterThanOrEqual(3);
    },
  );
});

it('each theme has its color-scheme, and the rules for copying and printing come after them', () => {
  const schemes = [...tokens.matchAll(/(:root\S*) \{\s*color-scheme: ([^;]+);/g)];
  expect(schemes.map(([, selector, scheme]) => [selector, scheme])).toEqual([
    [':root', 'light'],
    [":root[data-theme='dark']", 'dark'],
    [":root[data-theme='system']", 'light dark'],
    [':root[data-copying]', 'light'],
    [':root[data-theme]', 'light'],
  ]);
});
