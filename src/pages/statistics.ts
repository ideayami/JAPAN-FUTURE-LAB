/**
 * 統計データセクションの描画。
 * 原案: Claude（2026-12-17）。import先のみ実構成に合わせて修正。
 * 文字列はすべて textContent で入れ、未検証文字列を innerHTML に入れない。
 * 欠損値（null）は「データなし」と表示し、棒グラフでは0として描かない。
 */
import type { Dataset, Observation, ObservationStatus } from '../data/types';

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

function statusBadge(status: ObservationStatus): HTMLSpanElement {
  return el('span', `statistics-badge statistics-badge-${status}`, STATUS_LABELS[status]);
}

function createSelect(
  labelText: string,
  options: { value: string; label: string }[],
  selected: string,
  onChange: (value: string) => void,
): HTMLLabelElement {
  const label = el('label', 'statistics-control');
  const select = el('select', 'statistics-select');
  for (const option of options) {
    const node = el('option', '', option.label);
    node.value = option.value;
    select.append(node);
  }
  select.value = selected;
  select.addEventListener('change', () => onChange(select.value));
  label.append(el('span', '', labelText), select);
  return label;
}

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function hasValue(o: Observation): o is Observation & { value: number } {
  return typeof o.value === 'number' && Number.isFinite(o.value);
}

function formatChange(current: Observation, previous: Observation | undefined): string {
  if (!hasValue(current) || !previous || !hasValue(previous)) return '—';
  const diff = current.value - previous.value;
  const sign = diff > 0 ? '+' : '';
  const formatted = `${sign}${diff.toLocaleString('ja-JP', { maximumFractionDigits: 2 })} ${current.unit}`;
  const percent =
    current.unit !== '%' && previous.value > 0
      ? `（${sign}${((diff / previous.value) * 100).toFixed(1)}%）`
      : '';
  return `${formatted}${percent}（${previous.year}年比）`;
}

function renderSummary(rows: Observation[]): HTMLElement | null {
  const values = rows.filter(hasValue).sort((a, b) => b.value - a.value);
  if (values.length === 0) return null;
  const max = values[0]!;
  const min = values[values.length - 1]!;
  const median = values[Math.floor(values.length / 2)]!;
  const fmt = (o: Observation & { value: number }) =>
    `${o.areaName} ${o.value.toLocaleString('ja-JP')} ${o.unit}`;
  return el(
    'p',
    'statistics-summary',
    `値がある都道府県: ${values.length}件 ／ 最大: ${fmt(max)} ／ 中央値: ${fmt(median)} ／ 最小: ${fmt(min)}`,
  );
}

