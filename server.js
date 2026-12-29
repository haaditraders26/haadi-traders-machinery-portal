// Haadi Traders Machinery Portal — standalone app (no Muse needed).
// Storage: Neon Postgres when DATABASE_URL is set; local JSON file otherwise (DEV ONLY).
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
app.use(express.json({ limit: '40mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- password hashing (Node scrypt) ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return salt + ':' + hash;
}
function verifyPassword(pw, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const calc = crypto.scryptSync(pw, salt, 64);
  const orig = Buffer.from(hash, 'hex');
  return calc.length === orig.length && crypto.timingSafeEqual(calc, orig);
}

// ---------- storage layer ----------
const usePg = !!process.env.DATABASE_URL;
let pool = null;
const DATA_FILE = path.join(__dirname, 'data.json');
let jsonDb = { users: [], machines: [], media: [], sessions: [], seq: { user: 1, machine: 1, media: 1 } };

function saveJson() { fs.writeFileSync(DATA_FILE, JSON.stringify(jsonDb)); }
function loadJson() {
  if (fs.existsSync(DATA_FILE)) { try { jsonDb = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { console.error('data.json unreadable, starting fresh', e.message); } }
}

const store = {
  async init() {
    if (usePg) {
      const { Pool } = require('pg');
      pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, display_name TEXT, role TEXT NOT NULL, password_hash TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS machines (id SERIAL PRIMARY KEY, code TEXT UNIQUE, title TEXT, brand TEXT, model TEXT, category TEXT, year INT, hours INT, condition TEXT, location TEXT, price_pkr BIGINT, show_price BOOLEAN DEFAULT true, status TEXT DEFAULT 'available', description TEXT, specs TEXT, featured BOOLEAN DEFAULT false, is_sample BOOLEAN DEFAULT false, enquiry_count INT DEFAULT 0, created_at TIMESTAMPTZ DEFAULT now());
        CREATE TABLE IF NOT EXISTS media (id SERIAL PRIMARY KEY, machine_id INT REFERENCES machines(id) ON DELETE CASCADE, kind TEXT, mime TEXT, filename TEXT, data TEXT, is_cover BOOLEAN DEFAULT false, created_at TIMESTAMPTZ DEFAULT now());
        CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INT, expires_at TIMESTAMPTZ);
      `);
      console.log('Storage: Neon/Postgres (DATABASE_URL set)');
    } else {
      loadJson();
      console.log('Storage: local JSON file data.json — DEV ONLY, data will not persist on Render. Set DATABASE_URL (Neon) for production.');
    }
  },
  // users
  async getUserByName(username) {
    if (usePg) { const r = await pool.query('SELECT * FROM users WHERE lower(username)=lower($1)', [username]); return r.rows[0] ? mapUser(r.rows[0]) : null; }
    return jsonDb.users.find(u => u.username.toLowerCase() === String(username).toLowerCase()) || null;
  },
  async getUserById(id) {
    if (usePg) { const r = await pool.query('SELECT * FROM users WHERE id=$1', [id]); return r.rows[0] ? mapUser(r.rows[0]) : null; }
    return jsonDb.users.find(u => u.id === id) || null;
  },
  async listUsers() {
    if (usePg) { const r = await pool.query('SELECT id,username,display_name,role FROM users ORDER BY id'); return r.rows.map(mapUser); }
    return jsonDb.users.map(({ passwordHash, ...u }) => u);
  },
  async createUser(username, displayName, role, password) {
    const passwordHash = hashPassword(password);
    if (usePg) { const r = await pool.query('INSERT INTO users(username,display_name,role,password_hash) VALUES($1,$2,$3,$4) RETURNING *', [username, displayName, role, passwordHash]); return mapUser(r.rows[0]); }
    const u = { id: jsonDb.seq.user++, username, displayName, role, passwordHash };
    jsonDb.users.push(u); saveJson(); return u;
  },
  async setPassword(userId, password) {
    const passwordHash = hashPassword(password);
    if (usePg) { await pool.query('UPDATE users SET password_hash=$1 WHERE id=$2', [passwordHash, userId]); return; }
    const u = jsonDb.users.find(x => x.id === userId); if (u) { u.passwordHash = passwordHash; saveJson(); }
  },
  // sessions
  async createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    if (usePg) await pool.query('INSERT INTO sessions(token,user_id,expires_at) VALUES($1,$2,$3)', [token, userId, expires]);
    else { jsonDb.sessions.push({ token, userId, expiresAt: expires.toISOString() }); saveJson(); }
    return token;
  },
  async getSessionUser(token) {
    if (!token) return null;
    if (usePg) {
      const r = await pool.query('SELECT user_id FROM sessions WHERE token=$1 AND expires_at>now()', [token]);
      return r.rows[0] ? store.getUserById(r.rows[0].user_id) : null;
    }
    const s = jsonDb.sessions.find(s => s.token === token && new Date(s.expiresAt) > new Date());
    return s ? store.getUserById(s.userId) : null;
  },
  async deleteSession(token) {
    if (usePg) await pool.query('DELETE FROM sessions WHERE token=$1', [token]);
    else { jsonDb.sessions = jsonDb.sessions.filter(s => s.token !== token); saveJson(); }
  },
  // machines
  async listMachines() {
    if (usePg) {
      const r = await pool.query('SELECT * FROM machines ORDER BY featured DESC, id DESC');
      const media = await pool.query('SELECT id,machine_id,kind,mime,filename,is_cover FROM media ORDER BY is_cover DESC, id');
      return r.rows.map(row => { const m = mapMachine(row); m.media = media.rows.filter(x => x.machine_id === m.id).map(mapMedia); return m; });
    }
    return jsonDb.machines.slice().sort((a, b) => (b.featured - a.featured) || (b.id - a.id))
      .map(m => ({ ...m, media: jsonDb.media.filter(x => x.machineId === m.id).map(({ data, ...rest }) => rest) }));
  },
  async getMachine(id) {
    const all = await store.listMachines();
    return all.find(m => m.id === Number(id)) || null;
  },
  async countMachines() {
    if (usePg) { const r = await pool.query('SELECT count(*)::int c FROM machines'); return r.rows[0].c; }
    return jsonDb.machines.length;
  },
  async createMachine(m) {
    if (usePg) {
      const r = await pool.query(`INSERT INTO machines(code,title,brand,model,category,year,hours,condition,location,price_pkr,show_price,status,description,specs,featured,is_sample)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [m.code, m.title, m.brand, m.model, m.category, m.year, m.hours, m.condition, m.location, m.pricePkr, m.showPrice, m.status, m.description, m.specs, m.featured, m.isSample]);
      return mapMachine(r.rows[0]);
    }
    const row = { id: jsonDb.seq.machine++, enquiryCount: 0, ...m };
    jsonDb.machines.push(row); saveJson(); return row;
  },
  async updateMachine(id, m) {
    if (usePg) {
      const r = await pool.query(`UPDATE machines SET title=$1,brand=$2,model=$3,category=$4,year=$5,hours=$6,condition=$7,location=$8,price_pkr=$9,show_price=$10,status=$11,description=$12,specs=$13,featured=$14,is_sample=$15 WHERE id=$16 RETURNING *`,
        [m.title, m.brand, m.model, m.category, m.year, m.hours, m.condition, m.location, m.pricePkr, m.showPrice, m.status, m.description, m.specs, m.featured, m.isSample, id]);
      return r.rows[0] ? mapMachine(r.rows[0]) : null;
    }
    const row = jsonDb.machines.find(x => x.id === Number(id));
    if (!row) return null;
    Object.assign(row, m); saveJson(); return row;
  },
  async deleteMachine(id) {
    if (usePg) { await pool.query('DELETE FROM machines WHERE id=$1', [id]); return; }
    jsonDb.machines = jsonDb.machines.filter(x => x.id !== Number(id));
    jsonDb.media = jsonDb.media.filter(x => x.machineId !== Number(id));
    saveJson();
  },
  async deleteSamples() {
    if (usePg) { const r = await pool.query('DELETE FROM machines WHERE is_sample=true'); return r.rowCount; }
    const before = jsonDb.machines.length;
    const sampleIds = jsonDb.machines.filter(m => m.isSample).map(m => m.id);
    jsonDb.machines = jsonDb.machines.filter(m => !m.isSample);
    jsonDb.media = jsonDb.media.filter(x => !sampleIds.includes(x.machineId));
    saveJson(); return before - jsonDb.machines.length;
  },
  async bumpEnquiry(id) {
    if (usePg) await pool.query('UPDATE machines SET enquiry_count=enquiry_count+1 WHERE id=$1', [id]);
    else { const m = jsonDb.machines.find(x => x.id === Number(id)); if (m) { m.enquiryCount = (m.enquiryCount || 0) + 1; saveJson(); } }
  },
  // media
  async addMedia(machineId, kind, mime, filename, dataBase64) {
    if (usePg) {
      const existing = await pool.query('SELECT count(*)::int c FROM media WHERE machine_id=$1', [machineId]);
      const r = await pool.query('INSERT INTO media(machine_id,kind,mime,filename,data,is_cover) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,machine_id,kind,mime,filename,is_cover',
        [machineId, kind, mime, filename, dataBase64, existing.rows[0].c === 0]);
      return mapMedia(r.rows[0]);
    }
    const isCover = !jsonDb.media.some(x => x.machineId === Number(machineId));
    const row = { id: jsonDb.seq.media++, machineId: Number(machineId), kind, mime, filename, data: dataBase64, isCover };
    jsonDb.media.push(row); saveJson();
    const { data, ...rest } = row; return rest;
  },
  async getMedia(id) {
    if (usePg) { const r = await pool.query('SELECT * FROM media WHERE id=$1', [id]); return r.rows[0] ? mapMedia(r.rows[0], true) : null; }
    return jsonDb.media.find(x => x.id === Number(id)) || null;
  },
  async deleteMedia(id) {
    if (usePg) { await pool.query('DELETE FROM media WHERE id=$1', [id]); return; }
    jsonDb.media = jsonDb.media.filter(x => x.id !== Number(id)); saveJson();
  },
  async setCover(id) {
    const media = await store.getMedia(id);
    if (!media) return false;
    if (usePg) {
      await pool.query('UPDATE media SET is_cover=false WHERE machine_id=$1', [media.machineId]);
      await pool.query('UPDATE media SET is_cover=true WHERE id=$1', [id]);
    } else {
      jsonDb.media.forEach(x => { if (x.machineId === media.machineId) x.isCover = x.id === Number(id); });
      saveJson();
    }
    return true;
  }
};

function mapUser(r) { return { id: r.id, username: r.username, displayName: r.display_name, role: r.role, passwordHash: r.password_hash }; }
function mapMachine(r) {
  return { id: r.id, code: r.code, title: r.title, brand: r.brand, model: r.model, category: r.category, year: r.year, hours: r.hours, condition: r.condition, location: r.location, pricePkr: r.price_pkr === null ? null : Number(r.price_pkr), showPrice: r.show_price, status: r.status, description: r.description, specs: r.specs, featured: r.featured, isSample: r.is_sample, enquiryCount: r.enquiry_count, media: [] };
}
function mapMedia(r, withData) {
  const m = { id: r.id, machineId: r.machine_id, kind: r.kind, mime: r.mime, filename: r.filename, isCover: r.is_cover };
  if (withData) m.data = r.data;
  return m;
}

// ---------- seeding ----------
const SAMPLES = [
  { code: 'HT-EX-001', title: 'Sample: 20-ton hydraulic excavator', brand: 'CAT', model: '320', category: 'Excavator', year: 2018, hours: 8200, condition: 'Good', location: 'Islamabad (sample)', pricePkr: 18500000, showPrice: true, status: 'available', featured: true },
  { code: 'HT-WL-002', title: 'Sample: wheel loader', brand: 'Komatsu', model: 'WA380', category: 'Wheel Loader', year: 2017, hours: 9600, condition: 'Good', location: 'Rawalpindi (sample)', pricePkr: 15200000, showPrice: true, status: 'available', featured: false },
  { code: 'HT-DZ-003', title: 'Sample: bulldozer', brand: 'Komatsu', model: 'D65', category: 'Bulldozer', year: 2016, hours: 11400, condition: 'Fair', location: 'Islamabad (sample)', pricePkr: 13800000, showPrice: true, status: 'reserved', featured: false },
  { code: 'HT-DT-004', title: 'Sample: dump truck', brand: 'Shacman', model: 'F3000', category: 'Dump Truck', year: 2019, hours: null, condition: 'Good', location: 'Taxila (sample)', pricePkr: null, showPrice: false, status: 'available', featured: false },
  { code: 'HT-CR-005', title: 'Sample: mobile crane', brand: 'Tadano', model: '50-ton class', category: 'Crane', year: 2015, hours: 7300, condition: 'Good', location: 'Islamabad (sample)', pricePkr: 32000000, showPrice: true, status: 'sold', featured: false },
  { code: 'HT-RR-006', title: 'Sample: road roller', brand: 'CAT', model: 'CS56', category: 'Road Roller', year: 2018, hours: 5100, condition: 'Excellent', location: 'Rawalpindi (sample)', pricePkr: 9800000, showPrice: true, status: 'available', featured: false }
];

async function seed() {
  const seeds = [
    { username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD, displayName: 'Admin', role: 'admin' },
    { username: process.env.HAAD_USERNAME, password: process.env.HAAD_PASSWORD, displayName: 'Haad', role: 'editor' }
  ];
  for (const s of seeds) {
    if (!s.username || !s.password) {
      console.warn(`WARNING: ${s.role} user NOT created — set ${s.role === 'admin' ? 'ADMIN_USERNAME/ADMIN_PASSWORD' : 'HAAD_USERNAME/HAAD_PASSWORD'} env vars and restart. No default password exists.`);
      continue;
    }
    if (!(await store.getUserByName(s.username))) {
      await store.createUser(s.username, s.displayName, s.role, s.password);
      console.log(`Created ${s.role} user "${s.username}"`);
    }
  }
  if (process.env.SEED_SAMPLES === 'true' && (await store.countMachines()) === 0) {
    for (const s of SAMPLES) {
      await store.createMachine({ ...s, description: 'SAMPLE listing for portal review only — this is not a real machine for sale. It will be replaced with real machinery photos and details.', specs: 'Sample specifications', isSample: true });
    }
    console.log('Seeded 6 SAMPLE listings');
  }
}

// ---------- auth helpers ----------
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
async function currentUser(req) { return store.getSessionUser(parseCookies(req).session); }
async function requireAuth(req, res, next) {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: 'Login required' });
  req.user = user; next();
}
async function requireAdmin(req, res, next) {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: 'Login required' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  req.user = user; next();
}
const publicUser = u => u ? { id: u.id, username: u.username, displayName: u.displayName, role: u.role } : null;

