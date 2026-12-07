import { categoryCodeOf, categoryIndex, categoryLookup, featureColor, normalizeFeatureValue } from './color-helper';
import { getCategoricalColors, getColorScaleById } from '../interfaces/color-scale';

describe('normalizeFeatureValue', () => {
  const CATEGORICAL = { feat1: 'categorical' };

  // [test name, value, featureId, featureTypes, featureMaxValues, expected]
  const cases: [string, number, string, Record<string, string>, Record<string, number>, number][] = [
    ['should return raw value for non-categorical features', 0.75, 'feat1', { feat1: 'numeric' }, {}, 0.75],
    ['should normalize categorical features by max value', 3, 'feat1', CATEGORICAL, { feat1: 6 }, 0.5],
    ['should return raw value when categorical max is 0', 3, 'feat1', CATEGORICAL, { feat1: 0 }, 3],
    ['should return raw value when categorical max is undefined', 3, 'feat1', CATEGORICAL, {}, 3],
    ['should return raw value when feature type is missing', 0.5, 'unknown', {}, {}, 0.5],
    ['should handle value of 0 for categorical', 0, 'feat1', CATEGORICAL, { feat1: 10 }, 0],
    ['should handle max value equal to value', 5, 'feat1', CATEGORICAL, { feat1: 5 }, 1],
  ];

  it.each(cases)('%s', (_name, value, featureId, featureTypes, featureMaxValues, expected) => {
    expect(normalizeFeatureValue(value, featureId, featureTypes, featureMaxValues)).toBe(expected);
  });
});

describe('categoryIndex', () => {
  it.each([
    [0, 5, 0],
    [0.25, 5, 1],
    [1, 5, 4],
    [0.5, 2, 1],
    [1.2, 3, 2],
    [-0.1, 3, 0],
    [0.7, 1, 0],
  ])('maps value %s of %s categories to index %s', (value, count, expected) => {
    expect(categoryIndex(value, count)).toBe(expected);
  });
});

describe('categoryCodeOf', () => {
  const groups = [
    'Baby Foods',
    'Baked Products',
    'Beef Products',
    ...Array.from({ length: 22 }, (_, i) => `Group ${i + 3}`),
  ];
  const lookup = categoryLookup(groups);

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

describe('featureColor', () => {
  const palette = getColorScaleById(4);
  const colors = getCategoricalColors(palette);
  const info = {
    featureTypes: { cat: 'categorical', num: 'numeric' },
    featureMaxValues: { cat: 1 },
    featureCategoryLookups: { cat: categoryLookup(['a', 'b', 'c']) },
  };

  it('gives the categories of a categorical feature the first palette colors in order', () => {
    expect([0, 0.5, 1].map(v => featureColor(palette, v, 'cat', info))).toEqual(colors.slice(0, 3));
  });

  it('starts over when there are more categories than colors', () => {
    const names = Array.from({ length: colors.length + 2 }, (_, i) => `c${i}`);
    const many = { ...info, featureCategoryLookups: { cat: categoryLookup(names) } };
    expect(featureColor(palette, 1, 'cat', many)).toBe(colors[1]);
  });

  // Cylinders 3, 4, 5, 6, 8 normalise to 0, 0.2, 0.4, 0.6, 1, which decode as the
  // categories 0, 1, 2, 2, 4: 5 and 6 cylinders would share a color.
  it('takes the category from the original value, so unevenly spaced categories keep their own colors', () => {
    const cylinders = { ...info, featureCategoryLookups: { cat: categoryLookup(['3', '4', '5', '6', '8']) } };
    const normalised = [0, 0.2, 0.4, 0.6, 1];

    const actual = ['3', '4', '5', '6', '8'].map((v, i) => featureColor(palette, normalised[i], 'cat', cylinders, v));

    expect(actual).toEqual(colors.slice(0, 5));
  });

  it('uses the first color for a category it cannot tell', () => {
    expect(featureColor(palette, NaN, 'cat', info)).toBe(colors[0]);
  });

  it('maps numeric features through the scale', () => {
    expect(featureColor(palette, 0.99, 'num', info)).toBe(palette.scale(0.99));
  });

  it('interpolates categorical features under a numeric scale', () => {
    const numeric = getColorScaleById(2);
    expect(featureColor(numeric, 0.5, 'cat', info)).toBe(numeric.scale(0.5));
  });
});
