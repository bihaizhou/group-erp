import { resolveCanvasColor, resolveChartTokens } from '#lib/chart-tokens';

export interface QuietChartTones {
  blue: string;
  ink: string;
  slate: string;
  mist: string;
  refLine: string;
  textColor: string;
  mutedColor: string;
  borderColor: string;
  cardBg: string;
}

/**
 * Restrained monochrome + single muted steel-blue palette matching
 * `SalesPricePanel` (`usePriceColors`), synced live to light/dark themes.
 */
export function resolveQuietChartTones(): QuietChartTones {
  const tokens = resolveChartTokens();
  const mix = (a: string, b: string, pct: number) =>
    resolveCanvasColor(`color-mix(in srgb, ${a} ${pct}%, ${b})`, a);
  return {
    blue: mix(tokens.palette[0], tokens.mutedColor, 52),
    ink: mix(tokens.textColor, tokens.cardBg, 76),
    slate: mix(tokens.textColor, tokens.cardBg, 40),
    mist: mix(tokens.textColor, tokens.cardBg, 17),
    refLine: mix(tokens.mutedColor, tokens.cardBg, 75),
    textColor: tokens.textColor,
    mutedColor: tokens.mutedColor,
    borderColor: tokens.borderColor,
    cardBg: tokens.cardBg,
  };
}
