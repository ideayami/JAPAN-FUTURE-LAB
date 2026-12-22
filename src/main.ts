import './style.css';
import { renderHeader } from './components/header';
import type { Dataset } from './data/types';
import { renderStatistics } from './pages/statistics';
import { renderMap, type PrefectureGeoJson } from './pages/map';
import { renderSimulation } from './pages/simulation';
import { renderCommunity } from './pages/community';
import { renderMethod } from './pages/method';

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
          <span id="hero-map-count">都道府県別の人口・高齢化率などの実データを見る</span>
        </a>
        <a class="card-link" href="#statistics">
          <strong>統計データ</strong>
          <span id="hero-statistics-count">人口・世帯・教育・安全・医療福祉などの実データを見る</span>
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
      <div id="map-root" aria-live="polite">日本地図を読み込んでいます…</div>
    </section>

    <section id="statistics" class="panel">
      <div id="statistics-root" aria-live="polite">統計データを読み込んでいます…</div>
    </section>

    <section id="community" class="panel">
      <div id="community-root"></div>
    </section>

    <section id="simulation" class="panel">
      <div id="simulation-root" aria-live="polite">シミュレーションを読み込んでいます…</div>
    </section>

    <section id="method" class="panel">
      <div id="method-root" aria-live="polite">データ・算出方法を読み込んでいます…</div>
    </section>
  </main>
  <footer class="site-footer">
    <p>JAPAN FUTURE LAB — 実際の統計データに基づき、誰でも内容を理解できる公共性の高いプラットフォームを目指します。</p>
  </footer>
`;

const DATASET_FILES = [
  './data/statistics/population.json',
  './data/statistics/aging.json',
  './data/statistics/births.json',
  './data/statistics/deaths.json',
  './data/statistics/vacant-houses.json',
  './data/statistics/doctors.json',
  './data/statistics/housing.json',
  './data/statistics/transportation.json',
  './data/statistics/marriages.json',
  './data/statistics/divorces.json',
  './data/statistics/hospitals.json',
  './data/statistics/hospital-beds.json',
  './data/statistics/job-openings-ratio.json',
  './data/statistics/waiting-children.json',
  './data/statistics/establishments.json',
  './data/statistics/households.json',
  './data/statistics/elementary-schools.json',
  './data/statistics/penal-code-offenses.json',
  './data/statistics/public-assistance-elderly.json',
  './data/statistics/employees.json',
  './data/statistics/junior-high-schools.json',
  './data/statistics/high-schools.json',
  './data/statistics/dentists.json',
  './data/statistics/pharmacists.json',
];

async function loadStatistics(): Promise<void> {
  const container = document.querySelector<HTMLDivElement>('#statistics-root');
  if (!container) return;

  // 全データセットを並行して読み込む。順序は DATASET_FILES の順に保つ。
  const results = await Promise.allSettled(
    DATASET_FILES.map(async (path) => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()) as Dataset;
    }),
  );
  const datasets: Dataset[] = [];
  const failures: string[] = [];
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      datasets.push(result.value);
    } else {
      // 読み込み失敗を成功したことにせず、正直に表示する。
      const error: unknown = result.reason;
      failures.push(
        `${DATASET_FILES[index]}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });

  // 入口カードの指標数・件数は、実際に読み込めたデータから表示する
  // （固定文だとデータ追加のたびに古くなるため）。
  const totalObservations = datasets.reduce(
    (sum, dataset) => sum + dataset.observations.length,
    0,
  );
  const mapCount = document.querySelector<HTMLSpanElement>('#hero-map-count');
  if (mapCount && datasets.length > 0) {
    mapCount.textContent = `都道府県別の人口・高齢化率など${datasets.length}指標の実データを見る`;
  }
  const statisticsCount =
    document.querySelector<HTMLSpanElement>('#hero-statistics-count');
  if (statisticsCount && datasets.length > 0) {
    statisticsCount.textContent =
      `人口・世帯・教育・安全・医療福祉など${datasets.length}指標・` +
      `${totalObservations.toLocaleString('ja-JP')}件の実データを見る`;
  }

  if (datasets.length === 0) {
    container.textContent = `統計データの読み込みに失敗しました: ${failures.join(' / ')}`;
    return;
  }
  renderStatistics(container, datasets);
  void loadMap(datasets);
  const simRoot = document.querySelector<HTMLDivElement>('#simulation-root');
  if (simRoot) renderSimulation(simRoot, datasets);
  const methodRoot = document.querySelector<HTMLDivElement>('#method-root');
  if (methodRoot) renderMethod(methodRoot, datasets);
  if (failures.length > 0) {
    const note = document.createElement('p');
    note.textContent = `一部のデータセットを読み込めませんでした: ${failures.join(' / ')}`;
    container.append(note);
  }
}

void loadStatistics();

async function loadMap(datasets: Dataset[]): Promise<void> {
  const container = document.querySelector<HTMLDivElement>('#map-root');
  if (!container) return;
  try {
    const response = await fetch('./data/geography/prefectures.geojson');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const geojson = (await response.json()) as PrefectureGeoJson;
    renderMap(container, datasets, geojson);
  } catch (error) {
    container.textContent = `日本地図の読み込みに失敗しました: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
}

const communityRoot = document.querySelector<HTMLDivElement>('#community-root');
if (communityRoot) {
  renderCommunity(communityRoot, 'https://japan-future-lab-api.ideayami1021-292.workers.dev');
}