// ---------- machine input ----------
const PREFIX = { 'Excavator': 'EX', 'Wheel Loader': 'WL', 'Bulldozer': 'DZ', 'Dump Truck': 'DT', 'Crane': 'CR', 'Road Roller': 'RR', 'Grader': 'GR', 'Forklift': 'FL', 'Generator': 'GN', 'Truck': 'TR' };
async function nextCode(category) {
  const prefix = PREFIX[category] || 'MC';
  const all = await store.listMachines();
  let max = 0;
  for (const m of all) {
    const match = new RegExp('^HT-' + prefix + '-(\\d+)$').exec(m.code || '');
    if (match) max = Math.max(max, parseInt(match[1], 10));
  }
  return 'HT-' + prefix + '-' + String(max + 1).padStart(3, '0');
}
function cleanMachine(body) {
  const num = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : Number(v);
  return {
    title: String(body.title || '').trim(),
    brand: String(body.brand || '').trim(),
    model: String(body.model || '').trim(),
    category: String(body.category || 'Excavator').trim(),
    year: num(body.year), hours: num(body.hours),
    condition: String(body.condition || 'Good').trim(),
    location: String(body.location || '').trim(),
    pricePkr: num(body.pricePkr),
    showPrice: body.showPrice !== false && body.showPrice !== 'false',
    status: ['available', 'reserved', 'sold', 'draft'].includes(body.status) ? body.status : 'available',
    description: String(body.description || ''),
    specs: String(body.specs || ''),
    featured: !!body.featured, isSample: !!body.isSample
  };
}

