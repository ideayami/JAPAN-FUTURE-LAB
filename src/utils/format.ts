/** 数値の表示用フォーマット。欠損（null）は「データなし」と表示する。 */
export function formatValue(value: number | null, unit: string): string {
  if (value === null) {
    return 'データなし';
  }
  return `${value.toLocaleString('ja-JP')}${unit}`;
}
