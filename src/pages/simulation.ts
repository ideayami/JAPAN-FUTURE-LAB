/**
 * 将来シミュレーションの描画。
 * 原案: Claude（2026-12-17）。
 * 実測／仮定／推計を区別し、推計値を実測値として表示しない。
 */
import type { Dataset, Observation, ObservationStatus } from '../data/types';

type MetricKey = 'population' | 'aging';
type Mode = 'recent' | 'zero' | 'rate' | 'target';

interface Metric {
  key: MetricKey;
  label: string;
  unit: string;
  dataset: Dataset;
  observations: Observation[];
}

interface Point {
  year: number;
  value: number | null;
  kind: 'actual' | 'derived'; // derived = 実測そのものではない値
  label: string;
}

type ValuedPoint = Point & { value: number };

interface Projection {
  points: { year: number; value: number }[];
  rate: number; // 年平均変化率（小数）
  targetYear: number;
  assumption: string;
  notes: string[];
}

const NATIONAL = 'national';
const PREFECTURE_COUNT = 47;
const MAX_YEAR = 2100;
const SVG_NS = 'http://www.w3.org/2000/svg';
const AGING_PATTERN = /高齢化率|65歳以上人口(の)?割合/;
const STATUS_LABELS: Record<ObservationStatus, string> = {
  actual: '実測',
  assumption: '仮定',
  estimate: '推計',
  'ai-reference': 'AI参考',
  sample: 'サンプル',
};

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
  attributes: Record<string, string | number> = {},
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

const hasValue = (p: Point): p is ValuedPoint => p.value !== null && Number.isFinite(p.value);

function formatValue(value: number, metric: Metric): string {
  const digits = metric.key === 'population' ? 0 : 1;
  return `${value.toLocaleString('ja-JP', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}${metric.unit}`;
}

const formatRate = (rate: number): string =>
  `${rate > 0 ? '+' : ''}${(rate * 100).toFixed(2)}%`;

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function findMetric(datasets: Dataset[], key: MetricKey): Metric | null {
  const matches = (text: string): boolean =>
    key === 'aging'
      ? AGING_PATTERN.test(text)
      : text.includes('総人口') && !AGING_PATTERN.test(text) && !text.includes('割合');

  for (const dataset of datasets) {
    let observations = dataset.observations.filter((o) => matches(o.indicator));
    const single = new Set(dataset.observations.map((o) => o.indicator)).size === 1;

    if (observations.length === 0 && single && matches(dataset.datasetName)) {
      observations = dataset.observations;
    }
    if (observations.length > 0) {
      return {
        key,
        label: key === 'population' ? '総人口' : '高齢化率',
        unit: observations[0]?.unit ?? '',
        dataset,
        observations,
      };
    }
  }
  return null;
}

/**
 * 全国の系列は都道府県値から計算する。47都道府県がそろわない年は欠損。
 *  総人口: 合計
 *  高齢化率: 同じ年の総人口で重み付けした平均（公式の全国値とは一致しない場合がある）
 */
function nationalSeries(metric: Metric, population: Metric | null): Point[] {
  const weights = new Map<string, number>();
  for (const o of population?.observations ?? []) {
    if (o.value !== null) weights.set(`${o.areaCode}:${o.year}`, o.value);
  }

  const years = [...new Set(metric.observations.map((o) => o.year))].sort((a, b) => a - b);
  return years.map((year) => {
    const rows = metric.observations.filter((o) => o.year === year && o.areaCode !== '00000');
    let sum = 0;
    let weightSum = 0;
    let count = 0;
    const statuses = new Set<ObservationStatus>();

    for (const o of rows) {
      const weight = metric.key === 'aging' ? weights.get(`${o.areaCode}:${year}`) : 1;
      if (o.value === null || weight === undefined) continue;
      sum += o.value * weight;
      weightSum += weight;
      count++;
      statuses.add(o.status);
    }
    if (metric.key === 'aging') {
      for (const o of population?.observations ?? []) {
        if (o.year === year) statuses.add(o.status);
      }
    }

    const complete = count === PREFECTURE_COUNT && weightSum > 0;
    const value = complete ? (metric.key === 'aging' ? sum / weightSum : sum) : null;
    const others = [...statuses].filter((s) => s !== 'actual').map((s) => STATUS_LABELS[s]);
    const source = others.length > 0 ? `（${others.join('・')}を含む）` : '';

    return {
      year,
      value,
      kind: metric.key === 'population' && others.length === 0 ? 'actual' : 'derived',
      label: metric.key === 'population'
        ? `${others.length === 0 ? '実測' : '計算値'}（47都道府県の合計）${source}`
        : `概算（人口加重平均）${source}`,
    };
  });
}

