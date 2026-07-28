// עוזר המאפייה - שרת פשוט (ללא ספריות חיצוניות, רק Node.js מובנה)
// הרצה: node server.js
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const url = require('url');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, 'data', 'db.json');
const SEED_RECIPES_FILE = path.join(ROOT, 'data', 'seed_recipes.json');
const PUBLIC_DIR = path.join(ROOT, 'public');

function todayStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ---------- אתחול נתונים (רק בפעם הראשונה) ----------
function loadSeedRecipes() {
  try {
    const raw = fs.readFileSync(SEED_RECIPES_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

function seedData() {
  const today = todayStr();
  const recipes = loadSeedRecipes();
  return {
    config: { adminPassword: 'מאפייה2026' },
    employees: [
      { id: 'e1', name: 'יוסי' },
      { id: 'e2', name: 'רותי' },
      { id: 'e3', name: 'משה' },
    ],
    recipes,
    checklists: [
      {
        id: 'c1',
        title: 'פתיחת בוקר',
        icon: '🔑',
        items: ['להדליק אורות', 'לנגב את השולחנות', 'לבדוק מלאי קמח וסוכר', 'להדליק את התנור'],
      },
      {
        id: 'c2',
        title: 'סגירת ערב',
        icon: '🌙',
        items: ['לנקות משטחי עבודה', 'לכבות את התנור', 'להוציא את הזבל', 'לכבות אורות ולנעול'],
      },
    ],
    productions: [],
    assignments: [
      { id: 'a1', date: today, employeeId: 'e1', type: 'checklist', refId: 'c1', status: 'todo', checkedItems: [] },
    ],
  };
}

function ensureData() {
  const dir = path.dirname(DATA_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(seedData(), null, 2), 'utf8');
  }
}

function readDB() {
  ensureData();
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function writeDB(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2), 'utf8');
}

// ---------- מנוע חישוב מתכונים (אחוזי אפייה) ----------
// percent הוא יחסי לרכיב הבסיס (בד"כ קמח=100%). סכום כל האחוזים * "יחידת בסיס" = משקל הבצק הכולל.
function computeRecipe(recipe, mode, inputValue) {
  let totalGrams;
  if (mode === 'units') {
    if (!recipe.unitWeightGrams) throw new Error('לא הוגדר משקל ליחידה למתכון הזה');
    totalGrams = inputValue * recipe.unitWeightGrams;
  } else {
    totalGrams = inputValue * 1000; // ק"ג -> גרם
  }
  const sumPercent = recipe.ingredients.reduce((s, i) => s + i.percent, 0);
  const baseUnit = totalGrams / sumPercent;
  const orderedIngredients = recipe.ingredients
    .map((ing, idx) => ({ ing, idx }))
    .sort((a, b) => {
      const ao = (a.ing.order === undefined || a.ing.order === null) ? a.idx : a.ing.order;
      const bo = (b.ing.order === undefined || b.ing.order === null) ? b.idx : b.ing.order;
      return ao - bo;
    })
    .map((x) => x.ing);
  const computedIngredients = orderedIngredients.map((i) => ({
    name: i.name,
    grams: Math.round(baseUnit * i.percent * 10) / 10,
    note: i.note || '',
  }));
  return { totalGrams: Math.round(totalGrams), computedIngredients };
}

// ---------- עזרי HTTP ----------
function sendJSON(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function notFound(res) {
  sendJSON(res, 404, { error: 'not found' });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function isAdmin(req, db) {
  const raw = req.headers['x-admin-password'];
  if (!raw) return false;
  let pw;
  try {
    pw = decodeURIComponent(raw);
  } catch (e) {
    pw = raw;
  }
  return pw === db.config.adminPassword;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

function serveStatic(req, res, pathname) {
  let filePath = pathname === '/' ? '/index.html' : pathname;
  filePath = path.join(PUBLIC_DIR, filePath);
  if (!filePath.startsWith(PUBLIC_DIR)) return notFound(res);
  fs.readFile(filePath, (err, data) => {
    if (err) return notFound(res);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

// ---------- לוגיקת API ----------
function taskSummary(db, a) {
  if (a.type === 'production') {
    const prod = db.productions.find((p) => p.id === a.refId);
    const recipe = prod ? db.recipes.find((r) => r.id === prod.recipeId) : null;
    return {
      id: a.id,
      type: a.type,
      status: a.status,
      title: recipe ? recipe.title : '(מתכון נמחק)',
      subtitle: prod ? `יעד: ${prod.mode === 'units' ? prod.inputValue + ' ' + (recipe ? recipe.unitLabel : 'יחידות') : prod.inputValue + ' ק"ג'}` : '',
      icon: '🥖',
    };
  } else {
    const checklist = db.checklists.find((c) => c.id === a.refId);
    return {
      id: a.id,
      type: a.type,
      status: a.status,
      title: checklist ? checklist.title : '(משימה נמחקה)',
      subtitle: '',
      icon: checklist ? checklist.icon : '📋',
    };
  }
}

async function handleApi(req, res, pathname, query) {
  const db = readDB();
  const method = req.method;

  // -------- ציבורי --------
  if (method === 'GET' && pathname === '/api/employees') {
    return sendJSON(res, 200, db.employees);
  }

  if (method === 'GET' && pathname === '/api/my-tasks') {
    const employeeId = query.employeeId;
    const date = query.date || todayStr();
    const list = db.assignments
      .filter((a) => a.employeeId === employeeId && a.date === date)
      .map((a) => taskSummary(db, a));
    return sendJSON(res, 200, list);
  }

  if (method === 'GET' && pathname.match(/^\/api\/assignment\/[^/]+$/)) {
    const id = pathname.split('/').pop();
    const a = db.assignments.find((x) => x.id === id);
    if (!a) return notFound(res);
    if (a.type === 'production') {
      const prod = db.productions.find((p) => p.id === a.refId);
      const recipe = prod ? db.recipes.find((r) => r.id === prod.recipeId) : null;
      return sendJSON(res, 200, { assignment: a, production: prod, recipe });
    } else {
      const checklist = db.checklists.find((c) => c.id === a.refId);
      return sendJSON(res, 200, { assignment: a, checklist });
    }
  }

  if (method === 'POST' && pathname.match(/^\/api\/assignment\/[^/]+\/complete$/)) {
    const id = pathname.split('/')[3];
    const a = db.assignments.find((x) => x.id === id);
    if (!a) return notFound(res);
    a.status = 'done';
    writeDB(db);
    return sendJSON(res, 200, { ok: true, assignment: a });
  }

  if (method === 'POST' && pathname.match(/^\/api\/assignment\/[^/]+\/check-item$/)) {
    const id = pathname.split('/')[3];
    const body = await readBody(req);
    const a = db.assignments.find((x) => x.id === id);
    if (!a) return notFound(res);
    const checklist = db.checklists.find((c) => c.id === a.refId);
    const set = new Set(a.checkedItems || []);
    if (body.checked) set.add(body.index);
    else set.delete(body.index);
    a.checkedItems = Array.from(set);
    if (checklist && a.checkedItems.length >= checklist.items.length) a.status = 'done';
    else a.status = 'todo';
    writeDB(db);
    return sendJSON(res, 200, { ok: true, assignment: a });
  }

  // -------- ניהול (דורש סיסמה) --------
  if (method === 'POST' && pathname === '/api/admin/login') {
    const body = await readBody(req);
    if (body.password === db.config.adminPassword) return sendJSON(res, 200, { ok: true });
    return sendJSON(res, 401, { ok: false, error: 'סיסמה שגויה' });
  }

  if (pathname.startsWith('/api/admin/')) {
    if (!isAdmin(req, db)) return sendJSON(res, 401, { error: 'נדרשת התחברות מנהל' });

    if (method === 'GET' && pathname === '/api/admin/data') {
      return sendJSON(res, 200, db);
    }

    if (method === 'GET' && pathname === '/api/admin/overview') {
      const date = query.date || todayStr();
      const rows = db.employees.map((emp) => {
        const tasks = db.assignments.filter((a) => a.employeeId === emp.id && a.date === date).map((a) => taskSummary(db, a));
        return { employee: emp, tasks };
      });
      return sendJSON(res, 200, { date, rows });
    }

    // חישוב תצוגה מקדימה (ללא שמירה)
    if (method === 'POST' && pathname === '/api/admin/compute-preview') {
      const body = await readBody(req);
      const recipe = db.recipes.find((r) => r.id === body.recipeId);
      if (!recipe) return sendJSON(res, 404, { error: 'מתכון לא נמצא' });
      try {
        const result = computeRecipe(recipe, body.mode, Number(body.inputValue));
        return sendJSON(res, 200, result);
      } catch (e) {
        return sendJSON(res, 400, { error: String(e.message || e) });
      }
    }

    // עובדים
    if (method === 'POST' && pathname === '/api/admin/employees') {
      const body = await readBody(req);
      const emp = { id: 'e' + crypto.randomUUID().slice(0, 8), name: body.name };
      db.employees.push(emp);
      writeDB(db);
      return sendJSON(res, 200, emp);
    }
    if (method === 'DELETE' && pathname.match(/^\/api\/admin\/employees\/[^/]+$/)) {
      const id = pathname.split('/').pop();
      db.employees = db.employees.filter((e) => e.id !== id);
      db.assignments = db.assignments.filter((a) => a.employeeId !== id);
      writeDB(db);
      return sendJSON(res, 200, { ok: true });
    }

    // מתכונים
    if (method === 'POST' && pathname === '/api/admin/recipes') {
      const body = await readBody(req);
      if (body.id) {
        const idx = db.recipes.findIndex((r) => r.id === body.id);
        if (idx >= 0) db.recipes[idx] = body;
        else db.recipes.push(body);
      } else {
        body.id = 'r' + crypto.randomUUID().slice(0, 8);
        db.recipes.push(body);
      }
      writeDB(db);
      return sendJSON(res, 200, body);
    }
    if (method === 'DELETE' && pathname.match(/^\/api\/admin\/recipes\/[^/]+$/)) {
      const id = pathname.split('/').pop();
      db.recipes = db.recipes.filter((r) => r.id !== id);
      writeDB(db);
      return sendJSON(res, 200, { ok: true });
    }

    // צ'ק-ליסטים
    if (method === 'POST' && pathname === '/api/admin/checklists') {
      const body = await readBody(req);
      if (body.id) {
        const idx = db.checklists.findIndex((c) => c.id === body.id);
        if (idx >= 0) db.checklists[idx] = body;
        else db.checklists.push(body);
      } else {
        body.id = 'c' + crypto.randomUUID().slice(0, 8);
        db.checklists.push(body);
      }
      writeDB(db);
      return sendJSON(res, 200, body);
    }
    if (method === 'DELETE' && pathname.match(/^\/api\/admin\/checklists\/[^/]+$/)) {
      const id = pathname.split('/').pop();
      db.checklists = db.checklists.filter((c) => c.id !== id);
      db.assignments = db.assignments.filter((a) => !(a.type === 'checklist' && a.refId === id));
      writeDB(db);
      return sendJSON(res, 200, { ok: true });
    }

    // תוכנית ייצור יומית (production)
    if (method === 'GET' && pathname === '/api/admin/productions') {
      const date = query.date || todayStr();
      const list = db.productions.filter((p) => p.date === date);
      return sendJSON(res, 200, list);
    }
    if (method === 'POST' && pathname === '/api/admin/productions') {
      const body = await readBody(req);
      const recipe = db.recipes.find((r) => r.id === body.recipeId);
      if (!recipe) return sendJSON(res, 404, { error: 'מתכון לא נמצא' });
      let result;
      try {
        result = computeRecipe(recipe, body.mode, Number(body.inputValue));
      } catch (e) {
        return sendJSON(res, 400, { error: String(e.message || e) });
      }
      if (body.id) {
        // עדכון ייצור קיים (עריכת כמות/אופן הזנה) - מחשב מחדש
        const idx = db.productions.findIndex((p) => p.id === body.id);
        if (idx < 0) return sendJSON(res, 404, { error: 'הייצור לא נמצא' });
        db.productions[idx] = {
          ...db.productions[idx],
          recipeId: recipe.id,
          mode: body.mode,
          inputValue: Number(body.inputValue),
          totalGrams: result.totalGrams,
          computedIngredients: result.computedIngredients,
        };
        writeDB(db);
        return sendJSON(res, 200, db.productions[idx]);
      }
      const prod = {
        id: 'p' + crypto.randomUUID().slice(0, 8),
        date: body.date || todayStr(),
        recipeId: recipe.id,
        mode: body.mode,
        inputValue: Number(body.inputValue),
        totalGrams: result.totalGrams,
        computedIngredients: result.computedIngredients,
      };
      db.productions.push(prod);
      writeDB(db);
      return sendJSON(res, 200, prod);
    }
    if (method === 'DELETE' && pathname.match(/^\/api\/admin\/productions\/[^/]+$/)) {
      const id = pathname.split('/').pop();
      db.productions = db.productions.filter((p) => p.id !== id);
      db.assignments = db.assignments.filter((a) => !(a.type === 'production' && a.refId === id));
      writeDB(db);
      return sendJSON(res, 200, { ok: true });
    }

    // הקצאות
    if (method === 'POST' && pathname === '/api/admin/assignments') {
      const body = await readBody(req);
      const a = {
        id: 'a' + crypto.randomUUID().slice(0, 8),
        date: body.date || todayStr(),
        employeeId: body.employeeId,
        type: body.type, // 'production' | 'checklist'
        refId: body.refId,
        status: 'todo',
        checkedItems: [],
      };
      db.assignments.push(a);
      writeDB(db);
      return sendJSON(res, 200, a);
    }
    if (method === 'DELETE' && pathname.match(/^\/api\/admin\/assignments\/[^/]+$/)) {
      const id = pathname.split('/').pop();
      db.assignments = db.assignments.filter((a) => a.id !== id);
      writeDB(db);
      return sendJSON(res, 200, { ok: true });
    }

    if (method === 'POST' && pathname === '/api/admin/change-password') {
      const body = await readBody(req);
      db.config.adminPassword = body.newPassword;
      writeDB(db);
      return sendJSON(res, 200, { ok: true });
    }
  }

  return notFound(res);
}

const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = decodeURIComponent(parsed.pathname);

  if (pathname.startsWith('/api/')) {
    try {
      await handleApi(req, res, pathname, parsed.query);
    } catch (e) {
      console.error(e);
      sendJSON(res, 500, { error: 'שגיאת שרת', details: String(e) });
    }
    return;
  }

  serveStatic(req, res, pathname);
});

ensureData();
server.listen(PORT, () => {
  console.log(`עוזר המאפייה רץ על http://localhost:${PORT}`);
});