function downloadCsv(
  dataset: Dataset,
  indicator: string,
  year: number | null,
  rows: Observation[],
  previousByArea: Map<string, Observation>,
): void {
  const esc = (v: string | number | null) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const lines = [
    ['データセット', '指標', '年', '都道府県コード', '都道府県', '値', '単位', '区分', '前回年', '前回値', '増減', '出典', '出典URL', 'ライセンス'].map(esc).join(','),
    ...rows.map((o) => {
      const prev = previousByArea.get(o.areaCode);
      const diff = hasValue(o) && prev && hasValue(prev) ? o.value - prev.value : null;
      return [
        dataset.datasetName, indicator, o.year, o.areaCode, o.areaName, o.value, o.unit,
        STATUS_LABELS[o.status], prev?.year ?? null, prev?.value ?? null, diff,
        dataset.publisher, dataset.sourceUrl, dataset.license,
      ].map(esc).join(',');
    }),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${dataset.datasetId}-${year ?? 'all'}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function renderMeta(dataset: Dataset, shown: Observation[]): HTMLElement {
  const box = el('div', 'statistics-meta');
  const list = el('dl', 'statistics-meta-list');

  const add = (term: string, content: Node | string): void => {
    const detail = el('dd');
    detail.append(content);
    list.append(el('dt', '', term), detail);
  };

  add('出典', dataset.publisher || '記載なし');

  const href = safeHttpUrl(dataset.sourceUrl);
  if (href) {
    const link = el('a', 'statistics-link', href);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    add('出典URL', link);
  } else {
    add('出典URL', dataset.sourceUrl || '記載なし');
  }

  add('ライセンス', dataset.license || '記載なし');
  add('取得日', dataset.retrievedAt || '記載なし');
  add('更新日', dataset.updatedAt || '記載なし');

  const badges = el('span', 'statistics-badges');
  for (const status of new Set(shown.map((o) => o.status))) {
    badges.append(statusBadge(status));
  }
  add('データ区分', badges);

  box.append(list, el('p', 'statistics-description', dataset.description));
  return box;
}

type SortOrder = 'desc' | 'asc' | 'area';

const SORT_LABELS: Record<SortOrder, string> = {
  desc: '値の降順',
  asc: '値の昇順',
  area: '都道府県順',
};

function renderTable(
  rows: Observation[],
  caption: string,
  previousByArea: Map<string, Observation>,
  sortOrder: SortOrder,
): HTMLElement {
  // 順位は表示順によらず値の降順で決める。同じ値は同じ順位。
  const byValueDesc = [...rows].sort((a, b) => {
    if (hasValue(a) && hasValue(b)) return b.value - a.value || a.areaCode.localeCompare(b.areaCode);
    if (hasValue(a)) return -1;
    if (hasValue(b)) return 1;
    return a.areaCode.localeCompare(b.areaCode);
  });
  const rankByArea = new Map<string, number>();
  let currentRank = 0;
  let previousValue: number | null = null;
  byValueDesc.forEach((o, index) => {
    if (!hasValue(o)) return;
    if (o.value !== previousValue) currentRank = index + 1;
    previousValue = o.value;
    rankByArea.set(o.areaCode, currentRank);
  });

  const sorted =
    sortOrder === 'desc'
      ? byValueDesc
      : sortOrder === 'asc'
        ? [...rows].sort((a, b) => {
            if (hasValue(a) && hasValue(b)) return a.value - b.value || a.areaCode.localeCompare(b.areaCode);
            if (hasValue(a)) return -1;
            if (hasValue(b)) return 1;
            return a.areaCode.localeCompare(b.areaCode);
          })
        : [...rows].sort((a, b) => a.areaCode.localeCompare(b.areaCode));
  const max = byValueDesc.reduce((m, o) => (hasValue(o) ? Math.max(m, o.value) : m), 0);

  const table = el('table', 'statistics-table');
  table.append(el('caption', 'statistics-caption', caption));

  const headRow = el('tr');
  for (const title of ['順位', '都道府県', '値', '前回比', 'グラフ', '区分']) {
    const th = el('th', '', title);
    th.scope = 'col';
    headRow.append(th);
  }

  const thead = el('thead');
  thead.append(headRow);

  const tbody = el('tbody');

  sorted.forEach((o) => {
    const row = el('tr');
    const barCell = el('td', 'statistics-bar-cell');
    let rankText = '—';
    let valueText = 'データなし';

    if (hasValue(o)) {
      rankText = String(rankByArea.get(o.areaCode) ?? '—');
      valueText = `${o.value.toLocaleString('ja-JP')} ${o.unit}`;

      const track = el('div', 'statistics-bar-track');
      track.setAttribute('aria-hidden', 'true');
      const bar = el('div', 'statistics-bar');
      bar.style.width = `${max > 0 ? Math.max(0, (o.value / max) * 100) : 0}%`;
      track.append(bar);
      barCell.append(track);
    }

    const name = el('th', '', o.areaName);
    name.scope = 'row';
    const statusCell = el('td');
    statusCell.append(statusBadge(o.status));

    row.append(
      el('td', 'statistics-rank', rankText),
      name,
      el('td', hasValue(o) ? 'statistics-value' : 'statistics-missing', valueText),
      el('td', 'statistics-change', formatChange(o, previousByArea.get(o.areaCode))),
      barCell,
      statusCell,
    );
    tbody.append(row);
  });

  table.append(thead, tbody);
  const wrapper = el('div', 'statistics-table-wrapper');
  wrapper.append(table);
  return wrapper;
}

export function renderStatistics(container: HTMLElement, datasets: Dataset[]): void {
  const section = el('section', 'statistics-section');
  section.append(el('h2', 'statistics-title', '統計データ'));
  const controls = el('div', 'statistics-controls');
  const body = el('div', 'statistics-body');
  section.append(controls, body);
  container.replaceChildren(section);

  if (datasets.length === 0) {
    body.append(el('p', 'statistics-empty', '表示できるデータセットがありません。'));
    return;
  }

  let datasetIndex = 0;
  let category = 'すべて';
  let indicator = '';
  let year: number | null = null;
  let sortOrder: SortOrder = 'desc';

  const update = (): void => {
    const dataset = datasets[datasetIndex];
    if (!dataset) return;

    const indicators = [...new Set(dataset.observations.map((o) => o.indicator))];
    if (!indicators.includes(indicator)) indicator = indicators[0] ?? '';
    const byIndicator = dataset.observations.filter((o) => o.indicator === indicator);

    const years = [...new Set(byIndicator.map((o) => o.year))].sort((a, b) => b - a);
    if (year === null || !years.includes(year)) {
      // 値がある最新の年を初期表示にする
      year = years.find((y) => byIndicator.some((o) => o.year === y && hasValue(o))) ?? years[0] ?? null;
    }
    const rows = byIndicator.filter((o) => o.year === year);
    const previousByArea = new Map<string, Observation>();
    if (year !== null) {
      for (const o of byIndicator) {
        if (o.year >= year || !hasValue(o)) continue;
        const existing = previousByArea.get(o.areaCode);
        if (!existing || o.year > existing.year) previousByArea.set(o.areaCode, o);
      }
    }

    const focused = controls.contains(document.activeElement)
      ? [...controls.querySelectorAll('select')].indexOf(document.activeElement as HTMLSelectElement)
      : -1;
    controls.replaceChildren();

    const categories = ['すべて', ...new Set(datasets.map((d) => d.category))];
    if (categories.length > 2) {
      controls.append(createSelect(
        'カテゴリ',
        categories.map((c) => ({ value: c, label: c })),
        category,
        (value) => {
          category = value;
          const first = datasets.findIndex(
            (d) => category === 'すべて' || d.category === category,
          );
          if (first >= 0) datasetIndex = first;
          indicator = '';
          year = null;
          update();
        },
      ));
    }
    if (datasets.length > 1) {
      controls.append(createSelect(
        'データセット',
        datasets
          .map((d, i) => ({ value: String(i), label: d.datasetName, category: d.category }))
          .filter((o) => category === 'すべて' || o.category === category),
        String(datasetIndex),
        (value) => {
          datasetIndex = Number(value);
          indicator = '';
          year = null;
          update();
        },
      ));
    }
    if (indicators.length > 1) {
      controls.append(createSelect(
        '指標',
        indicators.map((i) => ({ value: i, label: i })),
        indicator,
        (value) => {
          indicator = value;
          year = null;
          update();
        },
      ));
    }
    if (years.length > 1) {
      controls.append(createSelect(
        '年',
        years.map((y) => ({ value: String(y), label: `${y}年` })),
        String(year),
        (value) => {
          year = Number(value);
          update();
        },
      ));
    }
    controls.append(createSelect(
      '並び順',
      (Object.keys(SORT_LABELS) as SortOrder[]).map((value) => ({
        value,
        label: SORT_LABELS[value],
      })),
      sortOrder,
      (value) => {
        sortOrder = value as SortOrder;
        update();
      },
    ));
    if (focused >= 0) controls.querySelectorAll('select')[focused]?.focus();

    body.replaceChildren(el('h3', 'statistics-subtitle', dataset.datasetName));

    if (dataset.observations.some((o) => o.status === 'sample')) {
      const warning = el(
        'p',
        'statistics-warning',
        '注意：このデータセットにはサンプルデータが含まれます。実在の統計値として利用しないでください。',
      );
      warning.setAttribute('role', 'alert');
      body.append(warning);
    }

    body.append(renderMeta(dataset, rows));
    const summary = renderSummary(rows);
    if (summary) body.append(summary);
    if (rows.length > 0) {
      const csvButton = el('button', 'statistics-csv-button', '表示中の表をCSVでダウンロード（出典付き）');
      csvButton.type = 'button';
      csvButton.addEventListener('click', () =>
        downloadCsv(dataset, indicator, year, rows, previousByArea),
      );
      body.append(csvButton);
    }
    body.append(
      rows.length > 0
        ? renderTable(
            rows,
            `${year}年の${indicator}（${SORT_LABELS[sortOrder]}）`,
            previousByArea,
            sortOrder,
          )
        : el('p', 'statistics-empty', 'データなし'),
    );
  };

  update();
}
