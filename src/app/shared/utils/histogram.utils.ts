/**
 * Shared histogram utility functions.
 * Used by both the menubar histogram and wizard histogram components.
 */

import { categoryIndex } from '../helpers/color-helper';
import { StackedBin, Histogram } from '../types/histogram.types';

/**
 * Configuration for preparing stacked bins.
 */
export interface StackedBinConfig {
  gap?: number;
  minWidth?: number;
  availableWidth: number;
}

/**
 * Prepare stacked bins from histogram data (object format: {binIndex: count}).
 * Calculates x0/x1 positions for each bin based on proportional widths.
 *
 * @param histogramData - Histogram data in object format
 * @param config - Configuration for bin preparation
 * @returns Array of stacked bins with positions
 */
export function prepareStackedBinsFromObject(histogramData: Histogram, config: StackedBinConfig): StackedBin[] {
  const { gap = 1, minWidth = 6, availableWidth } = config;

  // Filter non-zero bins and sort
  const rawBins = Object.keys(histogramData)
    .map(k => ({ bin: +k, value: histogramData[k] }))
    .filter(d => d.value > 0)
    .sort((a, b) => a.bin - b.bin);

  return calculateStackedBinPositions(rawBins, availableWidth, gap, minWidth);
}

/**
 * Prepare stacked bins from histogram data (array format: counts[]).
 * Calculates x0/x1 positions for each bin based on proportional widths.
 *
 * @param counts - Array of bin counts
 * @param labels - Optional array of bin labels
 * @param config - Configuration for bin preparation
 * @returns Array of stacked bins with positions
 */
export function prepareStackedBinsFromArray(
  counts: number[],
  labels: string[] | undefined,
  config: StackedBinConfig
): StackedBin[] {
  const { gap = 1, minWidth = 3, availableWidth } = config;

  // Filter non-zero bins and sort
  const rawBins = counts
    .map((value, index) => ({
      bin: index,
      value,
      label: labels && labels[index] ? labels[index] : `Bin ${index}`,
    }))
    .filter(d => d.value > 0)
    .sort((a, b) => a.bin - b.bin);

  return calculateStackedBinPositions(rawBins, availableWidth, gap, minWidth);
}

/**
 * Calculate x0/x1 positions for stacked bins based on proportional widths.
 *
 * @param rawBins - Array of raw bins with bin index and value
 * @param availableWidth - Total available width
 * @param gap - Gap between bins
 * @param minWidth - Minimum width for each bin
 * @returns Array of stacked bins with x0/x1 positions
 */
function calculateStackedBinPositions<T extends { bin: number; value: number }>(
  rawBins: T[],
  availableWidth: number,
  gap: number,
  minWidth: number
): (T & { x0: number; x1: number })[] {
  const nBars = rawBins.length;
  if (nBars === 0) return [];

  const totalValue = rawBins.reduce((sum, d) => sum + d.value, 0);
  const totalGapWidth = gap * (nBars - 1);
  const effectiveWidth = availableWidth - totalGapWidth;

  // First pass: proportional widths
  let widths = rawBins.map(d => Math.max((d.value / totalValue) * effectiveWidth, minWidth));

  // Adjust widths if sum exceeds availableWidth
  const totalWidth = widths.reduce((sum, w) => sum + w, 0);
  if (totalWidth > effectiveWidth) {
    const scaleDown = effectiveWidth / totalWidth;
    widths = widths.map(w => w * scaleDown);
  }

  // Build x0/x1 cumulatively
  let cursor = 0;
  return rawBins.map((d, i) => {
    const x0 = cursor;
    const x1 = x0 + widths[i];
    cursor = x1 + gap;
    return {
      ...d,
      x0,
      x1,
    };
  });
}

/**
 * Rebin histogram data to a target number of bins.
 * Useful for reducing the number of bins in numeric histograms.
 *
 * @param originalCounts - Original array of bin counts
 * @param targetBins - Target number of bins
 * @returns Rebinned counts array
 */
export function rebinHistogramData(originalCounts: number[], targetBins: number): number[] {
  const originalBins = originalCounts.length;
  if (originalBins <= targetBins) {
    return originalCounts;
  }

  const newCounts: number[] = new Array(targetBins).fill(0);
  const binSize = originalBins / targetBins;

  for (let i = 0; i < originalBins; i++) {
    const targetBin = Math.floor(i / binSize);
    if (targetBin < targetBins) {
      newCounts[targetBin] += originalCounts[i];
    }
  }

  return newCounts;
}

// Epoch range heuristic: 1970-01-01 to 2100-01-01 in seconds
const EPOCH_MIN = 0;
const EPOCH_MAX = 4_102_444_800;

function isEpochSeconds(value: number): boolean {
  return value > EPOCH_MIN && value < EPOCH_MAX;
}

