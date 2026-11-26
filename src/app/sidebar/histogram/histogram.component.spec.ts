import { ComponentFixture, TestBed } from '@angular/core/testing';
import * as d3 from 'd3';
import { HistogramComponent } from './histogram.component';
import { ConfigService } from '../../services/config.service';
import { FilterService } from '../../services/filter.service';
import { GlyphObject } from '../../glyph/glyph-object';
import { FeatureFilter } from '../../shared/filter/feature-filter';
import { CategoryFilter } from '../../shared/filter/category-filter';
import { IdFilter } from '../../shared/filter/id-filter';
import { FilterMode } from '../../shared/enum/filter-mode';
import { StackedBin } from '../../shared/types/histogram.types';
import { featureColor } from '../../shared/helpers/color-helper';
import { getColorScaleById } from '../../shared/interfaces/color-scale';

/** 20 numeric bins, as the sidebar gets them from the dataset meta. */
const HISTOGRAM = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(i), (i % 7) + 1]));

/** 25 food groups as in the bundled nutrients dataset, for which the CLI stores 20 histogram bins. */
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

interface BrushAccess {
  brush: d3.BrushBehavior<unknown>;
  brushGroup: d3.Selection<SVGGElement, unknown, null, undefined>;
}

function glyph(id: string, value: number): GlyphObject {
  const item = new GlyphObject(id);
  item.features = { '1': { '1': value } };
  return item;
}

