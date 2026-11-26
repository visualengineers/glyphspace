import { Object3D } from 'three';
import { Coordinates } from '../shared/interfaces/coordinates';
import { ZoomLevel } from '../shared/enum/zoom-level';
import * as THREE from 'three';
import { Features, StringStringMap } from '../shared/interfaces/glyph-feature';
import { GlyphCacheObject } from './glyph-cache-object';
import { GlyphType } from '../shared/enum/glyph-type';
import { GlyphSizeInfo } from './glyph-size-info';
import { featureColor } from '../shared/helpers/color-helper';
import { GlyphRenderContext, getGlyphRenderer } from './renderers/glyph-renderer';
import { ThumbnailRenderer } from './renderers/thumbnail.renderer';
import { getCachedCircleGeometry, getCachedRingGeometry, getCachedBasicMaterial } from './renderers/shared-rendering';
import { GlyphRenderConfig } from './glyph-render-config';
import { axisLength } from './glyph-geometry';

// Side-effect import: registers all built-in glyph renderers
import './renderers/glyph-renderer-registry';

export class GlyphObject {
  id: string;
  positions: Record<string, Record<string, Coordinates>> = {};
  defaultcontext = 0;
  features!: Features;
  values: StringStringMap | undefined;
  // Original values of the metadata columns (tooltip and search only)
  metadata: StringStringMap | undefined;
  currentContext = 1;
  renderCache = new Map<number, GlyphCacheObject>();
  passive = false;
  highlighted = false;
  isInLense = false;
  lensCenter: THREE.Vector3 = new THREE.Vector3(0, 0, 0);
  highlightColor = 0x9b274d;
  passivecolor = 0xe0e0e0;

  constructor(id: string) {
    this.id = id;
  }

  public getPosition(timestamp: string, algorithm: string): Coordinates {
    return this.positions[timestamp][algorithm];
  }

  public clearCache(owner: number) {
    this.renderCache.delete(owner);
  }

  public getCacheObject(owner = 0, timestamp: string, algorithm: string): GlyphCacheObject {
    let cacheObject = this.renderCache.get(owner);
    if (cacheObject == null) {
      cacheObject = new GlyphCacheObject(this.id, { ...this.getPosition(timestamp, algorithm) });
      this.renderCache.set(owner, cacheObject);
    }

    return cacheObject;
  }

  public getMesh(timestamp: string, algorithm: string, owner = 0): Object3D | undefined {
    const cacheObject = this.getCacheObject(owner, timestamp, algorithm);
    return cacheObject.mesh;
  }

  public setHighlighted(highlight: boolean) {
    if (this.highlighted === highlight) return;

    this.highlighted = highlight;
  }

  /**
   * Color of the glyph shape. A hovered glyph takes the highlight color unless
   * `showHighlight` is off (full-detail glyphs show it in their background
   * instead); a filtered-out glyph is always grey.
   */
  private getCurrentColor(renderConfig: GlyphRenderConfig, showHighlight = true): string | number {
    if (this.highlighted && showHighlight) {
      return this.highlightColor;
    }
    if (this.passive) {
      return this.passivecolor;
    }

    const scale = renderConfig.colorScale;
    if (this.features == null || !scale) return 0x00cc88;
    const feature = renderConfig.colorFeature;
    return featureColor(scale, this.features['1'][feature], feature, renderConfig, this.values?.[feature]);
  }

  /** Length of each glyph axis as a fraction of the glyph radius, in the order of `axes` (as drawn). */
  public axisLengths(
    axes: readonly string[],
    featureMaxValues: Record<string, number>,
    linearScale: boolean
  ): number[] {
    const values = this.features?.[this.currentContext] ?? {};
    return axes.map(axis => axisLength(+values[axis] || 0, featureMaxValues[axis], linearScale));
  }

  /**
   * Build the item's mesh for canvas `owner` and record it as the canvas's mesh
   * of the item; null (nothing drawn) when aggregation leaves the item out. The
   * caller takes the previous mesh out of the scene and disposes it first
   * (CanvasRendererService).
   */
  public render(
    sizeInfo: GlyphSizeInfo,
    timestamp: string,
    algorithm: string,
    owner: number,
    clustered: boolean,
    renderConfig: GlyphRenderConfig
  ): THREE.Object3D | null {
    const mesh = this.renderGlyph(sizeInfo, timestamp, algorithm, owner, clustered, renderConfig);
    this.getCacheObject(owner, timestamp, algorithm).mesh = mesh ?? undefined;
    return mesh;
  }

