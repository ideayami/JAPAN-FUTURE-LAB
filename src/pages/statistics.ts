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

function renderTable(rows: Observation[], caption: string): HTMLElement {
  const sorted = [...rows].sort((a, b) => {
    if (hasValue(a) && hasValue(b)) return b.value - a.value || a.areaCode.localeCompare(b.areaCode);
    if (hasValue(a)) return -1;
    if (hasValue(b)) return 1;
    return a.areaCode.localeCompare(b.areaCode);
  });
  const max = sorted.reduce((m, o) => (hasValue(o) ? Math.max(m, o.value) : m), 0);

  const table = el('table', 'statistics-table');
  table.append(el('caption', 'statistics-caption', caption));

  const headRow = el('tr');
  for (const title of ['順位', '都道府県', '値', 'グラフ', '区分']) {
    const th = el('th', '', title);
    th.scope = 'col';
    headRow.append(th);
  }

  const thead = el('thead');
  thead.append(headRow);

  const tbody = el('tbody');
  let rank = 0;
  let previous: number | null = null;

  sorted.forEach((o, index) => {
    const row = el('tr');
    const barCell = el('td', 'statistics-bar-cell');
    let rankText = '—';
    let valueText = 'データなし';

    if (hasValue(o)) {
      // 同じ値は同じ順位
      if (o.value !== previous) rank = index + 1;
      previous = o.value;
      rankText = String(rank);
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
  let indicator = '';
  let year: number | null = null;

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

    const focused = controls.contains(document.activeElement)
      ? [...controls.querySelectorAll('select')].indexOf(document.activeElement as HTMLSelectElement)
      : -1;
    controls.replaceChildren();

    if (datasets.length > 1) {
      controls.append(createSelect(
        'データセット',
        datasets.map((d, i) => ({ value: String(i), label: d.datasetName })),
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
    body.append(
      rows.length > 0
        ? renderTable(rows, `${year}年の${indicator}（値の降順）`)
        : el('p', 'statistics-empty', 'データなし'),
    );
  };

  update();
}
