// עזרים משותפים לכל דפי האפליקציה

async function apiGet(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('שגיאה בטעינת הנתונים');
  return res.json();
}

async function apiPost(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'שגיאה בשמירה');
  return data;
}

async function apiDelete(url) {
  const res = await fetch(url, { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'שגיאה במחיקה');
  return data;
}

function adminHeaders() {
  const pw = sessionStorage.getItem('adminPassword');
  // מקודד ב-encodeURIComponent כדי שגם סיסמה בעברית תעבור בבטחה ב-HTTP header
  return pw ? { 'X-Admin-Password': encodeURIComponent(pw) } : {};
}

async function adminGet(url) {
  const res = await fetch(url, { headers: adminHeaders() });
  if (res.status === 401) {
    location.href = '/admin/login.html';
    throw new Error('נדרשת התחברות');
  }
  if (!res.ok) throw new Error('שגיאה בטעינת הנתונים');
  return res.json();
}

async function adminPost(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...adminHeaders() },
    body: JSON.stringify(body || {}),
  });
  if (res.status === 401) {
    location.href = '/admin/login.html';
    throw new Error('נדרשת התחברות');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'שגיאה בשמירה');
  return data;
}

async function adminDelete(url) {
  const res = await fetch(url, { method: 'DELETE', headers: adminHeaders() });
  if (res.status === 401) {
    location.href = '/admin/login.html';
    throw new Error('נדרשת התחברות');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'שגיאה במחיקה');
  return data;
}

function requireAdminAuth() {
  if (!sessionStorage.getItem('adminPassword')) {
    location.href = '/admin/login.html';
  }
}

function formatWeight(grams) {
  if (grams >= 1000) {
    return (grams / 1000).toFixed(2).replace(/\.00$/, '') + ' ק"ג';
  }
  return Math.round(grams * 10) / 10 + ' גרם';
}

function todayStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function getEmployeeId() {
  return localStorage.getItem('employeeId');
}

function requireEmployee() {
  if (!getEmployeeId()) {
    location.href = '/index.html';
  }
}

function qs(name) {
  return new URLSearchParams(location.search).get(name);
}
