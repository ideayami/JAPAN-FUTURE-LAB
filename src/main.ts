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
          <span>都道府県別の人口・高齢化率など20指標の実データを見る</span>
        </a>
        <a class="card-link" href="#statistics">
          <strong>統計データ</strong>
          <span>人口・世帯・教育・安全・医療福祉など20指標・28,482件の実データを見る</span>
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
];

async function loadStatistics(): Promise<void> {
  const container = document.querySelector<HTMLDivElement>('#statistics-root');
  if (!container) return;

  const datasets: Dataset[] = [];
  const failures: string[] = [];
  for (const path of DATASET_FILES) {
    try {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      datasets.push((await response.json()) as Dataset);
    } catch (error) {
      // 読み込み失敗を成功したことにせず、正直に表示する。
      failures.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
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
