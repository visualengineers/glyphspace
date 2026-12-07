import { ColorScale, paletteColor } from '../interfaces/color-scale';

/**
 * Normalize a feature value for color mapping.
 * Categorical features are divided by their max value to map into [0,1].
 */
export function normalizeFeatureValue(
  value: number,
  featureId: string,
  featureTypes: Record<string, string>,
  featureMaxValues: Record<string, number>
): number {
  if (featureTypes[featureId] === 'categorical') {
    const maxValue = featureMaxValues[featureId];
    if (maxValue !== undefined && maxValue > 0) {
      return value / maxValue;
    }
  }
  return value;
}

/** What the color of a feature value depends on besides the color scale. */
export interface FeatureColorInfo {
  featureTypes: Record<string, string>;
  featureMaxValues: Record<string, number>;
  /** The code of each category name, for every feature that has categories (`categoryLookup`). */
  featureCategoryLookups: Record<string, ReadonlyMap<string, number>>;
}

/**
 * Index of the category of a glyph value. Glyph values are min-max normalized,
 * so the label-encoded codes 0..count-1 arrive as code / (count - 1).
 */
export function categoryIndex(value: number, categoryCount: number): number {
  if (categoryCount <= 1) return 0;
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * (categoryCount - 1));
}

/** The code (index) of each category name, to look up an item's original value. */
export function categoryLookup(categories: readonly string[]): Map<string, number> {
  return new Map(categories.map((name, code) => [name, code]));
}

/**
 * The category code of an item's value: the place of its original value in the
 * feature's categories, or, without a known original value, the code its
 * normalised value encodes (`categoryIndex`: code c of K arrives as c / (K − 1)).
 * The original value comes first because the normalised one can't always be
 * decoded: the CLI zeroes normalised values below 1e-3 (codes 1–7 of 7,637 arrive
 * as 0), and numeric categories with uneven gaps (1, 2, 10) aren't spaced c / (K − 1).
 * Undefined without either value.
 *
 * This is the one rule for an item's category: the glyph colors, the histogram
 * bars and the category filter all use it, so they always agree.
 */
export function categoryCodeOf(
  originalValue: string | undefined,
  normalisedValue: number | undefined,
  lookup: ReadonlyMap<string, number>
): number | undefined {
  if (originalValue !== undefined) {
    const code = lookup.get(originalValue);
    if (code !== undefined) return code;
  }
  if (typeof normalisedValue !== 'number' || Number.isNaN(normalisedValue) || lookup.size === 0) return undefined;
  return categoryIndex(normalisedValue, lookup.size);
}

/**
 * Color of a glyph's value of the color feature. Under a categorical palette
 * a feature with categories takes the palette colors in category order, so a
 * few categories get the first (most distinct) colors; the category is that of
 * the item's original value (`categoryCodeOf`), as in the histogram. Every other
 * value is normalized to [0,1] and mapped through the scale.
 */
export function featureColor(
  scale: ColorScale,
  value: number,
  featureId: string,
  info: FeatureColorInfo,
  originalValue?: string
): string {
  const lookup = info.featureCategoryLookups[featureId];
  if (scale.type === 'categorical' && lookup?.size) {
    return paletteColor(scale, categoryCodeOf(originalValue, value, lookup) ?? 0);
  }
  return scale.scale(normalizeFeatureValue(value, featureId, info.featureTypes, info.featureMaxValues));
}
