import { GlyphObject } from '../../glyph/glyph-object';
import { CategoryFilter } from './category-filter';
import { FeatureFilter } from './feature-filter';

function item(id: string, value: number | undefined): GlyphObject {
  const glyph = new GlyphObject(id);
  glyph.features = { '1': value === undefined ? {} : { f: value } };
  return glyph;
}

describe('FeatureFilter', () => {
  // Regression: the filter used closed ranges [min, max], while numpy's bins are
  // half-open, so brushing bars 0–3 of wineqr "citric acid" kept 631 items where
  // those bars hold 606: every item on the upper edge of bar 3 came along.
  it('keeps exactly the items counted in the brushed bins', () => {
    const filter = new FeatureFilter('f');
    filter.setBinRange(0, 3, 20);

    expect(filter.inFilter(item('a', 0))).toBe(true);
    expect(filter.inFilter(item('b', 0.199))).toBe(true);
    expect(filter.inFilter(item('edge', 0.2))).toBe(false); // first value of bin 4
  });

  it('includes 1 in the last bin', () => {
    const filter = new FeatureFilter('f');
    filter.setBinRange(19, 19, 20);

    expect(filter.inFilter(item('max', 1))).toBe(true);
  });

  it('rejects items without a value, and is empty until a range is set', () => {
    const filter = new FeatureFilter('f');
    expect(filter.empty()).toBe(true);

    filter.setBinRange(0, 19, 20);
    expect(filter.inFilter(item('none', undefined))).toBe(false);

    filter.clear();
    expect(filter.empty()).toBe(true);
  });

  it('refuses bins outside the histogram', () => {
    const filter = new FeatureFilter('f');

    expect(() => filter.setBinRange(0, 20, 20)).toThrow(RangeError);
    expect(() => filter.setBinRange(5, 4, 20)).toThrow(RangeError);
  });
});

describe('CategoryFilter', () => {
  /** 25 categories, as the food groups of the bundled nutrients dataset. */
  const GROUPS = ['Baby Foods', 'Baked Products', ...Array.from({ length: 23 }, (_, i) => `Group ${i + 2}`)];

  /** An item with the original value `original` and the normalised value `value`. */
  function categoryItem(id: string, value: number, original?: string): GlyphObject {
    const glyph = item(id, value);
    if (original !== undefined) glyph.values = { f: original };
    return glyph;
  }

  // Regression (review of #105): nutrients "group" has 25 food groups, but the CLI
  // stored 20 histogram bins, so the first bar held Baby Foods and Baked Products,
  // and selecting Baby Foods kept the Baked Products items too.
  it('keeps exactly the items of the chosen categories', () => {
    const babyFoods = categoryItem('baby', 0, 'Baby Foods');
    const bakedProducts = categoryItem('baked', 1 / 24, 'Baked Products');
    const filter = new CategoryFilter('f');

    filter.setCategories([0], GROUPS);

    expect(filter.inFilter(babyFoods)).toBe(true);
    expect(filter.inFilter(bakedProducts)).toBe(false);
  });

  // The CLI zeroes normalised values below 1e-3, so the normalised value can't tell
  // these categories apart; the original value can.
  it('reads the category from the original value', () => {
    const filter = new CategoryFilter('f');

    filter.setCategories([1], GROUPS);

    expect(filter.inFilter(categoryItem('baked', 0, 'Baked Products'))).toBe(true);
    expect(filter.inFilter(categoryItem('baby', 0, 'Baby Foods'))).toBe(false);
  });

  it('falls back to the normalised value without an original value', () => {
    const filter = new CategoryFilter('f');

    filter.setCategories([0, 2], ['a', 'b', 'c']);

    expect([0, 0.5, 1].map(value => filter.inFilter(item(String(value), value)))).toEqual([true, false, true]);
    expect(filter.inFilter(item('missing', undefined))).toBe(false);
  });

  it('is empty after clear and refuses codes outside the categories', () => {
    const filter = new CategoryFilter('f');
    filter.setCategories([1], ['a', 'b', 'c']);
    filter.clear();

    expect(filter.empty()).toBe(true);
    expect(() => filter.setCategories([3], ['a', 'b', 'c'])).toThrow(RangeError);
    expect(() => filter.setCategories([0], [])).toThrow(RangeError);
  });
});
