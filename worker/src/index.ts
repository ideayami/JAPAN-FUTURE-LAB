/**
 * 課題・解決策コミュニティAPI（Cloudflare Workers + D1）。
 * 原案: Claude（2026-12-17）。
 * 投稿は確認待ち（pending）で保存し、管理者が承認したものだけ公開する。
 * シークレット（ADMIN_TOKEN / IP_HASH_SALT）は環境変数で渡し、コードに書かない。
 */
// Workers の型定義パッケージを追加せずに済むよう、使う分だけ定義する
interface D1Result<T> { results: T[]; meta: { changes: number; last_row_id: number } }
interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<D1Result<T>>;
  run(): Promise<D1Result<unknown>>;
}
interface Env {
  DB: { prepare(sql: string): D1Statement };
  ALLOWED_ORIGIN: string;
  ADMIN_TOKEN: string;
  IP_HASH_SALT: string;
}
interface Context { waitUntil(promise: Promise<unknown>): void }

const CATEGORIES = [
  '人口・少子高齢化', '医療・福祉', '子育て・教育', '交通・インフラ',
  '産業・雇用', '防災', '環境', 'その他',
];
const PAGE_SIZE = 50; // D1のバインド上限(100)より小さくする
const MAX_PENDING = 500;
const AREA_PATTERN = /^(0[1-9]|[1-3]\d|4[0-7])000$/;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function corsHeaders(env: Env): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(env: Env, data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(env),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function hmac(secret: string, text: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text)));
}

/** IPアドレスはそのまま保存せず、秘密のソルト付きハッシュにする */
async function ipHash(request: Request, env: Env): Promise<string> {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  return [...await hmac(env.IP_HASH_SALT, ip)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** 直前の実行から seconds 秒以上たっていれば通す（1文で判定と記録を行う） */
async function checkInterval(env: Env, key: string, seconds: number): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const result = await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, last_at) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET last_at = ?2 WHERE rate_limits.last_at <= ?3`,
  ).bind(key, now, now - seconds).run();
  if (result.meta.changes === 0) {
    throw new HttpError(429, `連続した送信はできません。${seconds}秒ほど待ってください。`);
  }
}

async function checkDailyLimit(env: Env, prefix: string, hash: string, limit: number): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const result = await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, last_at) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET count = count + 1, last_at = ?2
     WHERE rate_limits.count < ?3`,
  ).bind(`${prefix}:${day}:${hash}`, Math.floor(Date.now() / 1000), limit).run();
  if (result.meta.changes === 0) throw new HttpError(429, '1日の送信上限に達しました。');
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
    throw new HttpError(415, 'JSON形式で送信してください。');
  }
  if (Number(request.headers.get('Content-Length') ?? 0) > 20_000) {
    throw new HttpError(413, '送信内容が大きすぎます。');
  }
  const text = await request.text();
  if (text.length > 20_000) throw new HttpError(413, '送信内容が大きすぎます。');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'JSONを解析できません。');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new HttpError(400, '送信内容が不正です。');
  }
  return data as Record<string, unknown>;
}

function textField(value: unknown, label: string, min: number, max: number): string {
  if (value !== undefined && value !== null && typeof value !== 'string') {
    throw new HttpError(400, `${label}が不正です。`);
  }
  const text = ((value ?? '') as string).replace(/\r\n?/g, '\n').trim();
  const length = [...text].length;
  if (length < min || length > max) {
    throw new HttpError(400, `${label}は${min}〜${max}文字で入力してください。`);
  }
  return text;
}

