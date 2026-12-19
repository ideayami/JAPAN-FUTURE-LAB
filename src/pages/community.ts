/**
 * 課題・解決策コミュニティの描画。
 * 原案: Claude（2026-12-17）。
 * 文字列はtextContentで入れ、API失敗時は正直にエラー表示する。
 */
interface Post {
  id: number;
  type: 'problem' | 'solution';
  title: string;
  body: string;
  areaCode: string | null;
  category: string;
  displayName: string | null;
  createdAt: string;
}
interface AdminPost extends Post {
  status: 'pending' | 'approved' | 'rejected' | 'hidden';
  piiWarning: number;
  aiCheck: string;
  reports: string[];
}

const CATEGORIES = [
  '人口・少子高齢化', '医療・福祉', '子育て・教育', '交通・インフラ',
  '産業・雇用', '防災', '環境', 'その他',
];
const PREFECTURES = [
  '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県',
  '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県',
  '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県',
  '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県',
  '奈良県', '和歌山県', '鳥取県', '島根県', '岡山県', '広島県', '山口県',
  '徳島県', '香川県', '愛媛県', '高知県', '福岡県', '佐賀県', '長崎県',
  '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県',
].map((name, i): [string, string] => [`${String(i + 1).padStart(2, '0')}000`, name]);
const TYPE_LABELS = { problem: '課題', solution: '解決策' };
const STATUS_LABELS = { pending: '確認待ち', approved: '承認済み', rejected: '却下', hidden: '非表示' };

/** status が 0 の場合は、サーバーから応答を受け取れていない */
class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new ApiError('APIに接続できませんでした。', 0);
  }
  const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || data === null) {
    throw new ApiError(data?.error ?? `APIエラー（HTTP ${response.status}）`, response.status);
  }
  return data;
}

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