function areaSeries(metric: Metric, areaCode: string): Point[] {
  return metric.observations
    .filter((o) => o.areaCode === areaCode)
    .sort((a, b) => a.year - b.year)
    .map((o) => ({
      year: o.year,
      value: o.value,
      kind: o.status === 'actual' ? 'actual' : 'derived',
      label: STATUS_LABELS[o.status],
    }));
}

function recentRate(history: ValuedPoint[], base: ValuedPoint): { rate: number; from: number } | null {
  // ちょうど10年前がなければ、それより前で最も近い年を使う
  const start = [...history].reverse().find((p) => p.year <= base.year - 10);

  if (!start || start.value <= 0 || base.value <= 0) return null;
  return { rate: (base.value / start.value) ** (1 / (base.year - start.year)) - 1, from: start.year };
}

/** 入力欄の空文字を0と解釈しない */
function readNumber(input: HTMLInputElement): number | null {
  const text = input.value.trim();
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function buildProjection(
  metric: Metric,
  history: ValuedPoint[],
  base: ValuedPoint,
  mode: Mode,
  targetYear: number | null,
  rateInput: number | null,
  targetValue: number | null,
): Projection | string {
  if (targetYear === null || !Number.isInteger(targetYear)
    || targetYear <= base.year || targetYear > MAX_YEAR) {
    return `目標年は${base.year + 1}〜${MAX_YEAR}の整数で入力してください。`;
  }
  if (base.value <= 0) return '基準値が0以下のため、変化率モデルは使えません。';

  const baseText = `${base.year}年の${base.kind === 'actual' ? '実測値' : base.label}`;
  let rate = 0;
  let assumption = '';

  if (mode === 'zero') {
    assumption = `${baseText}から変化率0%で推移すると仮定`;
  } else if (mode === 'recent') {
    const recent = recentRate(history, base);
    if (!recent) return '10年以上前のデータがないため、直近の平均変化率を計算できません。';
    rate = recent.rate;
    assumption = `${recent.from}〜${base.year}年の平均変化率（年${formatRate(rate)}）が`
      + `続くと仮定し、${baseText}から計算`;
  } else if (mode === 'rate') {
    if (rateInput === null || rateInput < -20 || rateInput > 20) {
      return '年平均変化率は-20〜20%の数値で入力してください。';
    }
    rate = rateInput / 100;
    assumption = `${baseText}から年平均${formatRate(rate)}で推移すると仮定`;
  } else {
    if (targetValue === null || targetValue <= 0
      || (metric.key === 'aging' && targetValue > 100)) {
      return metric.key === 'aging'
        ? '目標値は0より大きく100以下で入力してください。'
        : '目標値は0より大きい数値で入力してください。';
    }
    rate = (targetValue / base.value) ** (1 / (targetYear - base.year)) - 1;
    assumption = `${targetYear}年に${formatValue(targetValue, metric)}になると仮定`
      + `（${baseText}から年平均${formatRate(rate)}）`;
  }

  let capped = false;
  const points = Array.from({ length: targetYear - base.year }, (_, i) => {
    const year = base.year + i + 1;
    let value = base.value * (1 + rate) ** (year - base.year);
    if (metric.key === 'aging' && value > 100) {
      value = 100;
      capped = true;
    }
    return { year, value };
  });

  const notes: string[] = [];
  if (metric.key === 'aging') {
    notes.push('高齢化率の変化率は相対的な割合です（ポイントの増減ではありません）。');
  }
  if (capped) notes.push('計算値が100%を超えるため、100%で打ち切っています。');
  return { points, rate, targetYear, assumption, notes };
}

function niceTicks(min: number, max: number): number[] {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((m) => m * power >= raw) ?? 10) * power;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const count = Math.max(1, Math.round((end - start) / step));
  return Array.from({ length: count + 1 }, (_, i) => start + i * step);
}