// ---------- API ----------
app.get('/api/me', async (req, res) => res.json({ user: publicUser(await currentUser(req)) }));

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  const user = username ? await store.getUserByName(username) : null;
  if (!user || !verifyPassword(String(password || ''), user.passwordHash)) {
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  const token = await store.createSession(user.id);
  res.setHeader('Set-Cookie', `session=${token}; HttpOnly; Path=/; Max-Age=${7 * 24 * 3600}; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
  res.json({ user: publicUser(user) });
});

app.post('/api/logout', async (req, res) => {
  await store.deleteSession(parseCookies(req).session);
  res.setHeader('Set-Cookie', 'session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
  res.json({ ok: true });
});

app.post('/api/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });
  if (!verifyPassword(String(currentPassword || ''), req.user.passwordHash)) return res.status(401).json({ error: 'Current password is wrong' });
  await store.setPassword(req.user.id, String(newPassword));
  res.json({ ok: true });
});

app.get('/api/admin/users', requireAdmin, async (req, res) => res.json({ users: await store.listUsers() }));

app.post('/api/admin/reset-password', requireAdmin, async (req, res) => {
  const { username, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });
  const target = username ? await store.getUserByName(username) : null;
  if (!target) return res.status(404).json({ error: 'User not found' });
  await store.setPassword(target.id, String(newPassword));
  res.json({ ok: true });
});

app.get('/api/machines', async (req, res) => {
  const user = await currentUser(req);
  let machines = await store.listMachines();
  if (!user) machines = machines.filter(m => m.status !== 'draft');
  res.json({ machines, user: publicUser(user) });
});

app.get('/api/machines/:id', async (req, res) => {
  const machine = await store.getMachine(req.params.id);
  if (!machine) return res.status(404).json({ error: 'Not found' });
  if (machine.status === 'draft' && !(await currentUser(req))) return res.status(404).json({ error: 'Not found' });
  res.json({ machine });
});

app.post('/api/machines/remove-samples', requireAuth, async (req, res) => {
  res.json({ ok: true, removed: await store.deleteSamples() });
});

app.post('/api/machines', requireAuth, async (req, res) => {
  const m = cleanMachine(req.body || {});
  if (!m.title || !m.brand || !m.model) return res.status(400).json({ error: 'Title, brand and model are required' });
  m.code = await nextCode(m.category);
  const created = await store.createMachine(m);
  res.status(201).json({ machine: { ...created, media: [] } });
});

app.put('/api/machines/:id', requireAuth, async (req, res) => {
  const existing = await store.getMachine(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const m = cleanMachine(req.body || {});
  if (!m.title || !m.brand || !m.model) return res.status(400).json({ error: 'Title, brand and model are required' });
  const updated = await store.updateMachine(req.params.id, m);
  res.json({ machine: { ...updated, code: existing.code, enquiryCount: existing.enquiryCount, media: existing.media } });
});

app.delete('/api/machines/:id', requireAuth, async (req, res) => {
  await store.deleteMachine(req.params.id);
  res.json({ ok: true });
});

app.post('/api/machines/:id/enquiry', async (req, res) => {
  await store.bumpEnquiry(req.params.id);
  res.json({ ok: true });
});

app.post('/api/machines/:id/media', requireAuth, async (req, res) => {
  const machine = await store.getMachine(req.params.id);
  if (!machine) return res.status(404).json({ error: 'Machine not found' });
  const { filename, mime, dataBase64 } = req.body || {};
  if (!mime || !dataBase64) return res.status(400).json({ error: 'File data missing' });
  const isVideo = mime.startsWith('video/');
  const isImage = mime.startsWith('image/');
  if (!isVideo && !isImage) return res.status(400).json({ error: 'Only photos and videos allowed' });
  const bytes = Math.floor(dataBase64.length * 3 / 4);
  const limit = isVideo ? 25 * 1024 * 1024 : 5 * 1024 * 1024;
  if (bytes > limit) return res.status(413).json({ error: isVideo ? 'Video too large (max 25MB). Compress it or share via YouTube.' : 'Photo too large (max 5MB)' });
  const media = await store.addMedia(req.params.id, isVideo ? 'video' : 'photo', mime, String(filename || 'upload'), dataBase64);
  res.status(201).json({ media });
});

app.delete('/api/media/:id', requireAuth, async (req, res) => {
  await store.deleteMedia(req.params.id);
  res.json({ ok: true });
});

app.post('/api/media/:id/cover', requireAuth, async (req, res) => {
  const ok = await store.setCover(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Media not found' });
  res.json({ ok: true });
});

app.get('/media/:id', async (req, res) => {
  const media = await store.getMedia(req.params.id);
  if (!media || !media.data) return res.status(404).send('Not found');
  const buf = Buffer.from(media.data, 'base64');
  res.setHeader('Content-Type', media.mime);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(buf);
});

app.get('/healthz', (req, res) => res.json({ ok: true }));

store.init().then(seed).then(() => {
  app.listen(PORT, () => console.log(`Haadi Traders Machinery Portal listening on port ${PORT}`));
}).catch(err => { console.error('Startup failed:', err); process.exit(1); });
