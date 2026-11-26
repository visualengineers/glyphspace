import { Injectable } from '@angular/core';
import { BehaviorSubject, Subject } from 'rxjs';
import { InteractionCommand } from '../shared/enum/interaction-command';
import { GlyphObject } from '../glyph/glyph-object';
import * as d3 from 'd3';
import { Features, StringStringMap } from '../shared/interfaces/glyph-feature';
import { hexToRgb } from '../shared/helpers/d3-helper';
import { GlyphConfiguration } from '../glyph/glyph-configuration';
import { COLOR_SCALES, ColorScale, resolveColorScaleId } from '../shared/interfaces/color-scale';
import { categoryLookup, featureColor } from '../shared/helpers/color-helper';
import { canAddGlyphAxis, canRemoveGlyphAxis } from '../glyph/glyph-axes';

@Injectable({
  providedIn: 'root',
})
export class ConfigService {
  colorScales: ColorScale[] = COLOR_SCALES;

  private _activeFeatures: string[] = [];
  private _colorFeature = '';
  private _featureLabels: Record<string, string> = {};
  private _metadataLabels: Record<string, string> = {};
  private _featureTypes: Record<string, string> = {};
  private _featureMaxValues: Record<string, number> = {};
  private _featureCategoryCounts: Record<string, number> = {};
  private _featureCategoryLookups: Record<string, ReadonlyMap<string, number>> = {};
  private _selectedColorScale = 0;

  // Flag to indicate if a modal (like preprocessing wizard) is open
  // Used to hide tooltips when modals are displayed
  private modalOpenSubject = new BehaviorSubject<boolean>(false);
  modalOpenSubject$ = this.modalOpenSubject.asObservable();

  get modalOpen(): boolean {
    return this.modalOpenSubject.getValue();
  }

  set modalOpen(value: boolean) {
    this.modalOpenSubject.next(value);
  }

  private config = new GlyphConfiguration();

  private removeCanvasSubject = new BehaviorSubject<number>(0);
  removeCanvasSubject$ = this.removeCanvasSubject.asObservable();

  private glyphConfigSubject = new BehaviorSubject<GlyphConfiguration>(this.config);
  glyphConfigSubject$ = this.glyphConfigSubject.asObservable();

  private commandSubject = new Subject<InteractionCommand>();
  commandSubject$ = this.commandSubject.asObservable();

  private redrawGlyphSubject = new Subject<GlyphObject | null>();
  redrawGlyphSubject$ = this.redrawGlyphSubject.asObservable();

  private drawMagicLensGlyphsSubject = new Subject<GlyphObject[] | null>();
  drawMagicLensGlyphsSubject$ = this.drawMagicLensGlyphsSubject.asObservable();

  private animateGlyphSubject = new Subject<GlyphObject | null>();
  animateGlyphSubject$ = this.animateGlyphSubject.asObservable();

  private loadedDataSubject = new BehaviorSubject<string>('');
  loadedDataSubject$ = this.loadedDataSubject.asObservable();

  // --- Methods to update config ---
  redrawGlyph(glyph: GlyphObject) {
    this.redrawGlyphSubject.next(glyph);
  }

  reRender() {
    this.commandSubject.next(InteractionCommand.rerender);
  }

  removeCanvas(id: number) {
    this.removeCanvasSubject.next(id);
  }

  drawMagicLensGlyphs(glyphs: GlyphObject[]) {
    this.drawMagicLensGlyphsSubject.next(glyphs);
  }

  animateGlyph(glyph: GlyphObject | null) {
    this.animateGlyphSubject.next(glyph);
  }

  loadData(name: string) {
    this.loadedDataSubject.next(name);
  }

  get loadedData() {
    return this.loadedDataSubject.getValue();
  }

  redraw() {
    this.commandSubject.next(InteractionCommand.redraw);
  }

  toggleFitToScreen() {
    this.commandSubject.next(InteractionCommand.fittoscreen);
  }

