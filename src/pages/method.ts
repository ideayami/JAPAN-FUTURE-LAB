/**
 * データ・算出方法画面の描画。
 * 原案: Claude（2026-12-17）。
 */
import type { Dataset, ObservationStatus } from '../data/types';

const STATUS_INFO: Record<ObservationStatus, [string, string]> = {
  actual: ['実測', '出典の統計から取得した値です。総人口には、国勢調査以外の年の公的な人口推計が含まれる場合があります。'],
  assumption: ['仮定', 'シミュレーションで利用者が選んだ条件（目標年、変化率、目標値など）です。'],
  estimate: ['推計', '計算や推計で求めた値で、実測値ではありません。'],
  'ai-reference': ['AI参考', 'AIが出力した参考情報です。事実の確認や公式な判断の代わりにはなりません。'],
  sample: ['サンプル', '表示確認用の値で、実在の統計値ではありません。'],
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

function externalLink(value: string): HTMLElement {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      const link = el('a', 'method-link', url.href);
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      return link;
    }
  } catch {
    // URLでなければ文字列として表示する
  }
  return el('span', '', value || '記載なし');
}

function block(title: string, ...children: Node[]): HTMLElement {
  const node = el('section', 'method-block');
  node.append(el('h3', 'method-heading', title), ...children);
  return node;
}

function bulletList(items: string[]): HTMLUListElement {
  const list = el('ul', 'method-list');
  list.append(...items.map((text) => el('li', '', text)));
  return list;
}

function datasetCard(dataset: Dataset): HTMLElement {
  const card = el('article', 'method-card');
  const list = el('dl', 'method-meta');
  const add = (term: string, content: string | Node): void => {
    const detail = el('dd');
    detail.append(content);
    list.append(el('dt', '', term), detail);
  };

  const years = [...new Set(dataset.observations.map((o) => o.year))].sort((a, b) => a - b);
  const statuses = [...new Set(dataset.observations.map((o) => STATUS_INFO[o.status][0]))];
  const missing = dataset.observations.filter((o) => o.value === null).length;

  add('出典', dataset.publisher || '記載なし');
  add('出典URL', externalLink(dataset.sourceUrl));
  add('ライセンス', dataset.license || '記載なし');
  add('取得日', dataset.retrievedAt || '記載なし');
  add('更新日', dataset.updatedAt || '記載なし');
  add('収録年', years.length > 0 ? `${years[0]}〜${years[years.length - 1]}年` : 'データなし');
  add('データ区分', statuses.join('、') || 'データなし');
  add('欠損', `${missing.toLocaleString('ja-JP')}件（0ではなく「データなし」と扱います）`);

  card.append(
    el('h4', 'method-card-title', dataset.datasetName),
    list,
    el('p', 'method-description', dataset.description),
  );
  return card;
}

export function renderMethod(container: HTMLElement, datasets: Dataset[]): void {
  const root = el('section', 'method-section');
  root.append(el('h2', '', 'データ・算出方法'));

  const data: Node[] = datasets.length > 0
    ? datasets.map(datasetCard)
    : [el('p', '', '読み込まれたデータセットはありません。')];
  if (datasets.some((d) => d.sourceUrl.includes('dashboard.e-stat.go.jp'))) {
    data.push(el('p', 'method-credit',
      'このサービスは、統計ダッシュボードのAPI機能を使用していますが、サービスの内容は総務省統計局によって保証されたものではありません。'));
  }

  const statuses = el('dl', 'method-meta');
  for (const [label, description] of Object.values(STATUS_INFO)) {
    statuses.append(el('dt', '', label), el('dd', '', description));
  }

  root.append(
    block('統計データの出典', ...data),
    block(
      '地図の出典',
      el('p', '', '「国土数値情報（行政区域データ）」（国土交通省）を加工して作成しています。'),
      externalLink('https://nlftp.mlit.go.jp/ksj/'),
      bulletList([
        '表示を軽くするため形状を間引いています。面積や境界の厳密な確認には使えません。',
        '南西諸島と小笠原諸島は別枠で表示し、一部の遠い離島は省略しています。',
        '色分けは指標ごとの全年の値の分位数で区切り、値がない地域は灰色で表示します。',
      ]),
    ),
    block(
      'シミュレーションの計算方法と限界',
      el('p', 'method-formula', '推計値 = 基準値 ×（1 + 年平均変化率）^（基準年からの経過年数）'),
      bulletList([
        '基準値は、値がある最新の年の値です。',
        '「直近10年の平均変化率」は、基準年と、その10年以上前で最も近い年の値から求めた幾何平均です。',
        '目標年の値を指定した場合は、基準値からその値に至る年平均変化率を逆算します。',
        '高齢化率の変化率は相対的な割合で、100%を上限にします。',
        '全国の総人口は47都道府県の合計、全国の高齢化率は人口で重み付けした平均による概算です。',
        '出生・死亡・移動を分けるコーホート計算ではなく、公式の将来推計人口とは異なります。',
        '指標ごとに別々に計算するため、指標どうしの整合性は保証されません。',
      ]),
    ),
    block('データ区分', statuses),
    block(
      'コミュニティのモデレーション方針',
      bulletList([
        '投稿は「確認待ち」で保存し、管理者が承認するまで公開しません。',
        '運営者がAIサービスで一次チェックを行い、結果を参考情報として記録します。未実施の場合は「未実施」と扱います。',
        'AIの判定だけで公開・却下が自動で決まることはありません。AIは誤ることがあります。',
        '公開された投稿は通報でき、管理者が確認して必要に応じて非表示にします。',
        '承認は、投稿内容が事実であることを保証するものではありません。',
        '電話番号やメールアドレスらしき投稿は受け付けません。自動判定は完全ではないため、個人情報は書かないでください。',
        '迷惑投稿対策のため、IPアドレスはハッシュ化して記録します。',
      ]),
    ),
    block(
      '無料運用の条件',
      bulletList([
        '有料APIと有料ライブラリは使用しません。',
        'サイトはGitHub Pages、投稿の保存はCloudflare WorkersとD1の無料枠で運用します。',
        '無料枠を超えた場合、投稿や一覧表示などの機能は、枠が回復するか対応するまで停止します。',
      ]),
    ),
  );
  container.replaceChildren(root);
}
