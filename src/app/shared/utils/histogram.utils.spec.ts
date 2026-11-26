import {
  MAX_CATEGORY_BARS,
  binCategoryLabel,
  binOfValue,
  categoriesPerBar,
  categoryBarOf,
  categoryBars,
  categoryCodeOf,
  categoryLookup,
  countCategoryCodes,
} from './histogram.utils';

/** The first eight of the 25 food groups of the bundled nutrients dataset, in code order. */
const FOOD_GROUPS = [
  'Baby Foods',
  'Baked Products',
  'Beef Products',
  'Beverages',
  'Breakfast Cereals',
  'Cereal Grains and Pasta',
  'Dairy and Egg Products',
  'Ethnic Foods',
  ...Array.from({ length: 17 }, (_, i) => `Group ${i + 8}`),
];

describe('binOfValue', () => {
  it('uses half-open bins like numpy: a value on an edge belongs to the upper bin', () => {
    expect(binOfValue(0, 20)).toBe(0);
    expect(binOfValue(0.05, 20)).toBe(1);
    expect(binOfValue(0.25, 20)).toBe(5);
    expect(binOfValue(0.75, 20)).toBe(15);
    expect(binOfValue(0.0499999, 20)).toBe(0);
  });

  it('counts 1 in the last bin and keeps values outside [0, 1] in the end bins', () => {
    expect(binOfValue(1, 20)).toBe(19);
    expect(binOfValue(1.2, 20)).toBe(19);
    expect(binOfValue(-0.1, 20)).toBe(0);
  });

  it('puts everything in bin 0 of a single-bin histogram', () => {
    expect(binOfValue(0.7, 1)).toBe(0);
  });
});

describe('categoryCodeOf', () => {
  const lookup = categoryLookup(FOOD_GROUPS);

  it('takes the place of the original value in the categories', () => {
    expect(categoryCodeOf('Baked Products', 1 / 24, lookup)).toBe(1);
  });

  // The CLI zeroes normalised values below 1e-3: with 7,637 categories, codes 1–7
  // arrive as 0 and would all be read as the first category.
  it('trusts the original value over a zeroed normalised value', () => {
    const names = Array.from({ length: 7637 }, (_, i) => `Food ${i}`);

    expect(categoryCodeOf('Food 5', 0, categoryLookup(names))).toBe(5);
  });

  // A numeric category column with uneven gaps: 1, 2 and 10 normalise to 0, 0.111 and 1,
  // which decode as codes 0, 0 and 2.
  it('trusts the original value over unevenly spaced numeric categories', () => {
    expect(categoryCodeOf('2', 1 / 9, categoryLookup(['1', '2', '10']))).toBe(1);
  });

  it('falls back to the normalised value without a known original value', () => {
    expect(categoryCodeOf(undefined, 6 / 24, lookup)).toBe(6);
    expect(categoryCodeOf('unknown', 1, lookup)).toBe(24);
    expect(categoryCodeOf(undefined, undefined, lookup)).toBeUndefined();
    expect(categoryCodeOf(undefined, NaN, lookup)).toBeUndefined();
  });
});

describe('countCategoryCodes', () => {
  it('counts the items of each code and ignores missing or unknown codes', () => {
    const counts = countCategoryCodes([0, 0, 1, 6, 24, undefined, 25, -1], 25);

    expect(counts.slice(0, 7)).toEqual([2, 1, 0, 0, 0, 0, 1]);
    expect(counts[24]).toBe(1);
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(5);
  });
});

describe('categoryBars', () => {
  // Regression (review of #105): nutrients "group" has 25 categories, but the CLI
  // stores 20 histogram bins; the bars followed those bins, so the first bar held
  // Baby Foods and Baked Products, and selecting it brought in Baked Products.
  it('gives every category its own bar', () => {
    const bars = categoryBars(
      FOOD_GROUPS.map((_, code) => code + 1),
      FOOD_GROUPS
    );

    expect(bars.length).toBe(25);
    expect(bars[0]).toEqual({ bin: 0, first: 0, last: 0, value: 1, label: 'Baby Foods' });
    expect(bars[1]).toEqual({ bin: 1, first: 1, last: 1, value: 2, label: 'Baked Products' });
    expect(bars[6].label).toBe('Dairy and Egg Products');
  });

  // nutrients "name" has 7,637 categories: one bar each would be far too narrow.
  it('puts consecutive categories on one bar above the maximum, each category on exactly one', () => {
    const categories = Array.from({ length: 7637 }, (_, i) => `Food ${String(i).padStart(4, '0')}`);

    const bars = categoryBars(new Array(7637).fill(1), categories);

    expect(bars.length).toBeLessThanOrEqual(MAX_CATEGORY_BARS);
    expect(bars[0]).toEqual({
      bin: 0,
      first: 0,
      last: 190,
      value: 191,
      label: 'Food 0000 … Food 0190 (191 categories)',
    });
    expect(bars.at(-1)?.last).toBe(7636);
    bars.slice(1).forEach((bar, i) => expect(bar.first).toBe(bars[i].last + 1));
    expect(bars.reduce((sum, bar) => sum + bar.value, 0)).toBe(7637);
  });
});

describe('categoryBarOf', () => {
  it('finds the bar that holds a category', () => {
    expect(categoryBarOf(0, 25)).toBe(0);
    expect(categoryBarOf(24, 25)).toBe(24);
    expect(categoriesPerBar(MAX_CATEGORY_BARS)).toBe(1);
    expect(categoriesPerBar(7637)).toBe(191);
    expect(categoryBarOf(190, 7637)).toBe(0);
    expect(categoryBarOf(191, 7637)).toBe(1);
  });
});

describe('binCategoryLabel', () => {
  it('lists a few categories and summarises many', () => {
    expect(binCategoryLabel(['a'])).toBe('a');
    expect(binCategoryLabel(['a', 'b', 'c'])).toBe('a, b, c');
    expect(binCategoryLabel(['Apple', 'b', 'c', 'Banana'])).toBe('Apple … Banana (4 categories)');
  });
});
