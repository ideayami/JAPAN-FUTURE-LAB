/**
 * 日本地図（都道府県コロプレス）の描画。
 * 原案: Claude（2026-12-17）。
 * 境界データ: 「国土数値情報（行政区域データ）」（国土交通省）を加工して作成。
 */
import type { Dataset, Observation, ObservationStatus } from '../data/types';

export interface PrefectureGeoJson {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    properties: { areaCode: string; areaName: string };
    geometry:
      | { type: 'Polygon'; coordinates: number[][][] }
      | { type: 'MultiPolygon'; coordinates: number[][][][] };
  }[];
}

/**
 * 表示範囲の決め方
 * GeoJSON全体の外接矩形に合わせると、南鳥島・沖ノ鳥島などの遠い離島のために
 * 本土が小さくなる。そのため範囲を固定し、3つの枠に分けて描く。
 *  - 本土: 九州西端の島々から北方領土の東端まで（伊豆諸島の大部分を含む）
 *  - 南西諸島: 北緯30度より南の奄美・沖縄・先島・大東（左上の日本海側の余白に配置）
 *  - 小笠原諸島: 父島・母島周辺（右下の太平洋側の余白に配置）
 * 各ポリゴンは外接矩形の中心が入る枠に描き、どの枠にも入らない島は省略する。
 * 投影は経度緯度の線形変換で、経度に cos(枠の中央緯度) を掛けて縦横比を整える。
 */
const FRAMES = [
  { label: '', lon: [128.3, 149.0], lat: [30.0, 45.7], box: [0, 0, 1000, 940] },
  { label: '南西諸島', lon: [122.8, 131.5], lat: [24.0, 30.0], box: [10, 10, 390, 340] },
  { label: '小笠原諸島', lon: [141.9, 142.4], lat: [26.4, 27.8], box: [830, 710, 160, 220] },
] as const;

type Frame = (typeof FRAMES)[number];

const SVG_NS = 'http://www.w3.org/2000/svg';

const COLORS = ['#dbeafe', '#93c5fd', '#60a5fa', '#2563eb', '#1e3a8a'];
const MISSING_COLOR = '#9ca3af';
const STATUS_LABELS: Record<ObservationStatus, string> = {
  actual: '実測',
  assumption: '仮定',
  estimate: '推計',
  'ai-reference': 'AI参考',
  sample: 'サンプル',
};

interface Series {
  label: string;
  indicator: string;
  dataset: Dataset;
  observations: Observation[];
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function hasValue(o: Observation | undefined): o is Observation & { value: number } {
  return typeof o?.value === 'number' && Number.isFinite(o.value);
}

const formatNumber = (value: number): string =>
  value.toLocaleString('ja-JP', { maximumFractionDigits: 2 });

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function buildSeries(datasets: Dataset[]): Series[] {
  return datasets.flatMap((dataset) => {
    const indicators = [...new Set(dataset.observations.map((o) => o.indicator))];
    return indicators.map((indicator) => ({
      label: indicators.length > 1 ? `${dataset.datasetName}（${indicator}）` : dataset.datasetName,
      indicator,
      dataset,
      observations: dataset.observations.filter((o) => o.indicator === indicator),
    }));
  });
}

/**
 * 区分の境界（分位数）。全年の値から決めるので、年を変えても色の基準は変わらない。
 * 人口のように偏りが大きい指標でも色が分かれるよう、等間隔ではなく分位数を使う。
 */
function thresholdsOf(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const min = sorted[0];
  if (min === undefined) return [];
  const breaks = [0.2, 0.4, 0.6, 0.8]
    .map((q) => sorted[Math.floor(q * sorted.length)])
    .filter((v): v is number => v !== undefined && v > min);
  return [...new Set(breaks)];
}

/** 区分数が5未満でも、淡色から濃色まで均等に使う */
function colorFor(classIndex: number, classCount: number): string {
  const i = classCount > 1
    ? Math.round((classIndex * (COLORS.length - 1)) / (classCount - 1))
    : 2;
  return COLORS[i] ?? MISSING_COLOR;
}

function frameIndexOf(polygon: number[][][]): number {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const [lon = NaN, lat = NaN] of polygon[0] ?? []) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const lon = (minLon + maxLon) / 2;
  const lat = (minLat + maxLat) / 2;
  return FRAMES.findIndex(
    (f) => lon >= f.lon[0] && lon <= f.lon[1] && lat >= f.lat[0] && lat <= f.lat[1],
  );
}

