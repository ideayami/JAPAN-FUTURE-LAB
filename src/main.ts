import './style.css';
import { renderHeader } from './components/header';
import { STATUS_LABELS, type Dataset } from './data/types';
import { formatValue } from './utils/format';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) {
  throw new Error('#app が見つかりません');
}

app.innerHTML = `
  ${renderHeader()}
  <main>
    <section id="home" class="hero">
      <h1>JAPAN FUTURE LAB</h1>
      <p class="hero-lead">
        日本全国の社会問題・地域課題・統計データを可視化し、
        誰もが課題や解決策を投稿し、将来の日本をシミュレーションできる公開プラットフォームです。
      </p>
      <p>
        架空の数値ではなく、政府・自治体などが公開する実際の統計データを基礎に、
        日本の現状と未来を考えます。データの出典・算出方法もすべて公開します。
      </p>
      <div class="hero-links">
        <a class="card-link" href="#map">
          <strong>日本地図</strong>
          <span>都道府県別の人口・高齢化率・地域課題を見る</span>
        </a>
        <a class="card-link" href="#statistics">
          <strong>統計データ</strong>
          <span>人口・住宅・交通・経済・教育・医療福祉のデータを見る</span>
        </a>
        <a class="card-link" href="#simulation">
          <strong>シミュレーション</strong>
          <span>人口変化や政策による将来の変化を試算する</span>
        </a>
        <a class="card-link" href="#community">
          <strong>課題・解決策</strong>
          <span>地域課題と解決策を投稿し、議論する</span>
        </a>
      </div>
    </section>

    <section id="map" class="panel">
      <h2>日本地図</h2>
      <p>都道府県別の人口・高齢化率・地域課題を表示します。（Phase 3で実装予定）</p>
    </section>

    <section id="statistics" class="panel">
      <h2>統計データ</h2>
      <p>
        人口・住宅・交通・経済・教育・医療福祉の統計データを、地域別比較と年次推移で表示します。
        現在はデータ形式の確認用サンプルを表示しています。サンプルの数値は実在の統計値ではありません。
      </p>
      <div id="dataset-sample" aria-live="polite">サンプルデータを読み込んでいます…</div>
    </section>

    <section id="community" class="panel">
      <h2>課題・解決策コミュニティ</h2>
      <p>
        地域課題・解決策の投稿と議論の場です。投稿はAIによる一次チェックと通報・管理者確認を経て扱います。
        （Phase 5で実装予定）
      </p>
    </section>

    <section id="simulation" class="panel">
      <h2>シミュレーション</h2>
      <p>
        人口変化・少子高齢化・地域経済・住宅需要・交通需要・地域活性化・政策による変化を試算します。
        実際の統計データ、利用者の仮定、計算による推計値、AIによる参考分析は区別して表示します。
        （Phase 4で実装予定）
      </p>
    </section>

    <section id="method" class="panel">
      <h2>データ・算出方法</h2>
      <ul>
        <li>データの出典・更新日・利用条件をデータセットごとに明記します。</li>
        <li>欠損値は0ではなく「データなし」として扱います。</li>
        <li>推計値を実際の統計値のように表示しません。</li>
        <li>開発方針とデータの出典も公開します。</li>
      </ul>
    </section>
  </main>
  <footer class="site-footer">
    <p>JAPAN FUTURE LAB — 実際の統計データに基づき、誰でも内容を理解できる公共性の高いプラットフォームを目指します。</p>
  </footer>
`;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function renderSampleDataset(): Promise<void> {
  const container = document.querySelector<HTMLDivElement>('#dataset-sample');
  if (!container) return;

  try {
    const response = await fetch('./data/statistics/population.json');
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const dataset = (await response.json()) as Dataset;
    const rows = dataset.observations
      .map(
        (obs) => `
          <tr>
            <td>${escapeHtml(obs.areaName)}</td>
            <td>${obs.year}</td>
            <td>${escapeHtml(obs.indicator)}</td>
            <td>${escapeHtml(formatValue(obs.value, obs.unit))}</td>
            <td>${escapeHtml(STATUS_LABELS[obs.status])}</td>
          </tr>`,
      )
      .join('');

    container.innerHTML = `
      <h3>${escapeHtml(dataset.datasetName)}</h3>
      <p>${escapeHtml(dataset.description)}</p>
      <table>
        <thead>
          <tr><th>地域</th><th>年</th><th>指標</th><th>値</th><th>区分</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="dataset-meta">
        出典: ${escapeHtml(dataset.publisher)} ／ 利用条件: ${escapeHtml(dataset.license)}
        ／ 取得日: ${escapeHtml(dataset.retrievedAt)} ／ 更新日: ${escapeHtml(dataset.updatedAt)}
      </p>
    `;
  } catch (error) {
    // 読み込み失敗を成功したことにせず、正直に表示する。
    container.textContent = `サンプルデータの読み込みに失敗しました: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
}

void renderSampleDataset();
