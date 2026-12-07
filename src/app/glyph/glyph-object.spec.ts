import * as THREE from 'three';
import { Observable } from 'rxjs';
import { GlyphObject } from './glyph-object';
import { GlyphSizeInfo } from './glyph-size-info';
import { GlyphRenderConfig } from './glyph-render-config';
import { GlyphType } from '../shared/enum/glyph-type';
import { ZoomLevel } from '../shared/enum/zoom-level';
import { getCategoricalColors, getColorScaleById } from '../shared/interfaces/color-scale';
import { categoryLookup } from '../shared/helpers/color-helper';

function createGlyph(values: Record<string, number>): GlyphObject {
  const glyph = new GlyphObject('g1');
  glyph.features = { '1': values };
  glyph.positions = { t: { pca: { x: 0, y: 0 } } };
  return glyph;
}

function renderConfig(activeFeatures: string[], glyphType = GlyphType.Star): GlyphRenderConfig {
  return {
    colorFeature: '1',
    featureTypes: {},
    featureMaxValues: {},
    featureCategoryLookups: {},
    colorScale: getColorScaleById(2),
    glyphType,
    scaleLinear: false,
    useContour: false,
    useBackground: false,
    useCoordinateSystem: false,
    activeFeatures,
    loadedData: '',
  };
}

