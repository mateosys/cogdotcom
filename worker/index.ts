// Guestbook API. Everything else on the site is served as static files from ./dist.
//
//   GET    /api/guestbook?before=ID           approved entries, newest first
//   POST   /api/guestbook                     sign the guestbook
//   GET    /api/guestbook/admin?before=ID     every entry, newest first, pending ones on top
//   POST   /api/guestbook/admin/ID/approve    publish an entry
//   DELETE /api/guestbook/admin/ID            remove an entry
//
// The admin routes need "Authorization: Bearer <ADMIN_TOKEN>".

interface GuestbookEnv {
  ASSETS: Fetcher;
  DB: D1Database;
  SIGN_LIMIT: RateLimit;
  REQUIRE_APPROVAL: string;
  ADMIN_TOKEN?: string; // secret: `npx wrangler secret put ADMIN_TOKEN`
}

const PAGE_SIZE = 20;
const MAX_BODY = 8_000;
const LIMITS = { name: 40, location: 60, message: 1000 };

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const error = (message: string, status: number) => json({ error: message }, status);

/** Removes control and text-direction characters, which can garble the page around an entry. */
function clean(value: unknown, multiline = false): string {
  if (typeof value !== 'string') return '';
  let text = value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, ' ');
  text = multiline ? text.replace(/\n{3,}/g, '\n\n') : text.replace(/\s+/g, ' ');
  return text.trim();
}

function cursor(url: URL): number {
  const before = Number(url.searchParams.get('before'));
  return Number.isSafeInteger(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER;
}

async function list(url: URL, env: GuestbookEnv) {
  const { results } = await env.DB.prepare(
    `SELECT id, name, location, message, created_at AS createdAt
     FROM guestbook WHERE approved = 1 AND id < ? ORDER BY id DESC LIMIT ?`,
  )
    .bind(cursor(url), PAGE_SIZE + 1)
    .all<{ id: number }>();
  const entries = results.slice(0, PAGE_SIZE);
  return json({ entries, next: results.length > PAGE_SIZE ? entries[entries.length - 1].id : null });
}

async function sign(request: Request, env: GuestbookEnv) {
  // Requiring JSON means other websites can't post here from a visitor's browser.
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
    return error('Expected JSON.', 415);
  }
  if (Number(request.headers.get('Content-Length')) > MAX_BODY) return error('That message is too long.', 413);

  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const { success } = await env.SIGN_LIMIT.limit({ key: ip });
  if (!success) return error('Slow down. Try again in a minute.', 429);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return error('That message is too long.', 413);
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return error('Expected JSON.', 400);
  }
  if (typeof body !== 'object' || body === null) return error('Expected JSON.', 400);

  const pending = env.REQUIRE_APPROVAL !== 'false';
  // Honeypot: people never see this field, bots fill it in. Pretend it worked.
  if (body.website) return json({ pending }, 201);

  const name = clean(body.name);
  const location = clean(body.location);
  const message = clean(body.message, true);
  if (!name) return error('Please enter a name.', 400);
  if (!message) return error('Please write a message.', 400);
  if (name.length > LIMITS.name) return error(`Names can be up to ${LIMITS.name} characters.`, 400);
  if (location.length > LIMITS.location) return error(`Locations can be up to ${LIMITS.location} characters.`, 400);
  if (message.length > LIMITS.message) return error(`Messages can be up to ${LIMITS.message} characters.`, 400);

  await env.DB.prepare(
    'INSERT INTO guestbook (name, location, message, approved, created_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(name, location, message, pending ? 0 : 1, Date.now())
    .run();
  return json({ pending }, 201);
}

async function isAdmin(request: Request, env: GuestbookEnv) {
  if (!env.ADMIN_TOKEN) return false; // no token set: admin is switched off
  const sha = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const given = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  const [a, b] = await Promise.all([sha(given), sha(env.ADMIN_TOKEN)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

async function adminList(url: URL, env: GuestbookEnv) {
  // Pending entries are all returned on the first page, so none can hide behind "older".
  const first = !url.searchParams.has('before');
  const columns = 'id, name, location, message, approved, created_at AS createdAt';
  const pending = first
    ? (await env.DB.prepare(`SELECT ${columns} FROM guestbook WHERE approved = 0 ORDER BY id DESC LIMIT 500`).all()).results
    : [];
  const { results } = await env.DB.prepare(
    `SELECT ${columns} FROM guestbook WHERE approved = 1 AND id < ? ORDER BY id DESC LIMIT ?`,
  )
    .bind(cursor(url), PAGE_SIZE + 1)
    .all<{ id: number }>();
  const approved = results.slice(0, PAGE_SIZE);
  return json({
    entries: [...pending, ...approved],
    next: results.length > PAGE_SIZE ? approved[approved.length - 1].id : null,
  });
}

async function handle(request: Request, env: GuestbookEnv): Promise<Response> {
  const url = new URL(request.url);
  const { method } = request;

  if (url.pathname === '/api/guestbook') {
    if (method === 'GET') return list(url, env);
    if (method === 'POST') return sign(request, env);
    return error('Method not allowed.', 405);
  }

  const admin = /^\/api\/guestbook\/admin(?:\/(\d+)(\/approve)?)?$/.exec(url.pathname);
  if (admin) {
    if (!(await isAdmin(request, env))) return error('Wrong password.', 401);
    const [, id, approve] = admin;
    if (!id && method === 'GET') return adminList(url, env);
    if (id && approve && method === 'POST') {
      await env.DB.prepare('UPDATE guestbook SET approved = 1 WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });
    }
    if (id && !approve && method === 'DELETE') {
      await env.DB.prepare('DELETE FROM guestbook WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });
    }
    return error('Method not allowed.', 405);
  }

  if (url.pathname.startsWith('/api/')) return error('Not found.', 404);
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: GuestbookEnv): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (err) {
      console.error(err);
      return error('Something went wrong. Try again later.', 500);
    }
  },
};
