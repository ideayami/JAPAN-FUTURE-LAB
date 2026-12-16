/**
 * 統計データセットの型定義。
 *
 * 設計上の約束:
 * - 実際の統計データ・利用者の仮定・計算による推計値・AIの参考分析を
 *   `status` で必ず区別する。推計値を実測値のように表示しない。
 * - 欠損値は 0 ではなく null で管理する。
 * - 出典（publisher / sourceUrl / license / retrievedAt）を必ず持つ。
 */
export type ObservationStatus =
  | 'actual' // 実際の統計データ
  | 'assumption' // 利用者が入力した仮定
  | 'estimate' // 計算による推計値
  | 'ai-reference' // AIによる参考分析
  | 'sample'; // 開発用サンプル（実在の統計値ではない）

export interface Observation {
  areaCode: string;
  areaName: string;
  year: number;
  indicator: string;
  /** 欠損は null。0 は「値が0」という意味になるため使わない。 */
  value: number | null;
  unit: string;
  status: ObservationStatus;
}

export interface Dataset {
  datasetId: string;
  datasetName: string;
  category: string;
  publisher: string;
  sourceUrl: string;
  license: string;
  retrievedAt: string;
  updatedAt: string;
  description: string;
  observations: Observation[];
}

export const STATUS_LABELS: Record<ObservationStatus, string> = {
  actual: '実際の統計データ',
  assumption: '利用者の仮定',
  estimate: '計算による推計値',
  'ai-reference': 'AIによる参考分析',
  sample: 'サンプル（実在の統計値ではありません）',
};
