import { useEffect, useState } from 'react';

let colorCanvasCtx: CanvasRenderingContext2D | null | undefined;

/**
 * Converts any browser-supported CSS color (including `oklch(...)` tokens)
 * into a Canvas-safe `rgb(...)` / `rgba(...)` string so ECharts gradients,
 * alpha blending, and hover highlight calculations render faithfully across
 * light and dark themes without hardcoded hex colors.
 */
export function resolveCanvasColor(cssColor: string, fallback: string): string {
  const trimmed = cssColor.trim();
  if (!trimmed) return fallback;
  if (typeof document === 'undefined') return trimmed;
  try {
    if (colorCanvasCtx === undefined) {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      colorCanvasCtx = canvas.getContext('2d', { willReadFrequently: true });
    }
    const ctx = colorCanvasCtx;
    if (!ctx) return trimmed;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = trimmed;
    ctx.fillRect(0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    if (!data || data.length < 4 || data[3] === 0) {
      return ctx.fillStyle || trimmed;
    }
    const alpha = Math.round((data[3] / 255) * 1000) / 1000;
    return alpha >= 0.999
      ? `rgb(${data[0]}, ${data[1]}, ${data[2]})`
      : `rgba(${data[0]}, ${data[1]}, ${data[2]}, ${alpha})`;
  } catch {
    return trimmed;
  }
}

export interface ChartTokens {
  palette: string[];
  textColor: string;
  mutedColor: string;
  borderColor: string;
  cardBg: string;
  popoverBg: string;
  popoverFg: string;
  isDark: boolean;
}

/**
 * Resolves live semantic chart palette and surface tokens from CSS custom
 * properties so ECharts visualizations follow light/dark mode automatically
 * without hardcoded hex colors.
 */
export function resolveChartTokens(): ChartTokens {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      palette: [
        'currentColor',
        'currentColor',
        'currentColor',
        'currentColor',
        'currentColor',
      ],
      textColor: 'currentColor',
      mutedColor: 'currentColor',
      borderColor: 'currentColor',
      cardBg: 'transparent',
      popoverBg: 'transparent',
      popoverFg: 'currentColor',
      isDark: false,
    };
  }
  const root = document.documentElement;
  const styles = window.getComputedStyle(root);
  const readVar = (name: string, fallback: string) =>
    resolveCanvasColor(
      styles.getPropertyValue(name).trim() || fallback,
      fallback,
    );
  const isDark =
    root.classList.contains('dark') ||
    root.getAttribute('data-theme') === 'dark';
  return {
    palette: [
      readVar('--chart-1', 'oklch(0.49 0.19 258)'),
      readVar('--chart-2', 'oklch(0.56 0.13 162)'),
      readVar('--chart-3', 'oklch(0.52 0.1 220)'),
      readVar('--chart-4', 'oklch(0.73 0.16 74)'),
      readVar('--chart-5', 'oklch(0.55 0.14 298)'),
    ],
    textColor: readVar('--foreground', 'currentColor'),
    mutedColor: readVar('--muted-foreground', 'currentColor'),
    borderColor: readVar('--border', 'currentColor'),
    cardBg: readVar('--card', 'transparent'),
    popoverBg: readVar('--popover', 'transparent'),
    popoverFg: readVar('--popover-foreground', 'currentColor'),
    isDark,
  };
}

/**
 * React hook that increments whenever the document theme (light/dark) changes
 * so memoized ECharts options re-resolve semantic CSS tokens live.
 */
export function useChartThemeVersion(): number {
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (
      typeof document === 'undefined' ||
      typeof MutationObserver === 'undefined'
    ) {
      return;
    }
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setVersion((v) => v + 1);
    });
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'style'],
    });
    return () => observer.disconnect();
  }, []);

  return version;
}