  exportImage() {
    this.commandSubject.next(InteractionCommand.exportimage);
  }

  clearSelection() {
    this.commandSubject.next(InteractionCommand.clearselection);
  }

  /** Color of an item, from its features and (for its category) its original values, as the canvases draw it. */
  getRgbaColor(features: Features, values?: StringStringMap): string {
    const scale = this.colorScale;
    if (features == null || !scale) return hexToRgb('#00cc88');
    const feature = this._colorFeature;
    return hexToRgb(featureColor(scale, features['1'][feature], feature, this, values?.[feature]));
  }

  getConfiguration(): GlyphConfiguration {
    return this.config;
  }

  updateConfiguration(): void {
    this.glyphConfigSubject.next(this.config);
  }

  replaceActiveFeatures(features: string[]) {
    this.activeFeatures.splice(0, this.activeFeatures.length);
    this.activeFeatures.push(...features);
  }

  /** Append a feature as the glyph's last axis, within the axis limit. Returns whether it was added. */
  addGlyphAxis(featureId: string): boolean {
    if (!canAddGlyphAxis(this._activeFeatures, featureId)) return false;
    this._activeFeatures.push(featureId);
    this.updateConfiguration();
    return true;
  }

  /** Take a feature out of the glyph, keeping the minimum number of axes. Returns whether it was removed. */
  removeGlyphAxis(featureId: string): boolean {
    if (!canRemoveGlyphAxis(this._activeFeatures, featureId)) return false;
    this._activeFeatures.splice(this._activeFeatures.indexOf(featureId), 1);
    this.updateConfiguration();
    return true;
  }

  get colorScale(): ColorScale | undefined {
    return this.colorScales.find(s => s.id === this._selectedColorScale);
  }

  get color(): d3.ScaleLinear<string, string> | d3.ScaleQuantize<string> | undefined {
    return this.colorScale?.scale;
  }

  get colorRange(): number {
    return this._selectedColorScale;
  }

  set colorRange(id: number) {
    this._selectedColorScale = resolveColorScaleId(id);
  }

  get activeFeatures() {
    return this._activeFeatures;
  }

  get featureLabels(): Record<string, string> {
    return this._featureLabels;
  }

  set featureLabels(labels: Record<string, string>) {
    this._featureLabels = { ...labels };
  }

  /** Column names of the metadata ids (tooltip and search only). */
  get metadataLabels(): Record<string, string> {
    return this._metadataLabels;
  }

  set metadataLabels(labels: Record<string, string>) {
    this._metadataLabels = { ...labels };
  }

  set colorFeature(feature: string) {
    this._colorFeature = feature;
  }

  get colorFeature() {
    return this._colorFeature;
  }

  set featureTypes(types: Record<string, string>) {
    this._featureTypes = { ...types };
  }

  get featureTypes(): Record<string, string> {
    return this._featureTypes;
  }

  set featureMaxValues(maxValues: Record<string, number>) {
    this._featureMaxValues = { ...maxValues };
  }

  get featureMaxValues(): Record<string, number> {
    return this._featureMaxValues;
  }

  /**
   * The categories of each feature that has categories, in code order (from the
   * dataset meta). Their counts and the name → code lookups derive from them.
   */
  set featureCategories(categories: Record<string, readonly string[]>) {
    const entries = Object.entries(categories).filter(([, names]) => names.length > 0);
    this._featureCategoryCounts = Object.fromEntries(entries.map(([id, names]) => [id, names.length]));
    this._featureCategoryLookups = Object.fromEntries(entries.map(([id, names]) => [id, categoryLookup(names)]));
  }

  /** Number of categories of each feature that has categories. */
  get featureCategoryCounts(): Record<string, number> {
    return this._featureCategoryCounts;
  }

  /** The code of each category name, for each feature that has categories (`categoryCodeOf`). */
  get featureCategoryLookups(): Record<string, ReadonlyMap<string, number>> {
    return this._featureCategoryLookups;
  }
}