function axisLabel(value: number, metric: Metric): string {
  if (metric.key === 'aging') return `${Number(value.toFixed(1))}%`;
  if (Math.abs(value) >= 1e8) return `${Number((value / 1e8).toFixed(3))}億`;
  if (Math.abs(value) >= 1e4) return `${Number((value / 1e4).toFixed(1)).toLocaleString('ja-JP')}万`;
  return value.toLocaleString('ja-JP');
}

function renderChart(
  metric: Metric,
  series: Point[],
  base: ValuedPoint,
  projection: Projection | null,
  title: string,
): SVGSVGElement {
  const width = 760;
  const height = 400;
  const margin = { top: 20, right: 30, bottom: 36, left: 90 };
  const history = series.filter(hasValue);
  const future = projection?.points ?? [];
  const all = [...history, ...future];
  const minYear = history[0]?.year ?? base.year;
  const maxYear = Math.max(projection?.targetYear ?? base.year, minYear + 1);
  const ticks = niceTicks(
    Math.min(...all.map((p) => p.value)),
    Math.max(...all.map((p) => p.value)),
  );
  const low = ticks[0] ?? 0;
  const high = ticks[ticks.length - 1] ?? 1;
  const x = (year: number): number =>
    margin.left + ((year - minYear) / (maxYear - minYear)) * (width - margin.left - margin.right);
  const y = (value: number): number =>
    height - margin.bottom - ((value - low) / (high - low || 1)) * (height - margin.top - margin.bottom);

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'simulation-chart',
    role: 'img',
    'aria-label': title,
  });

  for (const tick of ticks) {
    svg.append(
      svgEl('line', {
        x1: margin.left, x2: width - margin.right, y1: y(tick), y2: y(tick),
        class: 'simulation-grid',
      }),
      svgEl('text', {
        x: margin.left - 8, y: y(tick) + 4, 'text-anchor': 'end', class: 'simulation-axis',
      }, axisLabel(tick, metric)),
    );
  }
  const yearStep = maxYear - minYear > 80 ? 20 : maxYear - minYear > 30 ? 10 : 5;
  for (let year = Math.ceil(minYear / yearStep) * yearStep; year <= maxYear; year += yearStep) {
    svg.append(svgEl('text', {
      x: x(year), y: height - 12, 'text-anchor': 'middle', class: 'simulation-axis',
    }, String(year)));
  }

  // 実測側の線。欠損年では線を切り、実測でない区間は別の線種にする
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1];
    const b = series[i];
    if (!a || !b || !hasValue(a) || !hasValue(b)) continue;
    const kind = a.kind === 'actual' && b.kind === 'actual' ? 'actual' : 'derived';
    svg.append(svgEl('line', {
      x1: x(a.year), y1: y(a.value), x2: x(b.year), y2: y(b.value),
      class: `simulation-line-${kind}`,
    }));
  }
  for (const p of history) {
    const dot = svgEl('circle', {
      cx: x(p.year), cy: y(p.value), r: 2.5, class: `simulation-dot-${p.kind}`,
    });
    dot.append(svgEl('title', {}, `${p.year}年 ${formatValue(p.value, metric)}（${p.label}）`));
    svg.append(dot);
  }

  const last = future[future.length - 1];
  if (last) {
    svg.append(svgEl('polyline', {
      points: [base, ...future].map((p) => `${x(p.year)},${y(p.value)}`).join(' '),
      class: 'simulation-line-projection',
    }));
    const dot = svgEl('circle', {
      cx: x(last.year), cy: y(last.value), r: 4, class: 'simulation-dot-projection',
    });
    dot.append(svgEl('title', {}, `${last.year}年 ${formatValue(last.value, metric)}（推計）`));
    svg.append(dot);
  }

  return svg;
}