function projector(frame: Frame): (lon: number, lat: number) => [number, number] {
  const k = Math.cos((((frame.lat[0] + frame.lat[1]) / 2) * Math.PI) / 180);
  const [x, y, width, height] = frame.box;
  const geoWidth = (frame.lon[1] - frame.lon[0]) * k;
  const geoHeight = frame.lat[1] - frame.lat[0];
  const scale = Math.min(width / geoWidth, height / geoHeight);
  const offsetX = x + (width - geoWidth * scale) / 2;
  const offsetY = y + (height - geoHeight * scale) / 2;
  return (lon, lat) => [
    offsetX + (lon - frame.lon[0]) * k * scale,
    offsetY + (frame.lat[1] - lat) * scale,
  ];
}

/** 画面上でほぼ重なる点は間引いて、描画を軽くする */
function ringToPath(ring: number[][], project: ReturnType<typeof projector>): string {
  const points: string[] = [];
  let lastX = Infinity;
  let lastY = Infinity;
  for (const [lon = NaN, lat = NaN] of ring) {
    const [x, y] = project(lon, lat);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (Math.abs(x - lastX) < 0.4 && Math.abs(y - lastY) < 0.4) continue;
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    lastX = x;
    lastY = y;
  }
  return points.length >= 3 ? `M${points.join('L')}Z` : '';
}

interface Shape {
  code: string;
  name: string;
  paths: SVGPathElement[];
}

function drawMap(geojson: PrefectureGeoJson): { svg: SVGSVGElement; shapes: Shape[] } {
  const svg = svgEl('svg', {
    viewBox: '0 0 1000 940',
    class: 'map-svg',
    role: 'group',
    'aria-label': '日本の都道府県地図',
  });

  for (const frame of FRAMES.slice(1)) {
    const [x, y, width, height] = frame.box;
    svg.append(svgEl('rect', {
      x: String(x), y: String(y), width: String(width), height: String(height),
      class: 'map-inset',
    }));
    const label = svgEl('text', { x: String(x + 8), y: String(y + 22), class: 'map-inset-label' });
    label.textContent = frame.label;
    svg.append(label);
  }

  const projections = FRAMES.map(projector);
  const shapes = geojson.features.map((feature): Shape => {
    const { geometry, properties } = feature;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    const data = FRAMES.map(() => '');

    for (const polygon of polygons) {
      const index = frameIndexOf(polygon);
      const project = projections[index];
      if (!project) continue;
      data[index] += polygon.map((ring) => ringToPath(ring, project)).join('');
    }

    const paths = data.filter(Boolean).map((d) => {
      const path = svgEl('path', { d, class: 'map-area', 'fill-rule': 'evenodd' });
      svg.append(path);
      return path;
    });
    return { code: properties.areaCode, name: properties.areaName, paths };
  });

  return { svg, shapes };
}

function renderSources(series: Series, rows: Observation[]): HTMLElement {
  const { dataset } = series;
  const box = el('div', 'map-sources');

  const geo = el('p', '', '地図：「国土数値情報（行政区域データ）」（国土交通省）を加工して作成 ');
  const geoLink = el('a', 'map-link', 'https://nlftp.mlit.go.jp/ksj/');
  geoLink.href = geoLink.textContent ?? '';
  geoLink.target = '_blank';
  geoLink.rel = 'noopener noreferrer';
  geo.append(geoLink);
  box.append(geo, el('p', '', '南鳥島・沖ノ鳥島など、表示枠外の離島は省略しています。'));

  const statuses = [...new Set(rows.map((o) => STATUS_LABELS[o.status]))].join('、');
  box.append(el(
    'p',
    '',
    `統計：${dataset.publisher}「${dataset.datasetName}」／ライセンス：${dataset.license}` +
    `／取得日：${dataset.retrievedAt}／データ区分：${statuses || 'データなし'}`,
  ));

  const href = safeHttpUrl(dataset.sourceUrl);
  if (href) {
    const link = el('a', 'map-link', href);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    box.append(link);
  }
  box.append(el('p', '', dataset.description));
  return box;
}

