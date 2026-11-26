import { GlyphObject } from '../../glyph/glyph-object';
import { categoryCodeOf, categoryLookup } from '../utils/histogram.utils';
import { ItemFilter } from './item-filter';

/**
 * Accepts the items of the chosen categories of a feature, the clicked bars of
 * its categorical histogram. An item's category is its original value's place
 * in the feature's categories (`categoryCodeOf`), so a click keeps exactly the
 * items of that category, the ones its bar counts.
 */
export class CategoryFilter extends ItemFilter {
  private _featureName: string;
  private codes = new Set<number>();
  private lookup = new Map<string, number>();

  constructor(featureName = '') {
    super();
    this._featureName = featureName;
  }

  public override clear(): void {
    this.codes.clear();
  }

  public override empty(): boolean {
    return this.codes.size === 0;
  }

  public override info(): string {
    return `CategoryFilter for ${this._featureName} with categories ${[...this.codes].join(', ')} of ${this.lookup.size} | FilterMode: ${this.filterMode}`;
  }

  public override inFilter(item: GlyphObject): boolean {
    if (this.empty()) return false;
    const code = categoryCodeOf(
      item.values?.[this._featureName],
      item.features?.[item.currentContext]?.[this._featureName],
      this.lookup
    );
    return code !== undefined && this.codes.has(code);
  }

  /** Accept the items of the given category codes, indexes into the feature's categories. */
  public setCategories(codes: Iterable<number>, categories: readonly string[]): void {
    if (categories.length === 0) throw new RangeError('categories must not be empty');
    const selected = new Set(codes);
    for (const code of selected) {
      if (!Number.isInteger(code) || code < 0 || code >= categories.length) {
        throw new RangeError('category codes must be indexes into the categories');
      }
    }
    this.codes = selected;
    this.lookup = categoryLookup(categories);
  }

  public get selectedCodes(): ReadonlySet<number> {
    return this.codes;
  }

  public get featureName(): string {
    return this._featureName;
  }

  public set featureName(name: string) {
    this._featureName = name;
  }
}
