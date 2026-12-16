const NAV_ITEMS = [
  { href: '#home', label: 'ホーム' },
  { href: '#map', label: '日本地図' },
  { href: '#statistics', label: '統計データ' },
  { href: '#community', label: '課題・解決策' },
  { href: '#simulation', label: 'シミュレーション' },
  { href: '#method', label: 'データ・算出方法' },
] as const;

export function renderHeader(): string {
  const links = NAV_ITEMS.map(
    (item) => `<a href="${item.href}">${item.label}</a>`,
  ).join('');
  return `
    <header class="site-header">
      <a class="logo" href="#home" aria-label="JAPAN FUTURE LAB ホーム">
        <span class="logo-mark" aria-hidden="true">◉</span>
        <span class="logo-text">JAPAN FUTURE LAB</span>
      </a>
      <nav class="site-nav" aria-label="メインナビゲーション">${links}</nav>
    </header>
  `;
}