export function renderMap(
  container: HTMLElement,
  datasets: Dataset[],
  geojson: PrefectureGeoJson,
): void {
  const section = el('section', 'map-section');
  section.append(el('h2', 'map-title', '日本地図'));
  container.replaceChildren(section);

  const seriesList = buildSeries(datasets);
  const first = seriesList[0];
  if (!first || geojson.features.length === 0) {
    section.append(el('p', 'map-empty', '地図またはデータがありません。'));
    return;
  }

  const controls = el('div', 'map-controls');
  const seriesSelect = el('select', 'map-select');
  const yearSelect = el('select', 'map-select');
  for (const [labelText, select] of [['データ', seriesSelect], ['年', yearSelect]] as const) {
    const label = el('label', 'map-control');
    label.append(el('span', '', labelText), select);
    controls.append(label);
  }

  seriesList.forEach((series, i) => {
    const option = el('option', '', series.label);
    option.value = String(i);
    seriesSelect.append(option);
  });

  const warning = el(
    'p',
    'map-warning',
    '注意：サンプルデータが含まれます。実在の統計値として利用しないでください。',
  );
  const info = el('p', 'map-info');
  info.setAttribute('aria-live', 'polite');
  const legend = el('ul', 'map-legend');
  const sources = el('div');
  const { svg, shapes } = drawMap(geojson);

  section.append(controls, warning, info, svg, legend, sources);

  let series = first;
  let year: number | null = null;
  let values = new Map<string, Observation>();
  let selected: Shape | null = null;

  const describe = (shape: Shape): string => {
    const o = values.get(shape.code);
    const value = hasValue(o)
      ? `${formatNumber(o.value)} ${o.unit}（${STATUS_LABELS[o.status]}）`
      : 'データなし';
    return `${shape.name}${year === null ? '' : `（${year}年）`}：${value}`;
  };

  const showInfo = (shape: Shape | null): void => {
    info.textContent = shape
      ? describe(shape)
      : '都道府県を選ぶと、名称と値が表示されます。';
  };

  const select = (shape: Shape): void => {
    selected?.paths.forEach((p) => p.classList.remove('map-selected'));
    selected = shape;
    shape.paths.forEach((p) => p.classList.add('map-selected'));
    showInfo(shape);
  };

  for (const shape of shapes) {
    shape.paths.forEach((path, i) => {
      path.append(svgEl('title'));
      path.addEventListener('pointerenter', () => showInfo(shape));
      path.addEventListener('pointerleave', () => showInfo(selected));
      path.addEventListener('click', () => select(shape));
      // キーボード操作は1都道府県につき1か所
      if (i !== 0) return;
      path.setAttribute('tabindex', '0');
      path.setAttribute('role', 'button');
      path.addEventListener('focus', () => showInfo(shape));
      path.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        select(shape);
      });
    });
  }

  const addLegend = (color: string, text: string): void => {
    const swatch = el('span', 'map-swatch');
    swatch.style.backgroundColor = color;
    const item = el('li', 'map-legend-item');
    item.append(swatch, el('span', '', text));
    legend.append(item);
  };

  const update = (): void => {
    const rows = series.observations.filter((o) => o.year === year);
    values = new Map(rows.map((o) => [o.areaCode, o]));

    const all = series.observations.filter(hasValue);
    const thresholds = thresholdsOf(all.map((o) => o.value));
    const classCount = thresholds.length + 1;

    for (const shape of shapes) {
      const o = values.get(shape.code);
      const color = hasValue(o)
        ? colorFor(thresholds.filter((t) => o.value >= t).length, classCount)
        : MISSING_COLOR;
      const text = describe(shape);
      for (const path of shape.paths) {
        path.setAttribute('fill', color);
        path.setAttribute('aria-label', text);
        const title = path.querySelector('title');
        if (title) title.textContent = text;
      }
    }

    legend.replaceChildren();
    const unit = all[0]?.unit ?? '';
    if (all.length > 0) {
      for (let i = 0; i < classCount; i++) {
        const lower = thresholds[i - 1];
        const upper = thresholds[i];
        let text = '値あり';
        if (lower !== undefined && upper !== undefined) {
          text = `${formatNumber(lower)}以上 ${formatNumber(upper)}未満 ${unit}`;
        } else if (lower !== undefined) {
          text = `${formatNumber(lower)}以上 ${unit}`;
        } else if (upper !== undefined) {
          text = `${formatNumber(upper)}未満 ${unit}`;
        }
        addLegend(colorFor(i, classCount), text);
      }
    }
    addLegend(MISSING_COLOR, 'データなし');

    warning.hidden = !series.dataset.observations.some((o) => o.status === 'sample');
    sources.replaceChildren(renderSources(series, rows));
    showInfo(selected);
  };

  const changeSeries = (): void => {
    series = seriesList[Number(seriesSelect.value)] ?? first;
    const years = [...new Set(series.observations.map((o) => o.year))].sort((a, b) => b - a);
    // 選んでいた年がなければ、値がある最新の年にする
    if (year === null || !years.includes(year)) {
      year = series.observations
        .filter(hasValue)
        .reduce<number | null>((max, o) => (max === null || o.year > max ? o.year : max), null)
        ?? years[0] ?? null;
    }
    yearSelect.replaceChildren(...years.map((y) => {
      const option = el('option', '', `${y}年`);
      option.value = String(y);
      return option;
    }));
    yearSelect.value = String(year);
    update();
  };

  seriesSelect.addEventListener('change', changeSeries);
  yearSelect.addEventListener('change', () => {
    year = Number(yearSelect.value);
    update();
  });
  changeSeries();
}