  public renderGlyph(
    sizeInfo: GlyphSizeInfo,
    timestamp: string,
    algorithm: string,
    owner: number,
    clustered: boolean,
    renderConfig: GlyphRenderConfig
  ): THREE.Object3D | null {
    const cacheObject = this.getCacheObject(owner, timestamp, algorithm);

    let mesh: THREE.Object3D;

    if (sizeInfo.currentZoomLevel === ZoomLevel.low) {
      if (cacheObject.isAggregatedAway(clustered, sizeInfo.currentZoomLevel)) {
        return null; // Omit this glyph entirely
      }

      const currentColor = this.getCurrentColor(renderConfig);

      if (cacheObject.isClusterRepresentative && clustered) {
        const ringGeom = getCachedRingGeometry(sizeInfo.radius - 1, sizeInfo.radius, 24);
        const ringMat = getCachedBasicMaterial(currentColor, { side: THREE.DoubleSide });
        mesh = new THREE.Mesh(ringGeom, ringMat);
      } else {
        const geom = getCachedCircleGeometry(sizeInfo.radius, 24);
        const mat = getCachedBasicMaterial(currentColor);
        mesh = new THREE.Mesh(geom, mat);
      }
    } else {
      const glyphType = renderConfig.glyphType;

      // Thumbnail is special: needs per-glyph service injection
      if (glyphType === GlyphType.Thumb) {
        const thumbRenderer = new ThumbnailRenderer(this.id, renderConfig);
        mesh = thumbRenderer.render(
          this.buildRenderContext(sizeInfo, renderConfig),
          sizeInfo,
          renderConfig.scaleLinear
        );
      } else {
        const renderer = getGlyphRenderer(glyphType);
        if (renderer) {
          mesh = renderer.render(this.buildRenderContext(sizeInfo, renderConfig), sizeInfo, renderConfig.scaleLinear);
        } else {
          // Fallback to flower
          const fallback = getGlyphRenderer(GlyphType.Flower);
          // eslint-disable-next-line @typescript-eslint/no-non-null-assertion -- Flower renderer is always registered
          mesh = fallback!.render(this.buildRenderContext(sizeInfo, renderConfig), sizeInfo, renderConfig.scaleLinear);
        }
      }
    }

    // Where the item is drawn now, not where an earlier mesh happened to be:
    // the magic lens of another canvas moves enlarged meshes aside.
    mesh.position.set(cacheObject.display.x, cacheObject.display.y, 0);
    // Keep what the renderer stored (e.g. dispose callbacks).
    mesh.userData['item'] = new WeakRef(this);
    mesh.renderOrder = this.passive ? 1 : 99;

    return mesh;
  }

  /**
   * Build the render context that glyph renderers need.
   */
  private buildRenderContext(sizeInfo: GlyphSizeInfo, renderConfig: GlyphRenderConfig): GlyphRenderContext {
    const featureCtx = this.getFeatureContext(this.currentContext, renderConfig);
    const color = this.getCurrentColor(renderConfig, sizeInfo.currentZoomLevel !== ZoomLevel.high);

    return {
      featureMap: featureCtx?.featureMap ?? {},
      keys: featureCtx?.keys ?? [],
      values: featureCtx?.values ?? [],
      featureMaxValues: featureCtx?.featureMaxValues ?? [],
      segments: featureCtx?.segments ?? 0,
      color,
      useContour: renderConfig.useContour,
      useBackground: renderConfig.useBackground,
      useCoordinateSystem: renderConfig.useCoordinateSystem,
      highlighted: this.highlighted,
      highlightColor: this.highlightColor,
    };
  }

  // === Shared feature extraction ===
  private getFeatureContext(contextId: number, renderConfig: GlyphRenderConfig) {
    if (!this.features) return null;

    // Axes follow the order of the active features, so an added feature becomes the last axis.
    const features = this.features[contextId] || {};
    const keys = renderConfig.activeFeatures.filter(k => k in features);
    const featureMap = Object.fromEntries(keys.map(k => [k, features[k]]));
    const values = keys.map(k => +featureMap[k]);

    const globalMaxValues = renderConfig.featureMaxValues;
    const featureMaxValues = keys.map(k => globalMaxValues[k] ?? 1);

    const localMaxValue = Math.max(...values) || 1;
    const segments = keys.length;

    return { featureMap, keys, values, featureMaxValues, localMaxValue, segments };
  }
}
