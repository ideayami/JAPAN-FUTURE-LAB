import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const DATA_FILES = [
  'public/data/statistics/population.json',
  'public/data/statistics/aging.json',
  'public/data/statistics/births.json',
  'public/data/statistics/deaths.json',
  'public/data/statistics/vacant-houses.json',
  'public/data/statistics/doctors.json',
  'public/data/statistics/housing.json',
  'public/data/statistics/transportation.json',
  'public/data/statistics/marriages.json',
  'public/data/statistics/divorces.json',
  'public/data/statistics/hospitals.json',
  'public/data/statistics/hospital-beds.json',
  'public/data/statistics/job-openings-ratio.json',
  'public/data/statistics/waiting-children.json',
  'public/data/statistics/establishments.json',
  'public/data/statistics/households.json',
  'public/data/statistics/elementary-schools.json',
  'public/data/statistics/penal-code-offenses.json',
  'public/data/statistics/public-assistance-elderly.json',
  'public/data/statistics/employees.json',
  'public/data/statistics/junior-high-schools.json',
  'public/data/statistics/high-schools.json',
  'public/data/statistics/dentists.json',
  'public/data/statistics/pharmacists.json',
];

test('統計データJSONが仕様の形式を満たす', async () => {
  for (const path of DATA_FILES) {
    const dataset = JSON.parse(await readFile(path, 'utf8'));

    for (const key of [
      'datasetId',
      'datasetName',
      'category',
      'publisher',
      'sourceUrl',
      'license',
      'retrievedAt',
      'updatedAt',
      'description',
      'observations',
    ]) {
      assert.ok(key in dataset, `${path}: ${key} がありません`);
    }

    assert.ok(Array.isArray(dataset.observations), `${path}: observations が配列ではありません`);

    for (const obs of dataset.observations) {
      // 欠損は null。サンプル段階では実在の統計値として表示しないため、
      // status が sample の観測値に数値が入っていないことも確認する。
      assert.ok(
        obs.value === null || typeof obs.value === 'number',
        `${path}: value は数値か null のはずです`,
      );
      if (obs.status === 'sample') {
        assert.equal(
          obs.value,
          null,
          `${path}: サンプルに数値を入れてはいけません（実在の統計値と誤認されるため）`,
        );
      }
    }
  }
});

test('各データセットは年ごとに47都道府県分そろっている', async () => {
  for (const path of DATA_FILES) {
    const dataset = JSON.parse(await readFile(path, 'utf8'));
    const byYear = new Map();
    for (const obs of dataset.observations) {
      if (!byYear.has(obs.year)) byYear.set(obs.year, new Set());
      byYear.get(obs.year).add(obs.areaCode);
    }
    for (const [year, areas] of byYear) {
      assert.equal(areas.size, 47, `${path}: ${year}年は47都道府県のはずです`);
    }
    // 出典とライセンスが空でないこと（出典表示の前提）
    assert.ok(dataset.publisher.length > 0, `${path}: publisher が空です`);
    assert.ok(dataset.license.length > 0, `${path}: license が空です`);
    assert.ok(dataset.sourceUrl.startsWith('https://'), `${path}: sourceUrl が不正です`);
  }
});

test('GeoJSONがFeatureCollection形式である', async () => {
  const geojson = JSON.parse(
    await readFile('public/data/geography/prefectures.geojson', 'utf8'),
  );
  assert.equal(geojson.type, 'FeatureCollection');
  assert.ok(Array.isArray(geojson.features));
});