function renderTable(metric: Metric, series: Point[], projection: Projection | null): HTMLElement {
  const table = el('table', 'simulation-table');
  table.append(el('caption', '', `${metric.label}（5年刻みと基準年・目標年）`));
  const head = el('tr');
  for (const text of ['年', '値', '区分']) {
    const th = el('th', '', text);
    th.scope = 'col';
    head.append(th);
  }
  const thead = el('thead');
  thead.append(head);
  const body = el('tbody');

  const addRow = (year: number, value: number | null, label: string, className: string): void => {
    const row = el('tr', className);
    const th = el('th', '', `${year}年`);
    th.scope = 'row';
    row.append(
      th,
      el('td', '', value === null ? 'データなし' : formatValue(value, metric)),
      el('td', '', label),
    );
    body.append(row);
  };

  const lastYear = [...series].reverse().find(hasValue)?.year;
  for (const p of series) {
    if (p.year % 5 === 0 || p.year === series[0]?.year || p.year === lastYear) {
      addRow(p.year, p.value, p.label, `simulation-row-${p.kind}`);
    }
  }
  for (const p of projection?.points ?? []) {
    if (p.year % 5 === 0 || p.year === projection?.targetYear) {
      addRow(p.year, p.value, '推計（利用者の仮定による計算）', 'simulation-row-projection');
    }
  }
  table.append(thead, body);
  return table;
}

function renderSources(metrics: Metric[]): HTMLElement {
  const box = el('div', 'simulation-sources');
  box.append(el('h3', '', '出典'));
  for (const { dataset } of metrics) {
    box.append(el(
      'p',
      '',
      `${dataset.publisher}「${dataset.datasetName}」／ライセンス：${dataset.license}`
      + `／取得日：${dataset.retrievedAt}`,
    ));
    const href = safeHttpUrl(dataset.sourceUrl);
    if (href) {
      const link = el('a', 'simulation-link', href);
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      box.append(link);
    }
    box.append(el('p', '', dataset.description));
  }
  return box;
}

function renderMethod(): HTMLElement {
  const box = el('div', 'simulation-method');
  box.append(el('h3', '', 'データの区分と計算方法'));
  const list = el('ul');
  for (const text of [
    '実測データ：出典の統計から取得した値です（グラフの実線）。',
    '利用者の仮定：目標年、変化率、目標値など、あなたが選んだ条件です。',
    '計算による推計：仮定を当てはめて計算した将来値です（グラフの破線）。実測値ではありません。',
    'AIによる参考分析：このページでは使用していません。',
    '計算式：推計値 = 基準値 ×（1 + 年平均変化率）^（経過年数）。指数関数的な変化率モデルです。',
    '直近の平均変化率は、始点と終点の値から求めた幾何平均です。途中の年の増減は反映しません。',
    '出生・死亡・移動を分けて計算するコーホート計算ではありません。年齢構成の変化は考慮しません。',
    '国立社会保障・人口問題研究所などが公表する公式の将来推計人口とは異なります。',
    '指標ごとに別々に計算するため、総人口と高齢化率の推計どうしの整合性はありません。',
    '全国の値は都道府県の値から計算しています。高齢化率の全国値は人口加重平均による概算です。',
  ]) {
    list.append(el('li', '', text));
  }
  box.append(list);
  return box;
}

function field(labelText: string, control: HTMLElement): HTMLLabelElement {
  const label = el('label', 'simulation-field');
  label.append(el('span', '', labelText), control);
  return label;
}

function fillSelect(select: HTMLSelectElement, options: [string, string][]): void {
  select.replaceChildren(...options.map(([value, text]) => {
    const option = el('option', '', text);
    option.value = value;
    return option;
  }));
}

function numberInput(step: string, value = ''): HTMLInputElement {
  const input = el('input', 'simulation-input');
  input.type = 'number';
  input.step = step;
  input.value = value;
  return input;
}

