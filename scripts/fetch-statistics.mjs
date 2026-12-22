/**
 * 統計ダッシュボード WebAPI から都道府県別の統計（年次）を取得し、
 * public/data/statistics/*.json を Dataset 形式で書き出す。
 *
 * 実行: node scripts/fetch-statistics.mjs
 *
 * 系列コードは決め打ちせず、getIndicatorInfo の検索結果から
 * 年次(Cycle=3)・都道府県(RegionalRank=3)・原数値の系列がある候補に絞り、
 * 系列名が設定の正規表現に一致するコードが1件だけなら採用する。
 * 0件または複数件なら、候補をログに出してエラー終了する
 * （実データをでっちあげない）。
 *
 * 原案: Claude（2026-12-17）。複数データセット対応は統合時に拡張。
 */
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_BASE = 'https://dashboard.e-stat.go.jp/api/1.0/Json';
// 将来推計の統計コード。実測データに混入させない。
const PROJECTION_STAT_CODES = new Set(['20020102', '20020104']);

const DATASETS = [
  {
    file: 'population.json',
    datasetId: 'population-prefecture',
    datasetName: '都道府県別人口（総人口）',
    category: '人口',
    indicatorLabel: '総人口',
    searchWord: '人口',
    namePattern: /^総人口(\((総数|男女計)\))?$/,
    note: '国勢調査以外の年の値には、公的な人口推計による値が含まれます。',
  },
  {
    file: 'aging.json',
    datasetId: 'aging-rate-prefecture',
    datasetName: '都道府県別高齢化率（65歳以上割合）',
    category: '人口',
    indicatorLabel: '高齢化率（65歳以上割合）',
    searchWord: '人口',
    namePattern: /^総人口に占める割合\(65歳以上\)$/,
    note: '総人口に占める65歳以上人口の割合です。',
  },
  {
    file: 'births.json',
    datasetId: 'births-prefecture',
    datasetName: '都道府県別出生数',
    category: '人口',
    indicatorLabel: '出生数',
    searchWord: '出生',
    namePattern: /^出生数$/,
    note: '人口動態調査による出生数です。',
  },
  {
    file: 'deaths.json',
    datasetId: 'deaths-prefecture',
    datasetName: '都道府県別死亡数',
    category: '人口',
    indicatorLabel: '死亡数',
    searchWord: '死亡数',
    namePattern: /^死亡数$/,
    note: '人口動態調査による死亡数です（日本人のみ）。',
  },
  {
    file: 'vacant-houses.json',
    datasetId: 'vacant-houses-prefecture',
    datasetName: '都道府県別空き家数',
    category: '住宅',
    indicatorLabel: '空き家数',
    searchWord: '空き家',
    namePattern: /^空き家数$/,
    note: '空き家数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'doctors.json',
    datasetId: 'doctors-prefecture',
    datasetName: '都道府県別医師数',
    category: '医療福祉',
    indicatorLabel: '医師数',
    searchWord: '医師',
    namePattern: /^医師数$/,
    note: '医師・歯科医師・薬剤師統計による医師数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'housing.json',
    datasetId: 'housing-prefecture',
    datasetName: '都道府県別住宅数',
    category: '住宅',
    indicatorLabel: '住宅数',
    searchWord: '住宅数',
    namePattern: /^住宅数$/,
    note: '住宅・土地統計調査による住宅数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'transportation.json',
    datasetId: 'traffic-accidents-prefecture',
    datasetName: '都道府県別交通事故発生件数',
    category: '交通',
    indicatorLabel: '交通事故発生件数',
    searchWord: '交通事故発生件数',
    minYear: 2010,
    namePattern: /^交通事故発生件数$/,
    note: '警察庁統計による交通事故発生件数です（2010年以降を収録）。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'marriages.json',
    datasetId: 'marriages-prefecture',
    datasetName: '都道府県別婚姻件数',
    category: '人口',
    indicatorLabel: '婚姻件数',
    searchWord: '婚姻',
    namePattern: /^婚姻件数$/,
    note: '人口動態調査による婚姻件数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'divorces.json',
    datasetId: 'divorces-prefecture',
    datasetName: '都道府県別離婚件数',
    category: '人口',
    indicatorLabel: '離婚件数',
    searchWord: '離婚',
    namePattern: /^離婚件数$/,
    note: '人口動態調査による離婚件数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'hospitals.json',
    datasetId: 'hospitals-prefecture',
    datasetName: '都道府県別病院数',
    category: '医療福祉',
    indicatorLabel: '病院数',
    searchWord: '病院',
    namePattern: /^病院数$/,
    note: '医療施設調査による病院数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'hospital-beds.json',
    datasetId: 'hospital-beds-prefecture',
    datasetName: '都道府県別病院病床数',
    category: '医療福祉',
    indicatorLabel: '病院病床数',
    searchWord: '病床',
    namePattern: /^病院病床数$/,
    note: '病院の病床数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'job-openings-ratio.json',
    datasetId: 'job-openings-ratio-prefecture',
    datasetName: '都道府県別有効求人倍率',
    category: '雇用',
    indicatorLabel: '有効求人倍率',
    searchWord: '有効求人倍率',
    namePattern: /^有効求人倍率$/,
    note: '一般職業紹介状況（職業安定業務統計）による有効求人倍率です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'waiting-children.json',
    datasetId: 'waiting-children-prefecture',
    datasetName: '都道府県別保育所等利用待機児童数',
    category: '子育て',
    indicatorLabel: '保育所等利用待機児童数',
    searchWord: '待機児童',
    namePattern: /^保育所等利用待機児童数$/,
    note: '保育所等関連状況取りまとめによる待機児童数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'establishments.json',
    datasetId: 'establishments-prefecture',
    datasetName: '都道府県別事業所数',
    category: '経済',
    indicatorLabel: '事業所数',
    searchWord: '事業所数',
    namePattern: /^事業所数$/,
    note: '経済センサスによる事業所数です。調査年以外の年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'households.json',
    datasetId: 'households-prefecture',
    datasetName: '都道府県別世帯数（総数）',
    category: '人口',
    indicatorLabel: '世帯数（総数）',
    searchWord: '世帯',
    namePattern: /^世帯数\(総数\)$/,
    note: '国勢調査による世帯数（総数）です。調査年以外の年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'elementary-schools.json',
    datasetId: 'elementary-schools-prefecture',
    datasetName: '都道府県別小学校数',
    category: '教育',
    indicatorLabel: '小学校数',
    searchWord: '小学校',
    namePattern: /^小学校数$/,
    note: '学校基本調査による小学校数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'penal-code-offenses.json',
    datasetId: 'penal-code-offenses-prefecture',
    datasetName: '都道府県別刑法犯認知件数',
    category: '安全',
    indicatorLabel: '刑法犯認知件数',
    searchWord: '刑法犯',
    namePattern: /^刑法犯認知件数$/,
    note: '刑法犯認知件数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'public-assistance-elderly.json',
    datasetId: 'public-assistance-elderly-prefecture',
    datasetName: '都道府県別生活保護被保護高齢者数（65歳以上）',
    category: '医療福祉',
    indicatorLabel: '生活保護被保護高齢者数（65歳以上）',
    searchWord: '生活保護',
    namePattern: /^生活保護被保護高齢者数\(65歳以上\)$/,
    note: '生活保護被保護高齢者数（65歳以上）です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'employees.json',
    datasetId: 'employees-prefecture',
    datasetName: '都道府県別従業者数',
    category: '経済',
    indicatorLabel: '従業者数',
    searchWord: '従業者数',
    namePattern: /^従業者数$/,
    note: '事業所の従業者数です。調査年以外の年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'junior-high-schools.json',
    datasetId: 'junior-high-schools-prefecture',
    datasetName: '都道府県別中学校数',
    category: '教育',
    indicatorLabel: '中学校数',
    searchWord: '中学校',
    namePattern: /^中学校数$/,
    note: '学校基本調査による中学校数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'high-schools.json',
    datasetId: 'high-schools-prefecture',
    datasetName: '都道府県別高等学校数',
    category: '教育',
    indicatorLabel: '高等学校数',
    searchWord: '高等学校',
    namePattern: /^高等学校数$/,
    note: '学校基本調査による高等学校数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'dentists.json',
    datasetId: 'dentists-prefecture',
    datasetName: '都道府県別歯科医師数',
    category: '医療福祉',
    indicatorLabel: '歯科医師数',
    searchWord: '歯科医師',
    namePattern: /^歯科医師数$/,
    note: '医師・歯科医師・薬剤師統計による歯科医師数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
  {
    file: 'pharmacists.json',
    datasetId: 'pharmacists-prefecture',
    datasetName: '都道府県別薬剤師数',
    category: '医療福祉',
    indicatorLabel: '薬剤師数',
    searchWord: '薬剤師',
    namePattern: /^薬剤師数$/,
    note: '医師・歯科医師・薬剤師統計による薬剤師数です。値がない年は「データなし」と表示し、0とは扱いません。',
  },
];

const PREFECTURE_NAMES = [
  '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県',
  '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
  '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県',
  '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県',
  '奈良県', '和歌山県', '鳥取県', '島根県', '岡山県', '広島県', '山口県',
  '徳島県', '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県',
  '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県',
];
const PREFECTURES = PREFECTURE_NAMES.map((name, i) => ({
  code: `${String(i + 1).padStart(2, '0')}000`,
  name,
}));

/**
 * e-Stat API を使う場合の拡張点。現在の取得処理では使用しない。
 * 戻り値（アプリケーションID）はログやファイルに出力しないこと。
 */
export function readEstatAppId() {
  return process.env.ESTAT_APP_ID?.trim() || null;
}

const asArray = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

/** 属性の「@」や大文字小文字の違いを吸収してキーを読む */
function pick(obj, name) {
  if (!obj || typeof obj !== 'object') return undefined;
  const target = name.toLowerCase();
  const key = Object.keys(obj).find((k) => k.replace(/^@/, '').toLowerCase() === target);
  return key === undefined ? undefined : obj[key];
}

const codeOf = (v) => String(pick(asArray(v)[0], 'code') ?? '');
const normalize = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

async function getJson(endpoint, params) {
  const url = new URL(`${API_BASE}/${endpoint}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (error) {
      lastError = error;
      console.warn(`取得失敗 (${attempt}/3): ${endpoint}: ${error.message}`);
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
  throw new Error(`${endpoint} の取得に失敗しました: ${lastError.message}`);
}

function checkResult(root, label) {
  if (!root) throw new Error(`${label}: 想定外のレスポンス構造です`);
  const result = pick(root, 'RESULT');
  const status = String(pick(result, 'status'));
  if (status !== '0') {
    throw new Error(`${label}: APIステータス ${status} ${pick(result, 'errorMsg') ?? ''}`);
  }
}

async function searchIndicators(word) {
  console.log(`getIndicatorInfo を検索: SearchIndicatorWord=${word}`);
  const json = await getJson('getIndicatorInfo', { Lang: 'JP', SearchIndicatorWord: word });
  const root = json.GET_META_INDICATOR_INF;
  checkResult(root, 'getIndicatorInfo');

  const objects = asArray(root.METADATA_INF?.CLASS_INF?.CLASS_OBJ);
  return objects.flatMap((obj) => {
    const series = asArray(pick(obj, 'CLASS')).find((c) => {
      const seasonal = codeOf(pick(c, 'IsSeasonal'));
      return (
        codeOf(pick(c, 'Cycle')) === '3' &&
        codeOf(pick(c, 'RegionalRank')) === '3' &&
        (seasonal === '' || seasonal === '1')
      );
    });
    if (!series) return [];
    return [{
      code: String(pick(obj, 'code')),
      name: String(pick(obj, 'name')),
      unit: String(pick(series, 'unit') ?? ''),
      statName: String(pick(series, 'statName') ?? ''),
    }];
  });
}

function findIndicator(candidates, config) {
  const matched = candidates.filter((c) => config.namePattern.test(normalize(c.name)));
  if (matched.length !== 1) {
    for (const c of candidates) console.log(`  候補 ${c.code} | ${c.name} | ${c.unit} | ${c.statName}`);
    throw new Error(
      `${config.datasetName} の系列コードを一意に特定できません（一致 ${matched.length}件）`,
    );
  }
  const [indicator] = matched;
  console.log(`系列コードを特定: ${indicator.code} ${indicator.name}`);
  return indicator;
}

function parseValue(raw) {
  const text = String(raw ?? '').replaceAll(',', '').trim();
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

async function fetchObservations(indicator, config, currentYear) {
  const json = await getJson('getData', {
    Lang: 'JP',
    IndicatorCode: indicator.code,
    Cycle: '3',
    RegionalRank: '3',
    IsSeasonalAdjustment: '1',
    MetaGetFlg: 'Y',
  });
  const root = json.GET_STATS;
  checkResult(root, 'getData');

  const data = root.STATISTICAL_DATA;
  const rows = asArray(data?.DATA_INF?.DATA_OBJ);
  if (rows.length === 0) throw new Error('データが0件です');

  const unitNames = new Map();
  for (const obj of asArray(data?.CLASS_INF?.CLASS_OBJ)) {
    if (pick(obj, 'id') !== 'unit') continue;
    for (const c of asArray(pick(obj, 'CLASS'))) {
      unitNames.set(String(pick(c, 'code')), String(c.$ ?? pick(c, 'name') ?? ''));
    }
  }

  const prefectureCodes = new Set(PREFECTURES.map((p) => p.code));
  const values = new Map();
  const years = new Set();
  const units = new Set();
  let provisional = false;

  for (const row of rows) {
    const v = row.VALUE;
    const code = String(pick(v, 'regionCode'));
    const match = /^(\d{4})CY00$/.exec(String(pick(v, 'time')));
    if (!match || !prefectureCodes.has(code)) continue;
    if (String(pick(v, 'indicator')) !== indicator.code) continue;
    if (PROJECTION_STAT_CODES.has(String(pick(v, 'stat')))) continue;

    const year = Number(match[1]);
    if (year > currentYear) continue;
    if (config.minYear && year < config.minYear) continue;

    const value = parseValue(v.$);
    const key = `${code}:${year}`;
    if (values.has(key)) {
      const previous = values.get(key);
      if (previous !== null && value !== null && previous !== value) {
        throw new Error(`同じ地域・年に異なる値があります: ${key}`);
      }
      if (value === null) continue;
    }
    values.set(key, value);
    years.add(year);
    if (value !== null) {
      const unitCode = String(pick(v, 'unit'));
      units.add(unitNames.get(unitCode) || indicator.unit);
      if (String(pick(v, 'isProvisional')) === '1') provisional = true;
    }
  }

  const missing = PREFECTURES.filter(
    (p) => ![...years].some((y) => typeof values.get(`${p.code}:${y}`) === 'number'),
  );
  if (missing.length > 0) {
    throw new Error(`値が1件もない都道府県があります: ${missing.map((p) => p.name).join('、')}`);
  }
  if (units.size !== 1 || [...units][0] === '') {
    throw new Error('単位を一意に特定できません');
  }
  const [unit] = units;

  const observations = [...years]
    .sort((a, b) => a - b)
    .flatMap((year) =>
      PREFECTURES.map((p) => ({
        areaCode: p.code,
        areaName: p.name,
        year,
        indicator: config.indicatorLabel,
        value: values.get(`${p.code}:${year}`) ?? null,
        unit,
        status: 'actual',
      })),
    );

  return { observations, provisional };
}

async function writeAtomically(path, content) {
  const temporary = `${path}.${process.pid}.tmp`;
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(temporary, content, 'utf8');
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function main() {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const currentYear = Number(today.slice(0, 4));

  // 引数でファイル名を指定すると、そのデータセットだけを再取得する
  // （例: node scripts/fetch-statistics.mjs dentists.json）。
  // 指定がなければ全件を取得する。
  const requested = process.argv.slice(2);
  const targets = requested.length === 0
    ? DATASETS
    : DATASETS.filter((config) => requested.includes(config.file));
  if (targets.length !== requested.length && requested.length > 0) {
    const known = new Set(DATASETS.map((config) => config.file));
    const unknown = requested.filter((file) => !known.has(file));
    throw new Error(`未知のファイル名です: ${unknown.join(', ')}`);
  }

  const candidatesByWord = new Map();
  for (const config of targets) {
    if (!candidatesByWord.has(config.searchWord)) {
      candidatesByWord.set(config.searchWord, await searchIndicators(config.searchWord));
    }
    const indicator = findIndicator(candidatesByWord.get(config.searchWord), config);
    const { observations, provisional } = await fetchObservations(indicator, config, currentYear);

    const dataset = {
      datasetId: config.datasetId,
      datasetName: config.datasetName,
      category: config.category,
      publisher: '総務省統計局（統計ダッシュボード）',
      sourceUrl: 'https://dashboard.e-stat.go.jp/',
      license: '公共データ利用規約（第1.0版）（PDL1.0）',
      retrievedAt: today,
      updatedAt: today,
      description: [
        '統計ダッシュボード（https://dashboard.e-stat.go.jp/）を加工してJAPAN FUTURE LABが作成。',
        `系列コード: ${indicator.code}（${indicator.name}）。出典統計: ${indicator.statName || '記載なし'}。`,
        config.note,
        provisional ? '速報値を含みます。' : '',
        '更新日は本ファイルの作成日です。',
        'このサービスは、統計ダッシュボードのAPI機能を使用していますが、サービスの内容は総務省統計局によって保証されたものではありません。',
      ].join(''),
      observations,
    };

    const outputPath = fileURLToPath(
      new URL(`../public/data/statistics/${config.file}`, import.meta.url),
    );
    await writeAtomically(outputPath, `${JSON.stringify(dataset, null, 2)}\n`);
    console.log(`書き出し完了: ${outputPath} (${observations.length}件)`);
  }
}

main().catch((error) => {
  console.error(`エラー: ${error.message}`);
  console.error('JSONは更新していません。');
  process.exitCode = 1;
});