function formatEpochDate(epochSeconds: number): string {
  const date = new Date(epochSeconds * 1000);
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function formatCompact(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 10_000) {
    return value.toString();
  }
  if (Math.abs(value) >= 1000) {
    return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
  }
  return value.toFixed(2);
}

/**
 * Format a numeric histogram bin tooltip from feature min/max.
 * Computes evenly-spaced bin edges and formats based on data type.
 *
 * @param bin - Bin index
 * @param totalBins - Total number of bins
 * @param featureMin - Minimum feature value
 * @param featureMax - Maximum feature value
 * @param dataType - Data type string (e.g. 'numeric', 'date', 'coordinate')
 * @returns Formatted tooltip string showing the bin's value range
 */
export function formatBinTooltip(
  bin: number,
  totalBins: number,
  featureMin: number,
  featureMax: number,
  dataType?: string
): string {
  const binWidth = (featureMax - featureMin) / totalBins;
  const start = featureMin + bin * binWidth;
  const end = featureMin + (bin + 1) * binWidth;

  if (dataType === 'date' && isEpochSeconds(start)) {
    return `${formatEpochDate(start)} – ${formatEpochDate(end)}`;
  }

  return `${formatCompact(start)} – ${formatCompact(end)}`;
}

/**
 * The bin (0 … binCount − 1) that counts a [0, 1]-normalised feature value, as
 * numpy's `histogram` assigns it: bin n holds the values in [n/N, (n+1)/N), and
 * the last bin also holds 1. The dataset meta's histograms are built that way
 * (the CLI and the wizard split the feature's range into N equal bins), so this
 * is the bar an item is counted in. Values outside [0, 1] go to the end bins.
 */
export function binOfValue(value: number, binCount: number): number {
  if (binCount <= 1) return 0;
  const width = 1 / binCount;
  let bin = Math.min(binCount - 1, Math.max(0, Math.floor(value * binCount)));
  // Compare with the edges as numpy computes them (n × width), not with value × N,
  // so values on an edge land in the same bin as in the histogram.
  if (bin > 0 && value < bin * width) bin--;
  else if (bin < binCount - 1 && value >= (bin + 1) * width) bin++;
  return bin;
}

/** Label of a bar from the names of the categories it holds: all of them, or the first and last of many. */
export function binCategoryLabel(names: readonly string[]): string {
  if (names.length <= 3) return names.join(', ');
  return `${names[0]} … ${names[names.length - 1]} (${names.length.toLocaleString('en-US')} categories)`;
}

/**
 * At most this many bars in a categorical histogram. The sidebar's histograms are
 * about 280 px wide, and a bar is at least 6 px wide plus a 1 px gap, so 40 bars
 * still fit side by side and can be hovered and clicked one by one.
 */
export const MAX_CATEGORY_BARS = 40;

/** A bar of a categorical histogram: the items of the consecutive category codes `first` … `last`. */
export interface CategoryBar {
  /** The bar's index, from 0. */
  bin: number;
  first: number;
  last: number;
  /** Number of items in these categories. */
  value: number;
  label: string;
}

/** How many consecutive categories share a bar: 1 up to `maxBars` categories, more above. */
export function categoriesPerBar(categoryCount: number, maxBars = MAX_CATEGORY_BARS): number {
  return categoryCount <= maxBars ? 1 : Math.ceil(categoryCount / maxBars);
}

/** The bar of a category code (see `categoryBars`). */
export function categoryBarOf(code: number, categoryCount: number, maxBars = MAX_CATEGORY_BARS): number {
  return Math.floor(code / categoriesPerBar(categoryCount, maxBars));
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

/** Items per category code; codes that are undefined or out of range count for no category. */
export function countCategoryCodes(codes: Iterable<number | undefined>, categoryCount: number): number[] {
  const counts = new Array<number>(categoryCount).fill(0);
  for (const code of codes) {
    if (code !== undefined && Number.isInteger(code) && code >= 0 && code < categoryCount) counts[code]++;
  }
  return counts;
}

/**
 * The bars of a categorical histogram, from the items' counts per category: one bar
 * per category, so a bar and its filter hold exactly one category. A feature with
 * more than `maxBars` categories gets bars of consecutive categories instead, each
 * labelled with the categories it holds.
 */
export function categoryBars(
  counts: readonly number[],
  categories: readonly string[],
  maxBars = MAX_CATEGORY_BARS
): CategoryBar[] {
  const size = categoriesPerBar(categories.length, maxBars);
  const bars: CategoryBar[] = [];
  for (let first = 0; first < categories.length; first += size) {
    const last = Math.min(categories.length, first + size) - 1;
    let value = 0;
    for (let code = first; code <= last; code++) value += counts[code] ?? 0;
    bars.push({ bin: bars.length, first, last, value, label: binCategoryLabel(categories.slice(first, last + 1)) });
  }
  return bars;
}