export function renderSimulation(container: HTMLElement, datasets: Dataset[]): void {
  const section = el('section', 'simulation-section');
  section.append(el('h2', '', '将来シミュレーション'));
  container.replaceChildren(section);

  const population = findMetric(datasets, 'population');
  const metrics = [population, findMetric(datasets, 'aging')]
    .filter((m): m is Metric => m !== null);
  const first = metrics[0];
  if (!first) {
    section.append(el('p', '', '利用できるデータがありません。'));
    return;
  }

  const areas = new Map<string, string>();
  for (const metric of metrics) {
    for (const o of metric.observations) {
      if (o.areaCode !== '00000') areas.set(o.areaCode, o.areaName);
    }
  }

  const areaSelect = el('select', 'simulation-input');
  fillSelect(areaSelect, [
    [NATIONAL, '全国（都道府県から計算）'],
    ...[...areas].sort(([a], [b]) => a.localeCompare(b)),
  ]);
  const metricSelect = el('select', 'simulation-input');
  fillSelect(metricSelect, metrics.map((m) => [m.key, m.label]));
  const modeSelect = el('select', 'simulation-input');
  fillSelect(modeSelect, [
    ['recent', '直近10年の平均変化率が続く'],
    ['zero', '変化率0%'],
    ['rate', '年平均変化率を指定'],
    ['target', '目標年の値を指定'],
  ]);
  const yearInput = numberInput('1', '2050');
  const rateInput = numberInput('0.1', '-0.5');
  const valueInput = numberInput('any');
  const rateField = field('年平均変化率（%）', rateInput);
  const valueField = field('目標年の値', valueInput);

  const form = el('div', 'simulation-form');
  form.append(
    field('地域', areaSelect),
    field('指標', metricSelect),
    field('仮定の種類', modeSelect),
    field('目標年', yearInput),
    rateField,
    valueField,
  );

  const output = el('div', 'simulation-output');
  section.append(form, output, renderMethod(), renderSources(metrics));

  const update = (): void => {
    const metric = metrics.find((m) => m.key === metricSelect.value) ?? first;
    const mode = modeSelect.value as Mode;
    rateField.hidden = mode !== 'rate';
    valueField.hidden = mode !== 'target';
    const valueCaption = valueField.querySelector('span');
    if (valueCaption) valueCaption.textContent = `目標年の値（${metric.unit}）`;
    output.replaceChildren();

    if (metric.observations.some((o) => o.status === 'sample')) {
      output.append(el('p', 'simulation-warning', '注意：サンプルデータが含まれます。実在の統計値ではありません。'));
    }

    const series = areaSelect.value === NATIONAL
      ? nationalSeries(metric, population)
      : areaSeries(metric, areaSelect.value);
    const history = series.filter(hasValue);
    const base = history[history.length - 1];
    if (!base) {
      output.append(el('p', 'simulation-error', 'この地域・指標はデータなしです。'));
      return;
    }

    const result = buildProjection(
      metric, history, base, mode,
      readNumber(yearInput), readNumber(rateInput), readNumber(valueInput),
    );
    const projection = typeof result === 'string' ? null : result;
    const areaName = areaSelect.selectedOptions[0]?.textContent ?? '';

    const title = `${areaName}の${metric.label}`;
    output.append(el('h3', '', title));

    const latestYear = series[series.length - 1]?.year;
    if (latestYear !== base.year) {
      output.append(el('p', '', `${latestYear}年はデータなしのため、${base.year}年を基準にしています。`));
    }

    if (projection) {
      const last = projection.points[projection.points.length - 1];
      const summary = el('div', 'simulation-summary');
      summary.append(
        el('span', 'simulation-badge', '推計'),
        el('strong', '', last
          ? ` ${last.year}年：${formatValue(last.value, metric)}`
          : ''),
        el('p', '', `仮定：${projection.assumption}`),
        ...projection.notes.map((note) => el('p', '', note)),
      );
      output.append(summary);
    } else if (typeof result === 'string') {
      const error = el('p', 'simulation-error', result);
      error.setAttribute('role', 'alert');
      output.append(error);
    }

    const legend = el('div', 'simulation-legend');
    const kinds = new Set(history.map((p) => p.kind));
    if (kinds.has('actual')) legend.append(el('span', 'simulation-key-actual', '実測'));
    if (kinds.has('derived')) legend.append(el('span', 'simulation-key-derived', '概算・公的推計など'));
    if (projection) legend.append(el('span', 'simulation-key-projection', '推計（あなたの仮定）'));

    output.append(
      legend,
      renderChart(metric, series, base, projection, title),
      el('p', 'simulation-note', '縦軸は0から始まらない場合があります。'),
      renderTable(metric, series, projection),
    );
  };

  metricSelect.addEventListener('change', () => {
    valueInput.value = ''; // 単位が変わるため
    update();
  });
  for (const control of [areaSelect, modeSelect]) control.addEventListener('change', update);
  for (const input of [yearInput, rateInput, valueInput]) input.addEventListener('input', update);
  update();
}