/** 明らかな連絡先は拒否し、判断に迷う長い数字は管理者向けの警告にする */
function inspectPersonalInfo(text: string): { reject: boolean; warn: boolean } {
  const normalized = text.normalize('NFKC').replace(/[‐-―−ー]/g, '-');
  const email = /[\w.+-]+\s*@\s*[\w-]+(\.[\w-]+)+/.test(normalized);
  const candidates = normalized.match(
    /(?<!\d)(?:\+81[-\s()]*|\(?0)\d{1,4}[-\s()]*\d{1,4}[-\s()]*\d{3,4}(?!\d)/g,
  ) ?? [];
  const phone = candidates.some((c) => {
    const digits = c.replace(/\D/g, '').replace(/^81/, '0').replace(/^00/, '0');
    return digits.length === 10 || digits.length === 11;
  });
  return { reject: email || phone, warn: /\d{7,}/.test(normalized.replace(/[-\s]/g, '')) };
}

async function createPost(request: Request, env: Env, ctx: Context): Promise<Response> {
  const data = await readJson(request);
  // ハニーポット：画面に出ない欄が埋まっていれば自動投稿とみなす
  if (data.website) throw new HttpError(400, '投稿を受け付けられません。');

  const type = data.type;
  if (type !== 'problem' && type !== 'solution') throw new HttpError(400, '種別が不正です。');

  const title = textField(data.title, 'タイトル', 2, 80);
  const body = textField(data.body, '本文', 10, 2000);
  const displayName = textField(data.displayName, '表示名', 0, 30) || null;
  const category = textField(data.category, 'カテゴリ', 1, 20);
  if (!CATEGORIES.includes(category)) throw new HttpError(400, 'カテゴリが不正です。');
  const areaCode = textField(data.areaCode, '都道府県', 0, 5) || null;
  if (areaCode && !AREA_PATTERN.test(areaCode)) throw new HttpError(400, '都道府県が不正です。');

  const all = [title, body, displayName ?? ''].join('\n');
  if ((all.match(/https?:\/\/|www\./gi) ?? []).length > 2) {
    throw new HttpError(400, 'URLは2件までです。');
  }
  const personal = inspectPersonalInfo(all);
  if (personal.reject) {
    throw new HttpError(422, '電話番号やメールアドレスらしき文字列は投稿できません。');
  }

  const pending = await env.DB.prepare("SELECT COUNT(*) AS n FROM posts WHERE status = 'pending'")
    .first<{ n: number }>();
  if ((pending?.n ?? 0) >= MAX_PENDING) {
    throw new HttpError(503, '確認待ちが多いため、投稿の受付を一時停止しています。');
  }

  const hash = await ipHash(request, env);
  await checkInterval(env, `post:interval:${hash}`, 60);
  await checkDailyLimit(env, 'post:day', hash, 10);

  const result = await env.DB.prepare(
    `INSERT INTO posts (type, title, body, area_code, category, display_name, pii_warning, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    type, title, body, areaCode, category, displayName,
    personal.warn ? 1 : 0, new Date().toISOString(),
  ).run();

  ctx.waitUntil(
    env.DB.prepare('DELETE FROM rate_limits WHERE last_at < ?')
      .bind(Math.floor(Date.now() / 1000) - 172_800)
      .run(),
  );
  return json(env, { ok: true, id: result.meta.last_row_id, status: 'pending' }, 201);
}

async function listPublic(url: URL, env: Env): Promise<Response> {
  const where = ["status = 'approved'"];
  const values: unknown[] = [];
  for (const [param, column] of [['type', 'type'], ['areaCode', 'area_code'], ['category', 'category']]) {
    const value = url.searchParams.get(param!);
    if (value) {
      where.push(`${column} = ?`);
      values.push(value);
    }
  }
  const page = Math.min(1000, Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1)));
  const { results } = await env.DB.prepare(
    `SELECT id, type, title, body, area_code AS areaCode, category,
            display_name AS displayName, created_at AS createdAt
     FROM posts WHERE ${where.join(' AND ')}
     ORDER BY id DESC LIMIT ? OFFSET ?`,
  ).bind(...values, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE).all();
  return json(env, { posts: results.slice(0, PAGE_SIZE), hasMore: results.length > PAGE_SIZE });
}

async function reportPost(id: number, request: Request, env: Env): Promise<Response> {
  const data = await readJson(request);
  const reason = textField(data.reason, '通報理由', 1, 500);
  const post = await env.DB.prepare("SELECT id FROM posts WHERE id = ? AND status = 'approved'")
    .bind(id).first();
  if (!post) throw new HttpError(404, '対象の投稿がありません。');

  const hash = await ipHash(request, env);
  await checkInterval(env, `report:interval:${hash}`, 30);
  await checkDailyLimit(env, 'report:day', hash, 20);
  await env.DB.prepare(
    `INSERT INTO reports (post_id, reason, reporter_hash, created_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(post_id, reporter_hash)
     DO UPDATE SET reason = ?2, created_at = ?4, resolved_at = NULL`,
  ).bind(id, reason, hash, new Date().toISOString()).run();
  return json(env, { ok: true }, 201);
}

async function requireAdmin(request: Request, env: Env): Promise<void> {
  if (!env.ADMIN_TOKEN) throw new HttpError(500, '管理者トークンが未設定です。');
  const hour = Math.floor(Date.now() / 3_600_000);
  const key = `authfail:${hour}:${await ipHash(request, env)}`;
  const failed = await env.DB.prepare('SELECT count FROM rate_limits WHERE key = ?')
    .bind(key).first<{ count: number }>();
  if ((failed?.count ?? 0) >= 10) {
    throw new HttpError(429, '認証の失敗が多すぎます。時間をおいてください。');
  }

  const token = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  // ハッシュ同士を全バイト比較し、処理時間から推測されないようにする
  const [a, b] = await Promise.all([hmac(env.IP_HASH_SALT, token), hmac(env.IP_HASH_SALT, env.ADMIN_TOKEN)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i]! ^ b[i]!;
  if (difference === 0) return;

  await env.DB.prepare(
    `INSERT INTO rate_limits (key, count, last_at) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET count = count + 1, last_at = ?2`,
  ).bind(key, Math.floor(Date.now() / 1000)).run();
  throw new HttpError(401, 'トークンが正しくありません。');
}

async function listAdmin(url: URL, env: Env): Promise<Response> {
  const status = url.searchParams.get('status') ?? 'pending';
  if (!['pending', 'approved', 'rejected', 'hidden', 'reported'].includes(status)) {
    throw new HttpError(400, 'statusが不正です。');
  }
  const condition = status === 'reported'
    ? 'EXISTS (SELECT 1 FROM reports r WHERE r.post_id = posts.id AND r.resolved_at IS NULL)'
    : 'status = ?';
  const statement = env.DB.prepare(
    `SELECT id, type, title, body, area_code AS areaCode, category, display_name AS displayName,
            created_at AS createdAt, status, pii_warning AS piiWarning, ai_check AS aiCheck
     FROM posts WHERE ${condition} ORDER BY id ASC LIMIT ${PAGE_SIZE + 1}`,
  );
  const { results } = await (status === 'reported' ? statement : statement.bind(status))
    .all<{ id: number }>();
  const posts = results.slice(0, PAGE_SIZE);

  let reports: { postId: number; reason: string }[] = [];
  if (posts.length > 0) {
    reports = (await env.DB.prepare(
      `SELECT post_id AS postId, reason FROM reports
       WHERE resolved_at IS NULL AND post_id IN (${posts.map(() => '?').join(',')})
       ORDER BY created_at`,
    ).bind(...posts.map((p) => p.id)).all<{ postId: number; reason: string }>()).results;
  }

  return json(env, {
    posts: posts.map((p) => ({
      ...p,
      reports: reports.filter((r) => r.postId === p.id).map((r) => r.reason),
    })),
    hasMore: results.length > PAGE_SIZE,
  });
}

async function moderate(id: number, action: string, env: Env): Promise<Response> {
  const rules: Record<string, { to: string; from: string }> = {
    approve: { to: 'approved', from: "'pending','approved','rejected','hidden'" },
    reject: { to: 'rejected', from: "'pending'" },
    hide: { to: 'hidden', from: "'approved'" },
  };
  const rule = rules[action]!;
  const now = new Date().toISOString();
  const result = await env.DB.prepare(
    `UPDATE posts SET status = ?, reviewed_at = ? WHERE id = ? AND status IN (${rule.from})`,
  ).bind(rule.to, now, id).run();
  if (result.meta.changes === 0) {
    throw new HttpError(409, '投稿がないか、この操作ができない状態です。一覧を再読み込みしてください。');
  }
  await env.DB.prepare('UPDATE reports SET resolved_at = ? WHERE post_id = ? AND resolved_at IS NULL')
    .bind(now, id).run();
  return json(env, { ok: true, status: rule.to });
}


async function recordAiCheck(id: number, request: Request, env: Env): Promise<Response> {
  const data = await readJson(request);
  const result = data.result;
  if (result !== 'ok' && result !== 'warn' && result !== 'ng') {
    throw new HttpError(400, "resultは 'ok'、'warn'、'ng' のいずれかです。");
  }
  if (typeof data.note !== 'string') throw new HttpError(400, 'noteは文字列で指定してください。');
  const note = textField(data.note, 'note', 0, 500);
  if (inspectPersonalInfo(note).reject) {
    throw new HttpError(422, 'noteに電話番号やメールアドレスらしき文字列は含められません。');
  }

  const aiCheck = { result, note, checkedAt: new Date().toISOString() };
  const updated = await env.DB.prepare('UPDATE posts SET ai_check = ? WHERE id = ?')
    .bind(JSON.stringify(aiCheck), id)
    .run();

  if (updated.meta.changes === 0) throw new HttpError(404, '対象の投稿がありません。');

  // 投稿の公開状態(status)は変更しない。公開の判断は管理者が行う。
  return json(env, { ok: true, aiCheck });
}

async function route(request: Request, env: Env, ctx: Context): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '');
  const method = request.method;

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });

  const origin = request.headers.get('Origin');
  if (origin && origin !== env.ALLOWED_ORIGIN) throw new HttpError(403, '許可されていないオリジンです。');
  if (!env.IP_HASH_SALT) throw new HttpError(500, 'サーバー設定が不足しています。');

  if (path === '/api/posts' && method === 'GET') return listPublic(url, env);
  if (path === '/api/posts' && method === 'POST') return createPost(request, env, ctx);

  const report = /^\/api\/posts\/(\d+)\/report$/.exec(path);
  if (report && method === 'POST') return reportPost(Number(report[1]), request, env);

  if (path.startsWith('/api/admin/')) {
    await requireAdmin(request, env);
    if (path === '/api/admin/posts' && method === 'GET') return listAdmin(url, env);
    const action = /^\/api\/admin\/posts\/(\d+)\/(approve|reject|hide)$/.exec(path);
    if (action && method === 'POST') return moderate(Number(action[1]), action[2]!, env);
    const aiCheck = /^\/api\/admin\/posts\/(\d+)\/ai-check$/.exec(path);
    if (aiCheck && method === 'POST') return recordAiCheck(Number(aiCheck[1]), request, env);
  }
  throw new HttpError(404, 'APIが見つかりません。');
}

export default {
  async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    try {
      return await route(request, env, ctx);
    } catch (error) {
      if (error instanceof HttpError) return json(env, { error: error.message }, error.status);
      console.error(error);
      return json(env, { error: 'サーバーでエラーが発生しました。' }, 500);
    }
  },
};
