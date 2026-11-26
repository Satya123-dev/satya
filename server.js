const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('crypto');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-me-now';
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const db = new DatabaseSync(path.join(__dirname, 'portfolio.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS profile (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT DEFAULT '',
  tags TEXT DEFAULT '', url TEXT DEFAULT '', position INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT, body TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);

const defaults = {
  name: 'Satya',
  headline: 'I build things for the web.',
  bio: 'Write a short intro about yourself here. Change it any time from /admin.',
  skills: 'HTML, CSS, JavaScript, Node.js',
  email: 'you@example.com',
  tiktok: '', instagram: '', github: '', telegram: ''
};
const setDefault = db.prepare('INSERT OR IGNORE INTO profile (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(defaults)) setDefault.run(k, v);
if (!db.prepare('SELECT COUNT(*) c FROM projects').get().c) {
  db.prepare('INSERT INTO projects (title, description, tags, url) VALUES (?,?,?,?)')
    .run('First project', 'Describe what you made and why it matters.', 'Node, SQLite', '');
}

const getProfile = () => Object.fromEntries(db.prepare('SELECT key, value FROM profile').all().map(r => [r.key, r.value]));
const sign = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('hex');
const makeToken = () => { const exp = Date.now() + 7 * 864e5; return `${exp}.${sign(String(exp))}`; };
const validToken = (t) => {
  if (!t) return false;
  const [exp, sig] = t.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = Buffer.from(sign(exp)), got = Buffer.from(sig);
  return good.length === got.length && crypto.timingSafeEqual(good, got);
};
const cookieToken = (req) => (req.headers.cookie || '').split(/;\s*/).map(c => c.split('=')).find(([k]) => k === 'sid')?.[1];
const requireAdmin = (req, res, next) => validToken(cookieToken(req)) ? next() : res.status(401).json({ error: 'Not signed in' });

const hits = new Map();
const limit = (max, ms) => (req, res, next) => {
  const k = req.ip + req.path, now = Date.now();
  const list = (hits.get(k) || []).filter(t => now - t < ms);
  if (list.length >= max) return res.status(429).json({ error: 'Too many requests. Try again later.' });
  list.push(now); hits.set(k, list); next();
};

const app = express();
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Public
app.get('/api/site', (req, res) => {
  res.json({ profile: getProfile(), projects: db.prepare('SELECT id,title,description,tags,url FROM projects ORDER BY position, id').all() });
});
app.post('/api/contact', limit(5, 600000), (req, res) => {
  const { name, email, body } = req.body || {};
  if (!name || !email || !body || body.length > 2000 || !/^\S+@\S+\.\S+$/.test(email))
    return res.status(400).json({ error: 'Fill in name, a valid email, and a message.' });
  db.prepare('INSERT INTO messages (name,email,body) VALUES (?,?,?)').run(String(name).slice(0, 100), String(email).slice(0, 200), body);
  res.json({ ok: true });
});

// Admin
app.post('/api/login', limit(8, 600000), (req, res) => {
  const a = Buffer.from(String(req.body?.password || '')), b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Wrong password.' });
  res.setHeader('Set-Cookie', `sid=${makeToken()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`);
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => { res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0'); res.json({ ok: true }); });
app.get('/api/me', requireAdmin, (req, res) => res.json({ ok: true }));

app.put('/api/profile', requireAdmin, (req, res) => {
  const up = db.prepare('INSERT INTO profile (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  db.exec('BEGIN');
  try { for (const k of Object.keys(defaults)) if (typeof req.body[k] === 'string') up.run(k, req.body[k]); db.exec('COMMIT'); }
  catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true });
});
app.post('/api/projects', requireAdmin, (req, res) => {
  const { title, description = '', tags = '', url = '' } = req.body || {};
  if (!title) return res.status(400).json({ error: 'Title is required.' });
  const r = db.prepare('INSERT INTO projects (title,description,tags,url) VALUES (?,?,?,?)').run(title, description, tags, url);
  res.json({ id: Number(r.lastInsertRowid) });
});
app.put('/api/projects/:id', requireAdmin, (req, res) => {
  const { title, description, tags, url } = req.body || {};
  db.prepare('UPDATE projects SET title=?,description=?,tags=?,url=? WHERE id=?').run(title, description, tags, url, req.params.id);
  res.json({ ok: true });
});
app.delete('/api/projects/:id', requireAdmin, (req, res) => { db.prepare('DELETE FROM projects WHERE id=?').run(req.params.id); res.json({ ok: true }); });
app.get('/api/messages', requireAdmin, (req, res) => res.json(db.prepare('SELECT * FROM messages ORDER BY id DESC').all()));
app.delete('/api/messages/:id', requireAdmin, (req, res) => { db.prepare('DELETE FROM messages WHERE id=?').run(req.params.id); res.json({ ok: true }); });

// Local-only sign-in link, printed in the terminal at startup (disabled in production)
const magic = crypto.randomBytes(16).toString('hex');
const isLocal = (req) => ['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
app.get('/magic', (req, res) => {
  if (process.env.NODE_ENV === 'production' || !isLocal(req) || req.query.token !== magic) return res.status(403).send('Invalid or expired link.');
  res.setHeader('Set-Cookie', `sid=${makeToken()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`);
  res.redirect('/admin');
});

app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.listen(PORT, () => {
  console.log(`Portfolio running at http://localhost:${PORT}  (admin: /admin)`);
  if (process.env.NODE_ENV !== 'production') console.log(`Quick admin sign-in (this PC only): http://localhost:${PORT}/magic?token=${magic}`);
});