describe('GlyphObject', () => {
  it('measures the axes in the given order', () => {
    const glyph = createGlyph({ '1': 0.1, '2': 0.2, '3': 0.3 });

    expect(glyph.axisLengths(['3', '1', '2'], { '3': 0.5 }, false)).toEqual([0.6, 0.1, 0.2]);
  });

  it('draws the axes in the order of the active features, not of the feature ids', () => {
    const glyph = createGlyph({ '1': 0.5, '2': 0.5, '3': 1 });
    const sizeInfo = new GlyphSizeInfo();
    sizeInfo.currentZoomLevel = ZoomLevel.high;

    // Feature 3 is the first axis, so it points up with the full radius.
    const mesh = glyph.render(sizeInfo, 't', 'pca', 0, false, renderConfig(['3', '1', '2'])) as THREE.Group;
    const fill = mesh.children.find(child => child instanceof THREE.Mesh) as THREE.Mesh;
    fill.geometry.computeBoundingBox();

    expect(fill.geometry.boundingBox?.max.y).toBeCloseTo(sizeInfo.radius);
  });

  it('draws one petal per positive axis for the flower glyph', () => {
    const glyph = createGlyph({ '1': 0.5, '2': 0, '3': 1, '4': 0.2 });
    const sizeInfo = new GlyphSizeInfo();
    sizeInfo.currentZoomLevel = ZoomLevel.high;

    const mesh = glyph.render(sizeInfo, 't', 'pca', 0, false, renderConfig(['1', '2', '3', '4'], GlyphType.Flower));

    // All petals share one mesh, so a zoom-level change has few objects to rebuild.
    const petals = mesh?.children.filter(child => child instanceof THREE.Mesh) as THREE.Mesh[];
    expect(petals.length).toBe(1);
    expect((petals[0].geometry as THREE.ShapeGeometry).parameters.shapes).toHaveLength(3);
  });

  it('outlines flower petals only at full detail', () => {
    const glyph = createGlyph({ '1': 0.5, '2': 0.3, '3': 1 });
    const config = { ...renderConfig(['1', '2', '3'], GlyphType.Flower), useContour: true };
    const lines = (level: ZoomLevel) => {
      const sizeInfo = new GlyphSizeInfo();
      sizeInfo.currentZoomLevel = level;
      const mesh = glyph.render(sizeInfo, 't', 'pca', 0, false, config);
      return mesh?.children.filter(child => child.type === 'Line2').length;
    };

    expect(lines(ZoomLevel.medium)).toBe(0);
    expect(lines(ZoomLevel.high)).toBe(1);
  });

  // Issue #50: full-detail glyphs kept their color although they were filtered out.
  it.each([ZoomLevel.medium, ZoomLevel.high])('draws filtered-out glyphs grey at zoom level %s', level => {
    const glyph = createGlyph({ '1': 0.5, '2': 0.5, '3': 1 });
    glyph.passive = true;
    const sizeInfo = new GlyphSizeInfo();
    sizeInfo.currentZoomLevel = level;

    const mesh = glyph.render(sizeInfo, 't', 'pca', 0, false, renderConfig(['1', '2', '3'])) as THREE.Group;
    const fill = mesh.children.find(child => child instanceof THREE.Mesh) as THREE.Mesh;

    expect((fill.material as THREE.MeshBasicMaterial).color.getHex()).toBe(glyph.passivecolor);
  });

  // Categories 1, 2 and 10 normalise to 0, 0.111 and 1; decoded from that, an item
  // of category 2 would get the color of category 1. Its original value gives the
  // category, as in the histogram (PR #105).
  it('takes the color of the category of its original value', () => {
    const scale = getColorScaleById(6);
    const glyph = createGlyph({ '1': 1 / 9, '2': 0.5, '3': 1 });
    glyph.values = { '1': '2' };
    const sizeInfo = new GlyphSizeInfo();
    sizeInfo.currentZoomLevel = ZoomLevel.high;
    const config = {
      ...renderConfig(['1', '2', '3']),
      colorScale: scale,
      featureCategoryLookups: { '1': categoryLookup(['1', '2', '10']) },
    };

    const mesh = glyph.render(sizeInfo, 't', 'pca', 0, false, config) as THREE.Group;
    const fill = mesh.children.find(child => child instanceof THREE.Mesh) as THREE.Mesh;

    const expected = new THREE.Color(getCategoricalColors(scale)[1]).getHex();
    expect((fill.material as THREE.MeshBasicMaterial).color.getHex()).toBe(expected);
  });

  it('keeps the data color of a hovered full-detail glyph (its background shows the highlight)', () => {
    const glyph = createGlyph({ '1': 0.5, '2': 0.5, '3': 1 });
    glyph.highlighted = true;
    const sizeInfo = new GlyphSizeInfo();
    sizeInfo.currentZoomLevel = ZoomLevel.high;
    const config = renderConfig(['1', '2', '3']);

    const mesh = glyph.render(sizeInfo, 't', 'pca', 0, false, config) as THREE.Group;
    const fill = mesh.children.find(child => child instanceof THREE.Mesh) as THREE.Mesh;

    expect((fill.material as THREE.MeshBasicMaterial).color.getHex()).not.toBe(glyph.highlightColor);
  });

  it('places a new mesh where the item is drawn, not where its previous mesh was', () => {
    const glyph = createGlyph({ '1': 0.5, '2': 0.5, '3': 1 });
    const sizeInfo = new GlyphSizeInfo();
    const config = renderConfig(['1', '2', '3']);
    const first = glyph.render(sizeInfo, 't', 'pca', 0, false, config) as THREE.Object3D;
    glyph.getCacheObject(0, 't', 'pca').moveTo(5, 6);
    first.position.set(300, 300, 0); // e.g. pushed aside by another canvas's magic lens

    const second = glyph.render(sizeInfo, 't', 'pca', 0, false, config) as THREE.Object3D;

    expect(second.position.toArray()).toEqual([5, 6, 0]);
    expect(glyph.getMesh('t', 'pca', 0)).toBe(second);
  });

  it('records no mesh for an item that aggregation leaves out', () => {
    const glyph = createGlyph({ '1': 0.5, '2': 0.5, '3': 1 });
    const config = renderConfig(['1', '2', '3']);
    glyph.render(new GlyphSizeInfo(), 't', 'pca', 0, true, config);
    glyph.getCacheObject(0, 't', 'pca').isClustered = true;

    expect(glyph.render(new GlyphSizeInfo(), 't', 'pca', 0, true, config)).toBeNull();
    expect(glyph.getMesh('t', 'pca', 0)).toBeUndefined();
  });

  it('keeps what an image renderer stored on its mesh', () => {
    const glyph = createGlyph({ '1': 0.5 });
    const sizeInfo = new GlyphSizeInfo();
    sizeInfo.currentZoomLevel = ZoomLevel.high;
    const requestThumb = () => new Observable<null>();
    const config = { ...renderConfig(['1'], GlyphType.Thumb), thumbnailResolver: { requestThumb } };

    const mesh = glyph.render(sizeInfo, 't', 'pca', 0, false, config) as THREE.Object3D;

    expect(mesh.userData['item'].deref()).toBe(glyph);
    expect(mesh.userData['onDispose']).toHaveLength(1);
  });
});