function button(text: string, onClick?: () => void): HTMLButtonElement {
  const node = el('button', 'community-button', text);
  node.type = 'button';
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

function field(labelText: string, control: HTMLElement): HTMLLabelElement {
  const label = el('label', 'community-field');
  label.append(el('span', '', labelText), control);
  return label;
}

function selectOf(options: [string, string][]): HTMLSelectElement {
  const select = el('select', 'community-input');
  for (const [value, text] of options) {
    const option = el('option', '', text);
    option.value = value;
    select.append(option);
  }
  return select;
}

function messageArea(): { node: HTMLElement; show: (text: string, isError?: boolean) => void } {
  const node = el('p', 'community-message');
  node.setAttribute('role', 'status');
  return {
    node,
    show: (text, isError = false) => {
      node.textContent = text;
      node.classList.toggle('community-error', isError);
    },
  };
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : '不明なエラーが発生しました。';

function postCard(post: Post): HTMLElement {
  const card = el('article', 'community-card');
  const area = PREFECTURES.find(([code]) => code === post.areaCode)?.[1] ?? '地域指定なし';
  card.append(
    el('span', `community-badge community-badge-${post.type}`, TYPE_LABELS[post.type]),
    el('h3', 'community-card-title', post.title),
    el('p', 'community-card-meta',
      `${area}／${post.category}／${post.displayName || '匿名'}／`
      + new Date(post.createdAt).toLocaleString('ja-JP')),
    el('p', 'community-card-body', post.body),
  );
  return card;
}

function reportBox(apiBase: string, id: number): HTMLElement {
  const box = el('details', 'community-report');
  const reason = el('textarea', 'community-input');
  reason.maxLength = 500;
  reason.rows = 3;
  const message = messageArea();
  const send = button('通報を送信', async () => {
    if (!reason.value.trim()) return message.show('通報理由を入力してください。', true);
    send.disabled = true;
    message.show('送信中…');
    try {
      const result = await api<{ ok: boolean }>(`${apiBase}/api/posts/${id}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason.value }),
      });
      if (!result.ok) throw new Error('通報を受け付けられませんでした。');
      reason.value = '';
      message.show('通報を受け付けました。管理者が確認します。');
    } catch (error) {
      message.show(`通報の完了を確認できませんでした。${errorText(error)}`, true);
      send.disabled = false;
    }
  });
  box.append(el('summary', '', '通報する'), field('理由', reason), send, message.node);
  return box;
}

function listView(apiBase: string): { node: HTMLElement; reload: () => void } {
  const node = el('div');
  const type = selectOf([['', 'すべて'], ['problem', '課題'], ['solution', '解決策']]);
  const area = selectOf([['', 'すべて'], ...PREFECTURES]);
  const category = selectOf([['', 'すべて'], ...CATEGORIES.map((c): [string, string] => [c, c])]);
  const keyword = el('input');
  keyword.type = 'search';
  keyword.placeholder = 'タイトル・本文のキーワード';
  const filters = el('div', 'community-filters');
  filters.append(field('種別', type), field('都道府県', area), field('カテゴリ', category), field('キーワード', keyword));
  const message = messageArea();
  const list = el('div');
  let page = 1;
  let sequence = 0;

  const load = async (): Promise<void> => {
    const current = ++sequence;
    const query = new URLSearchParams({ page: String(page) });
    if (type.value) query.set('type', type.value);
    if (area.value) query.set('areaCode', area.value);
    if (category.value) query.set('category', category.value);
    list.replaceChildren();
    pager.hidden = true;
    message.show('読み込み中…');
    try {
      const data = await api<{ posts: Post[]; hasMore: boolean }>(`${apiBase}/api/posts?${query}`);
      if (current !== sequence) return; // 古い応答は捨てる
      const q = keyword.value.trim();
      const visible = q === '' ? data.posts : data.posts.filter((post) =>
        post.title.includes(q) || post.body.includes(q));
      message.show(visible.length === 0
        ? '条件に合う公開投稿はありません。'
        : `${visible.length}件を表示しています。`);
      list.append(...visible.map((post) => {
        const card = postCard(post);
        card.append(reportBox(apiBase, post.id));
        return card;
      }));
      previous.disabled = page === 1;
      next.disabled = !data.hasMore;
      pager.hidden = page === 1 && !data.hasMore;
    } catch (error) {
      if (current === sequence) message.show(`一覧を取得できません。${errorText(error)}`, true);
    }
  };

  const previous = button('前へ', () => { page--; void load(); });
  const next = button('次へ', () => { page++; void load(); });
  const pager = el('div', 'community-actions');
  pager.append(previous, next);
  for (const select of [type, area, category]) {
    select.addEventListener('change', () => { page = 1; void load(); });
  }
  keyword.addEventListener('input', () => { page = 1; void load(); });
  node.append(filters, button('再読み込み', () => void load()), message.node, list, pager);
  return { node, reload: () => void load() };
}

function formView(apiBase: string): HTMLElement {
  const form = el('form', 'community-form');
  const type = selectOf([['problem', '課題'], ['solution', '解決策']]);
  const title = el('input', 'community-input');
  title.required = true;
  title.minLength = 2;
  title.maxLength = 80;
  const body = el('textarea', 'community-input');
  body.required = true;
  body.minLength = 10;
  body.maxLength = 2000;
  body.rows = 8;
  const area = selectOf([['', '指定しない'], ...PREFECTURES]);
  const category = selectOf(CATEGORIES.map((c): [string, string] => [c, c]));
  const name = el('input', 'community-input');
  name.maxLength = 30;
  const trap = el('input', 'community-trap');
  trap.tabIndex = -1;
  trap.autocomplete = 'off';
  trap.setAttribute('aria-hidden', 'true');
  const submit = el('button', 'community-button', '投稿する');
  submit.type = 'submit';
  const message = messageArea();

  form.append(
    el('p', '', '投稿は管理者が承認するまで公開されません。確認のため、投稿内容を外部のAIサービスに入力してチェックする場合があります。承認後は誰でも閲覧できます。個人情報は書かないでください。'),
    el('p', '', '迷惑投稿対策のため、IPアドレスはハッシュ化して記録します。'),
    field('種別', type),
    field('タイトル（2〜80文字）', title),
    field('本文（10〜2000文字）', body),
    field('都道府県（任意）', area),
    field('カテゴリ', category),
    field('表示名（任意）', name),
    trap,
    submit,
    message.node,
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    message.show('送信中…');
    try {
      const result = await api<{ ok: boolean; status: string }>(`${apiBase}/api/posts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: type.value,
          title: title.value,
          body: body.value,
          areaCode: area.value || null,
          category: category.value,
          displayName: name.value,
          website: trap.value,
        }),
      });
      if (!result.ok || result.status !== 'pending') throw new Error('応答を確認できません。');
      form.reset();
      message.show('受け付けました。現在は「確認待ち」で、まだ公開されていません。');
    } catch (error) {
      // 応答がない・サーバー障害の場合は、保存されたかどうか分からない
      const unknown = !(error instanceof ApiError) || error.status === 0 || error.status >= 500;
      message.show(
        unknown
          ? `投稿できたか確認できませんでした。入力内容は残しています。${errorText(error)}`
          : `投稿できませんでした。${errorText(error)}`,
        true,
      );
    } finally {
      submit.disabled = false;
    }
  });
  return form;
}