describe('HistogramComponent', () => {
  let fixture: ComponentFixture<HistogramComponent>;
  let host: HTMLElement;
  let filters: FilterService;
  let config: ConfigService;

  const bars = () => Array.from(host.querySelectorAll<SVGRectElement>('rect.bar'));
  const barOf = (bin: number) =>
    bars().find(bar => d3.select<SVGRectElement, StackedBin>(bar).datum().bin === bin) as SVGRectElement;
  const featureFilter = () => filters.getFilters().find(f => f instanceof FeatureFilter) as FeatureFilter | undefined;
  const brushOf = () => fixture.componentInstance as unknown as BrushAccess;
  const brushShown = () => host.querySelector<SVGRectElement>('.brush .selection')?.style.display !== 'none';

  beforeEach(() => {
    fixture = TestBed.createComponent(HistogramComponent);
    host = fixture.nativeElement;
    host.style.width = '300px';
    filters = TestBed.inject(FilterService);
    config = TestBed.inject(ConfigService);
    fixture.componentRef.setInput('configuration', config);
    fixture.componentRef.setInput('dataProvider', filters);
    fixture.componentRef.setInput('histogramData', HISTOGRAM);
    fixture.componentRef.setInput('type', 'numeric');
    fixture.componentRef.setInput('property', '1');
    fixture.componentRef.setInput('label', 'alcohol');
  });

  it('draws one bar per bin with a positive width', () => {
    fixture.detectChanges();

    expect(bars().length).toBe(20);
    expect(bars().every(bar => Number(bar.getAttribute('width')) > 0)).toBe(true);
  });

  // Histograms of an inactive sidebar tab are created without a width; their
  // bars got negative widths, which the browser reports as invalid SVG.
  it('draws nothing while hidden and the bars once it is shown', async () => {
    host.style.display = 'none';
    fixture.detectChanges();

    expect(bars()).toEqual([]);

    host.style.display = 'block';
    await vi.waitFor(() => expect(bars().length).toBe(20));
    expect(bars().every(bar => Number(bar.getAttribute('width')) > 0)).toBe(true);
  });

  describe('brush', () => {
    // 288 px for 20 bins: 14.4 px per bar.
    const BAR = 14.4;

    beforeEach(() => {
      filters.setActiveGlyphData(new Map([0.17, 0.2, 0.35, 0.39, 0.4].map((v, i) => [String(i), glyph(String(i), v)])));
      fixture.detectChanges();
    });

    // Regression: the bars were greyed by rounding the brush ends, the filter by
    // flooring them, and the filter's range was closed: brushing from the middle
    // of bar 3 to the middle of bar 7 coloured bars 4–8 and filtered bars 3–7
    // plus the items on bar 8's lower edge.
    it('selects every bar it touches, snaps to them and filters exactly their items', () => {
      const { brush, brushGroup } = brushOf();

      brushGroup.call(brush.move, [3.5 * BAR, 7.5 * BAR]);

      expect([featureFilter()?.minBin, featureFilter()?.maxBin]).toEqual([3, 7]);
      const coloured = bars()
        .filter(bar => bar.getAttribute('fill') !== '#bdbdbd')
        .map(bar => d3.select<SVGRectElement, { bin: number }>(bar).datum().bin);
      expect(coloured).toEqual([3, 4, 5, 6, 7]);
      const selection = host.querySelector('.brush .selection');
      expect(Number(selection?.getAttribute('x'))).toBeCloseTo(3 * BAR);
      expect(Number(selection?.getAttribute('width'))).toBeCloseTo(5 * BAR);
      // 0.4 is the first value of bin 8; 0.17 lies in bin 3, 0.39 in bin 7.
      expect(filters.filteredItems).toBe(4);
    });

    it('keeps the brushed bars when the histogram is resized', async () => {
      const { brush, brushGroup } = brushOf();
      brushGroup.call(brush.move, [3.5 * BAR, 7.5 * BAR]);

      host.style.width = '160px'; // 148 px: 7.4 px per bar

      await vi.waitFor(() =>
        expect(Number(host.querySelector('.brush .selection')?.getAttribute('x'))).toBeCloseTo(3 * 7.4)
      );
      expect(Number(host.querySelector('.brush .selection')?.getAttribute('width'))).toBeCloseTo(5 * 7.4);
    });

    // Regression: removing a canvas selection sent clearSelection, which made the
    // brush vanish while its filter kept applying.
    it('keeps the brush while its filter is active, and drops it when the filter is cleared elsewhere', () => {
      const { brush, brushGroup } = brushOf();
      brushGroup.call(brush.move, [3.5 * BAR, 7.5 * BAR]);

      config.clearSelection();
      expect(brushShown()).toBe(true);

      filters.clearFilters();
      expect(featureFilter()).toBeUndefined();
      expect(brushShown()).toBe(false);
    });
  });

  describe('categorical', () => {
    /** The CLI stores 20 histogram bins for nutrients "group", although it has 25 categories. */
    const STORED_BINS = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(i), 1]));
    /** An item of category code c of 25: its normalised value is c / 24. */
    const food = (id: string, code: number) => glyph(id, code / 24);
    const binOfBar = (bar: SVGRectElement) => d3.select<SVGRectElement, StackedBin>(bar).datum().bin;

    beforeEach(() => {
      fixture.componentRef.setInput('histogramData', STORED_BINS);
      fixture.componentRef.setInput('type', 'categorical');
      fixture.componentRef.setInput('categories', FOOD_GROUPS);
      const items = [food('baby-1', 0), food('baby-2', 0), food('baked', 1), food('dairy', 6), food('ethnic', 7)];
      filters.setActiveGlyphData(new Map(items.map(item => [item.id, item])));
      fixture.detectChanges();
    });

    // Regression (review of #105): the bars followed the 20 stored bins, so the
    // first bar held Baby Foods and Baked Products, and selecting "Baby Foods"
    // brought in the Baked Products items in another colour.
    it('draws one bar per category, counted from the items', () => {
      expect(bars().map(binOfBar)).toEqual([0, 1, 6, 7]);
      expect(d3.select<SVGRectElement, StackedBin>(barOf(0)).datum().value).toBe(2);

      barOf(0).dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      expect(host.querySelector('.hist-tooltip')?.textContent).toBe('Baby Foods');
    });

    it('keeps exactly the items of the clicked category', () => {
      barOf(0).dispatchEvent(new MouseEvent('click', { bubbles: true }));

      const filter = filters.getFilters().find(f => f instanceof CategoryFilter) as CategoryFilter;
      expect([...filter.selectedCodes]).toEqual([0]);
      expect(filters.filteredItems).toBe(2);
      expect(filters.getGlyphDataSync()?.get('baby-2')?.passive).toBe(false);
      expect(filters.getGlyphDataSync()?.get('baked')?.passive).toBe(true);
    });

    it('colours each bar like the glyphs of its category', () => {
      config.featureTypes = { '1': 'categorical' };
      config.featureCategories = { '1': FOOD_GROUPS };
      config.colorRange = 6; // Glasbey, a categorical palette
      config.colorFeature = '1';
      config.updateConfiguration();

      const scale = getColorScaleById(6);
      expect(barOf(0).getAttribute('fill')).toBe(featureColor(scale, 0, '1', config));
      expect(barOf(1).getAttribute('fill')).toBe(featureColor(scale, 1 / 24, '1', config));
      expect(barOf(0).getAttribute('fill')).not.toBe(barOf(1).getAttribute('fill'));
    });

    it('marks the selected items on the bars of their categories', () => {
      const selection = new IdFilter(['dairy', 'ethnic']);
      selection.filterMode = FilterMode.Or;
      filters.ensureFilter(selection);
      filters.refreshFilters();

      const overlays = Array.from(host.querySelectorAll<SVGRectElement>('rect.selection-overlay'));
      expect(overlays.map(binOfBar)).toEqual([6, 7]);
    });

    // The CLI zeroes normalised values below 1e-3, and numeric categories can be
    // unevenly spaced: the original value tells the category, not the normalised one.
    it('counts an item for the category of its original value', () => {
      const baked = food('baked-zeroed', 0);
      baked.values = { '1': 'Baked Products' };
      filters.setActiveGlyphData(new Map([baked].map(item => [item.id, item])));

      expect(bars().map(binOfBar)).toEqual([1]);
    });

    it('recounts the bars when the items change', () => {
      filters.setActiveGlyphData(new Map([food('beef', 2)].map(item => [item.id, item])));

      expect(bars().map(binOfBar)).toEqual([2]);
    });

    // Too many categories for a bar each (nutrients "name" has 7,637): bars of
    // consecutive categories, and a click keeps exactly the categories of its bar.
    it('puts consecutive categories on one bar above the maximum and filters exactly them', () => {
      const many = Array.from({ length: 100 }, (_, i) => `Food ${String(i).padStart(2, '0')}`);
      fixture.componentRef.setInput('categories', many);
      // 100 categories, 3 per bar: bar 0 holds codes 0–2; code c is c / 99.
      const items = [0, 2, 3].map(code => glyph(`f${code}`, code / 99));
      filters.setActiveGlyphData(new Map(items.map(item => [item.id, item])));
      fixture.detectChanges();

      expect(bars().map(binOfBar)).toEqual([0, 1]);
      barOf(0).dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      expect(host.querySelector('.hist-tooltip')?.textContent).toBe('Food 00, Food 01, Food 02');

      barOf(0).dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(filters.filteredItems).toBe(2);
      expect(filters.getGlyphDataSync()?.get('f3')?.passive).toBe(true);
    });
  });

  // Regression: every configuration change rebuilt every histogram, once per
  // animation frame while the size slider was dragged.
  it('redraws on configuration changes only when the colours change', () => {
    fixture.detectChanges();
    const before = bars()[0];

    config.getConfiguration().itemSize = 12;
    config.updateConfiguration();
    expect(before.isConnected).toBe(true);

    config.colorFeature = '1';
    config.updateConfiguration();
    expect(before.isConnected).toBe(false);
    expect(bars().length).toBe(20);
  });
});