const AI_RESULT_LABELS: Record<string, string> = { ok: '問題なし', warn: '注意', ng: '不適切' };

function aiCheckView(raw: string): HTMLElement {
  const box = el('div', 'community-ai');
  let data: { result?: unknown; note?: unknown; checkedAt?: unknown } | null = null;
  try {
    data = JSON.parse(raw);
  } catch {
    // JSONでない場合は下で従来どおり表示する
  }

  const result = data?.result;
  if (typeof result !== 'string' || !Object.hasOwn(AI_RESULT_LABELS, result)) {
    box.append(el('p', 'community-card-meta',
      `AIチェック：${raw === 'not_checked' ? '未実施' : raw}`));
    return box;
  }

  box.classList.add(`community-ai-${result}`);
  box.append(el('strong', '', `AIチェック：${AI_RESULT_LABELS[result]}（参考）`));
  if (typeof data?.note === 'string' && data.note) {
    box.append(el('p', 'community-card-body', data.note));
  }
  if (typeof data?.checkedAt === 'string') {
    const date = new Date(data.checkedAt);
    if (!Number.isNaN(date.getTime())) {
      box.append(el('p', 'community-card-meta', `チェック日時：${date.toLocaleString('ja-JP')}`));
    }
  }
  return box;
}

function adminView(apiBase: string): HTMLElement {
  const node = el('div');
  const token = el('input', 'community-input'); // トークンは保存しない
  token.type = 'password';
  token.autocomplete = 'off';
  const status = selectOf([
    ['pending', '確認待ち'], ['reported', '通報あり'], ['approved', '承認済み'],
    ['rejected', '却下'], ['hidden', '非表示'],
  ]);
  const message = messageArea();
  const list = el('div');
  let sequence = 0;

  const headers = (): Record<string, string> => ({ Authorization: `Bearer ${token.value.trim()}` });

  const load = async (notice = ''): Promise<void> => {
    const current = ++sequence;
    list.replaceChildren();
    if (!token.value.trim()) return message.show('管理者トークンを入力してください。', true);
    message.show('読み込み中…');
    try {
      const data = await api<{ posts: AdminPost[]; hasMore: boolean }>(
        `${apiBase}/api/admin/posts?status=${status.value}`, { headers: headers() },
      );
      if (current !== sequence) return;
      const count = data.posts.length === 0
        ? '該当する投稿はありません。'
        : `${data.posts.length}件${data.hasMore ? '（古い順の先頭のみ）' : ''}`;
      message.show(`${notice}${count}`);
      list.append(...data.posts.map(adminCard));
    } catch (error) {
      if (current === sequence) message.show(`${notice}${errorText(error)}`, true);
    }
  };

  const adminCard = (post: AdminPost): HTMLElement => {
    const card = postCard(post);
    card.append(
      el('p', 'community-card-meta', `#${post.id}／状態：${STATUS_LABELS[post.status]}`),
      aiCheckView(post.aiCheck),
    );
    if (post.piiWarning) {
      card.append(el('p', 'community-warning', '注意：個人情報の可能性がある数字列が含まれます。'));
    }
    if (post.reports.length > 0) {
      const reasons = el('ul', 'community-reasons');
      reasons.append(...post.reports.map((r) => el('li', '', r)));
      card.append(el('strong', '', `未対応の通報：${post.reports.length}件`), reasons);
    }

    const actions = el('div', 'community-actions');
    const act = (label: string, action: 'approve' | 'reject' | 'hide'): void => {
      actions.append(button(label, async () => {
        actions.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        try {
          await api(`${apiBase}/api/admin/posts/${post.id}/${action}`, {
            method: 'POST', headers: headers(),
          });
          await load(`#${post.id}を処理しました。`);
        } catch (error) {
          await load(`#${post.id}の処理を確認できませんでした。${errorText(error)} `);
        }
      }));
    };
    if (post.status === 'pending') {
      act('承認', 'approve');
      act('却下', 'reject');
    } else if (post.status === 'approved') {
      if (post.reports.length > 0) act('問題なし（公開を継続）', 'approve');
      act('非表示', 'hide');
    } else {
      act('承認して公開', 'approve');
    }
    // AIチェック結果の記録欄（判定とメモを保存する）
    const aiResult = selectOf([
      ['ok', '問題なし'], ['warn', '注意'], ['ng', '不適切'],
    ]);
    const aiNote = el('input', 'community-input');
    aiNote.maxLength = 500;
    aiNote.placeholder = 'AIチェックのメモ（任意）';
    const aiSave = button('AIチェック結果を保存', async () => {
      aiSave.disabled = true;
      try {
        await api(`${apiBase}/api/admin/posts/${post.id}/ai-check`, {
          method: 'POST',
          headers: { ...headers(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ result: aiResult.value, note: aiNote.value }),
        });
        await load(`#${post.id}のAIチェック結果を保存しました。`);
      } catch (error) {
        await load(`#${post.id}のAIチェック保存を確認できませんでした。${errorText(error)} `);
      }
    });
    const aiForm = el('div', 'community-actions');
    aiForm.append(aiResult, aiNote, aiSave);
    card.append(aiForm);

    card.append(actions);
    return card;
  };

  status.addEventListener('change', () => void load());
  node.append(
    field('管理者トークン', token),
    field('表示する状態', status),
    button('読み込む', () => void load()),
    message.node,
    list,
  );
  return node;
}

export function renderCommunity(container: HTMLElement, apiBase: string): void {
  const base = apiBase.replace(/\/+$/, '');
  const section = el('section', 'community-section');
  const list = listView(base);
  const views: [string, HTMLElement][] = [
    ['投稿一覧', list.node],
    ['投稿する', formView(base)],
    ['管理者', adminView(base)],
  ];
  const tabs = el('div', 'community-actions');
  const show = (index: number): void => {
    views.forEach(([, view], i) => { view.hidden = i !== index; });
    tabs.querySelectorAll('button').forEach((b, i) => {
      b.setAttribute('aria-pressed', String(i === index));
    });
    if (index === 0) list.reload();
  };
  tabs.append(...views.map(([label], i) => button(label, () => show(i))));

  section.append(
    el('h2', '', '課題・解決策コミュニティ'),
    el('p', '', '掲載内容は投稿者の意見です。管理者の承認は、内容が事実であることを保証するものではありません。'),
    tabs,
    ...views.map(([, view]) => view),
  );
  container.replaceChildren(section);
  show(0);
}
