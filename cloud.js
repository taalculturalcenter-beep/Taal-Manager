/* TAAL Manager — cloud layer: login, roles, live sync (Firestore), staff admin, Google Drive backup.
   Works on top of the original app code: the app keeps using the in-memory `db` object and calling save();
   this file loads/saves that data to the cloud instead of localStorage. */
(function () {
  'use strict';
  const CFG = window.FIREBASE_CONFIG || {};
  const configured = CFG.apiKey && !/PASTE/i.test(CFG.apiKey);
  const q = s => document.querySelector(s);
  const COLS = {
    students: r => r.id,
    attendance: r => r.studentId + '_' + r.date + (r.course ? '_' + r.course : ''),
    fees: r => r.studentId + '_' + r.month,
    transactions: r => r.id
  };
  const ADMIN_PAGES = ['dashboard', 'students', 'attendance', 'fees', 'income', 'expenses', 'reports', 'staff', 'campuses', 'settings'];
  const STAFF_PAGES = ['students', 'attendance', 'fees', 'expenses'];
  let me = null, auth, fs, unsubs = [], synced = {}, staff = [], allowed = STAFF_PAGES, home = 'attendance', renderTimer;

  const isAdmin = () => !!me && me.role === 'admin';
  window.isAdmin = isAdmin;
  const stable = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.keys(v).sort().reduce((a, x) => (a[x] = v[x], a), {}) : v);
  const docId = k => encodeURIComponent(String(k)).replace(/\./g, '%2E');

  function toast(msg) {
    let t = q('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 5000);
  }

  /* ---------- Login ---------- */
  function showLogin(msg) { q('#login').classList.add('open'); q('#loginMsg').textContent = msg || ''; q('#loginBtn').disabled = false; }
  function hideLogin() { q('#login').classList.remove('open'); }
  function loginError(e) {
    const c = e && e.code || '';
    if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(c)) return 'Wrong email or password.';
    if (/too-many/.test(c)) return 'Too many attempts. Please wait a few minutes and try again.';
    if (/network/.test(c)) return 'No internet connection. Connect once to sign in.';
    return (e && e.message) || 'Could not sign in.';
  }
  window.cloudLogin = async function (ev) {
    ev.preventDefault();
    const btn = q('#loginBtn'); btn.disabled = true; q('#loginMsg').textContent = '';
    try { await auth.signInWithEmailAndPassword(q('#loginEmail').value.trim(), q('#loginPass').value); }
    catch (e) { q('#loginMsg').textContent = loginError(e); btn.disabled = false; }
  };
  window.cloudForgot = async function () {
    const email = q('#loginEmail').value.trim();
    if (!email) { q('#loginMsg').textContent = 'Type your email above first.'; return; }
    try { await auth.sendPasswordResetEmail(email); q('#loginMsg').textContent = 'Password reset email sent.'; }
    catch (e) { q('#loginMsg').textContent = loginError(e); }
  };
  window.cloudLogout = function () { if (confirm('Log out?')) auth.signOut(); };

  async function onAuth(u) {
    unsubs.forEach(f => f()); unsubs = []; synced = {}; me = null;
    db.students = []; db.attendance = []; db.fees = []; db.transactions = [];
    if (!u) { q('#loginPass').value = ''; showLogin(); return; }
    try {
      const snap = await fs.collection('users').doc(u.uid).get();
      if (!snap.exists || snap.data().active === false) {
        await auth.signOut();
        showLogin(snap.exists ? 'This account has been disabled. Ask the admin.' : 'This login has no access yet. Ask the admin to set it up.');
        return;
      }
      me = snap.data(); me.uid = u.uid;
    } catch (e) { await auth.signOut(); showLogin('Could not load your account. Check your internet and try again.'); return; }
    applyRole(); listen(); hideLogin(); render();
  }

  /* ---------- Role-based UI ---------- */
  function applyRole() {
    const adm = isAdmin();
    allowed = adm ? ADMIN_PAGES : STAFF_PAGES; home = adm ? 'dashboard' : 'attendance';
    const nav = q('#nav');
    if (adm && !nav.querySelector('[data-page=staff]')) {
      const b = document.createElement('button'); b.dataset.page = 'staff'; b.innerHTML = '&#128101; &nbsp; Staff &amp; Access';
      nav.insertBefore(b, nav.querySelector('[data-page=settings]'));
    }
    nav.querySelectorAll('button').forEach(b => b.style.display = allowed.includes(b.dataset.page) ? '' : 'none');
    q('#whoami').textContent = (me.name || me.email) + ' · ' + (adm ? 'Admin' : 'Staff');
    q('#exportBtn').style.display = adm ? '' : 'none';
    q('#accountFilter').style.display = adm ? '' : 'none';
    const cf = q('#campusFilter');
    if (!adm) me.campus = 'All'; cf.disabled = false; refreshCampusFilter();
    account = 'All'; page = home;
    nav.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  }

  const _render = window.render;
  window.render = function () {
    if (!me) return;
    if (!allowed.includes(page)) page = home;
    if (page === 'staff') return staffPage();
    _render();
    if (isAdmin()) staleNotice();
  };
  const scheduleRender = () => { clearTimeout(renderTimer); renderTimer = setTimeout(() => window.render(), 80); };

  /* ---------- Live sync ---------- */
  function listen() {
    const scoped = c => {
      return fs.collection(c);
    };
    Object.keys(COLS).forEach(c => {
      if (c === 'transactions' && !isAdmin()) {
        // Staff can read expense entries only; income ledger remains admin-only.
        unsubs.push(fs.collection('transactions').where('type', '==', 'Expense').onSnapshot(s => {
          const arr = [], m = new Map();
          s.forEach(d => { const r = d.data(); arr.push(r); m.set(docId(COLS.transactions(r)), stable(r)); });
          db.transactions = arr; synced.transactions = m; scheduleRender();
        }, e => toast('Sync problem (expenses): ' + e.message)));
        return;
      }
      unsubs.push(scoped(c).onSnapshot(s => {
        const arr = [], m = new Map();
        s.forEach(d => { const r = d.data(); arr.push(r); m.set(docId(COLS[c](r)), stable(r)); });
        db[c] = arr; synced[c] = m; scheduleRender();
      }, e => toast('Sync problem (' + c + '): ' + e.message)));
    });
    unsubs.push(fs.collection('settings').doc('main').onSnapshot(d => {
      if (d.exists) { db.settings = Object.assign({ name: 'TAAL Manager' }, d.data()); synced.settings = stable(db.settings); }
      q('#brand').textContent = db.settings.name || 'TAAL Manager'; scheduleRender();
    }));
    unsubs.push(fs.collection('campuses').onSnapshot(async s => {
      campusList = s.docs.map(d => d.data()).filter(x => x.active !== false).map(x => x.name).filter(Boolean).sort((a,b)=>a.localeCompare(b));
      if (!campusList.length && isAdmin()) {
        for (const name of ['Sector 18','Sector 11']) await fs.collection('campuses').doc(encodeURIComponent(name)).set({name,active:true,createdAt:Date.now()});
        return;
      }
      if (!campusList.length) campusList = ['Sector 18','Sector 11'];
      if (!campusList.includes(campus)) campus = campusList[0];
      refreshCampusFilter(); scheduleRender();
    }, e => toast('Campus list could not load: '+e.message)));
    if (isAdmin()) unsubs.push(fs.collection('users').onSnapshot(s => { staff = s.docs.map(d => d.data()); if (page === 'staff') scheduleRender(); }));
  }

  // Campus creation must run inside this cloud layer, where Firestore (fs) is defined.
  window.cloudAddCampus = async function (name) {
    if (!isAdmin()) throw new Error('Only an admin can add campuses.');
    if (!name || !name.trim()) throw new Error('Enter a campus name.');
    name = name.trim();
    const id = encodeURIComponent(name).replace(/[\/.#$\[\]]/g, '_');
    await fs.collection('campuses').doc(id).set({ name, active: true, createdAt: Date.now() });
    if (!campusList.includes(name)) campusList.push(name);
    campusList.sort((a, b) => a.localeCompare(b));
    campus = name;
    refreshCampusFilter();
    scheduleRender();
  };

  const campusId = n => encodeURIComponent(n).replace(/[\/.#$\[\]]/g, '_');

  window.cloudRenameCampus = async function (oldName, newName) {
    if (!isAdmin()) throw new Error('Only an admin can edit campuses.');
    newName = (newName || '').trim();
    if (!newName) throw new Error('Enter a campus name.');
    await fs.collection('campuses').doc(campusId(newName)).set({ name: newName, active: true, createdAt: Date.now() });
    await fs.collection('campuses').doc(campusId(oldName)).delete();
    ['students', 'attendance', 'fees', 'transactions'].forEach(c =>
      (db[c] || []).forEach(r => { if ((r.campus || 'Sector 18') === oldName) r.campus = newName; }));
    campusList = campusList.map(c => c === oldName ? newName : c).sort((a, b) => a.localeCompare(b));
    if (campus === oldName) campus = newName;
    save();
    refreshCampusFilter();
    scheduleRender();
  };

  window.cloudRemoveCampus = async function (name) {
    if (!isAdmin()) throw new Error('Only an admin can remove campuses.');
    const used = ['students', 'attendance', 'fees', 'transactions']
      .some(c => (db[c] || []).some(r => (r.campus || 'Sector 18') === name));
    if (used) throw new Error('"' + name + '" still has students or records. Move or delete them first, or rename the campus instead.');
    await fs.collection('campuses').doc(campusId(name)).delete();
    campusList = campusList.filter(c => c !== name);
    if (campus === name) campus = campusList[0];
    refreshCampusFilter();
    scheduleRender();
  };

  // Called by the original app's save(): writes only what changed.
  window.cloudSave = function () {
    if (!me) return;
    const ops = [];
    Object.keys(COLS).forEach(c => {
      const staffTx = c === 'transactions' && !isAdmin();
      const cur = new Map((db[c] || []).map(r => [docId(COLS[c](r)), r]));
      const old = synced[c] || new Map();
      cur.forEach((r, id) => { const s = stable(r); if (old.get(id) !== s) { ops.push(['set', c, id, r]); old.set(id, s); } });
      if (!staffTx) old.forEach((s, id) => { if (!cur.has(id)) { ops.push(['del', c, id]); old.delete(id); } });
      synced[c] = old;
    });
    if (isAdmin()) { const s = stable(db.settings); if (s !== synced.settings) { ops.push(['set', 'settings', 'main', db.settings]); synced.settings = s; } }
    for (let i = 0; i < ops.length; i += 400) {
      const b = fs.batch();
      ops.slice(i, i + 400).forEach(o => {
        const ref = fs.collection(o[1]).doc(o[2]);
        o[0] === 'set' ? b.set(ref, JSON.parse(JSON.stringify(o[3]))) : b.delete(ref);
      });
      b.commit().catch(e => toast(e.code === 'permission-denied' ? 'That change is not allowed for your account.' : 'Could not save: ' + e.message));
    }
  };

  /* ---------- Admin-only actions ---------- */
  const _removeStudent = window.removeStudent;
  window.removeStudent = function (id) {
    if (!isAdmin()) { alert('Only an admin can delete a student. You can set the student to Inactive instead (Edit).'); return; }
    _removeStudent(id);
  };
  window.voidTx = async function (id) {
    const t = db.transactions.find(x => x.id === id); if (!t) return;
    const reason = prompt('Void this entry (' + t.category + ', ' + money(t.amount) + ')?\nType the reason:');
    if (!reason || !reason.trim()) return;
    try {
      await fs.collection('auditLog').add({ action: 'void', by: me.email, at: Date.now(), reason: reason.trim(), tx: t });
      db.transactions = db.transactions.filter(x => x.id !== id); save(); render();
    } catch (e) { toast('Could not void: ' + e.message); }
  };

  /* ---------- Staff & Access page ---------- */
  function staffPage() {
    header('Staff & Access', 'Create logins for your team and control what each person can do.');
    const rows = staff.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '')).map(u => `<tr>
      <td><b>${esc(u.name)}</b></td><td>${esc(u.email)}</td><td>${u.role === 'admin' ? 'Admin' : 'Staff'}</td><td>All campuses</td>
      <td><span class="pill ${u.active === false ? 'unpaid' : 'paid'}">${u.active === false ? 'Disabled' : 'Active'}</span></td>
      <td>${u.uid === me.uid ? '<span class="muted">You</span>' :
        `<button class="btn small secondary" onclick="editStaff('${u.uid}')">Edit</button> <button class="btn small secondary" onclick="toggleStaff('${u.uid}')">${u.active === false ? 'Enable' : 'Disable'}</button> <button class="btn small dark" onclick="resetStaffPw('${esc(u.email)}')">Reset password</button>`}</td></tr>`).join('');
    q('#pageContent').innerHTML = `<div class="notice">Admins see everything. Staff can switch between all campuses and access Students, Attendance, Tuition Fees and Expenses. Staff can add expense entries but cannot edit, delete or void financial records.</div>
      <div class="sectionhead"><h3>Team members</h3><button class="btn" onclick="addStaff()">+ Add staff</button></div>
      <div class="card"><div class="tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Campus</th><th>Status</th><th>Action</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="empty">No team members yet.</td></tr>'}</tbody></table></div></div>`;
  }
  window.addStaff = function () {
    openModal('Add staff login', `<form id="stf"><div class="formgrid">${field('Full name', 'name', '')}${field('Email', 'email', '', 'email')}${field('Temporary password (min 6 characters)', 'password', '', 'text')}${selectField('Role', 'role', ['staff', 'admin'], 'staff')}<div class="field"><label>Campus access</label><input value="All campuses" disabled></div></div><div class="formactions"><button class="btn">Create login</button></div></form>`);
    q('#stf').onsubmit = async e => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.target)), email = v.email.trim();
      if (!email || (v.password || '').length < 6) { alert('Enter an email and a password of at least 6 characters.'); return; }
      try {
        // A second Firebase app instance creates the login so the admin stays signed in.
        const app2 = firebase.apps.find(a => a.name === 'sec') || firebase.initializeApp(CFG, 'sec');
        const cred = await app2.auth().createUserWithEmailAndPassword(email, v.password);
        await fs.collection('users').doc(cred.user.uid).set({ uid: cred.user.uid, name: v.name.trim(), email: email.toLowerCase(), role: v.role, campus: 'All', active: true, createdAt: Date.now() });
        await app2.auth().signOut(); closeModal();
        alert('Login created. Give ' + v.name + ' this email and temporary password. They can use "Forgot password" to set their own.');
      } catch (err) { alert(err.code === 'auth/email-already-in-use' ? 'That email already has a login.' : 'Could not create login: ' + err.message); }
    };
  };
  window.editStaff = function (uid) {
    const u = staff.find(x => x.uid === uid); if (!u) return;
    openModal('Edit ' + u.name, `<form id="stf"><div class="formgrid">${field('Full name', 'name', u.name)}${selectField('Role', 'role', ['staff', 'admin'], u.role)}<div class="field"><label>Campus access</label><input value="All campuses" disabled></div></div><div class="formactions"><button class="btn">Save</button></div></form>`);
    q('#stf').onsubmit = async e => {
      e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
      try { await fs.collection('users').doc(uid).update({ name: v.name.trim(), role: v.role, campus: 'All' }); closeModal(); } catch (err) { alert(err.message); }
    };
  };
  window.toggleStaff = async function (uid) {
    const u = staff.find(x => x.uid === uid); if (!u) return;
    const off = u.active !== false;
    if (confirm((off ? 'Disable' : 'Enable') + ' ' + u.name + '?')) await fs.collection('users').doc(uid).update({ active: !off });
  };
  window.resetStaffPw = async function (email) {
    if (!confirm('Send a password reset email to ' + email + '?')) return;
    try { await auth.sendPasswordResetEmail(email); toast('Reset email sent.'); } catch (e) { toast(e.message); }
  };

  /* ---------- Google Drive backup (admin) ---------- */
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const payload = () => ({ students: db.students, attendance: db.attendance, fees: db.fees, transactions: db.transactions, settings: db.settings, campuses: campusList, exportedAt: new Date().toISOString(), exportedBy: me.email });
  const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });

  async function driveToken() {
    const clientId = window.GOOGLE_WEB_CLIENT_ID;
    if (!clientId || /PASTE/i.test(clientId)) throw new Error('Google Drive is not set up yet (see README, step 7).');
    const SL = window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.SocialLogin;
    if (SL) {
      await SL.initialize({ google: { webClientId: clientId } });
      const r = await SL.login({ provider: 'google', options: { scopes: [SCOPE] } });
      const t = r && r.result && r.result.accessToken && r.result.accessToken.token;
      if (!t) throw new Error('Google did not return access to Drive.');
      return t;
    }
    await loadScript('https://accounts.google.com/gsi/client'); // browser testing fallback
    return new Promise((res, rej) => google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: SCOPE,
      callback: r => r.access_token ? res(r.access_token) : rej(new Error(r.error || 'Drive access denied')) }).requestAccessToken());
  }
  async function gfetch(tok, url, opt = {}) {
    const r = await fetch(url, Object.assign({}, opt, { headers: Object.assign({ Authorization: 'Bearer ' + tok }, opt.headers || {}) }));
    if (!r.ok) throw new Error('Google Drive error ' + r.status);
    return r;
  }
  async function driveFolder(tok) {
    const query = encodeURIComponent("name='TAAL Manager Backups' and mimeType='application/vnd.google-apps.folder' and trashed=false");
    const f = await (await gfetch(tok, 'https://www.googleapis.com/drive/v3/files?fields=files(id)&q=' + query)).json();
    if (f.files && f.files[0]) return f.files[0].id;
    const c = await (await gfetch(tok, 'https://www.googleapis.com/drive/v3/files', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'TAAL Manager Backups', mimeType: 'application/vnd.google-apps.folder' }) })).json();
    return c.id;
  }
  window.driveBackup = async function () {
    try {
      toast('Signing in to Google…');
      const tok = await driveToken(), folder = await driveFolder(tok);
      const name = 'taal-manager-backup-' + today() + '-' + new Date().toTimeString().slice(0, 5).replace(':', '') + '.json', b = 'tal' + Date.now();
      const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folder], mimeType: 'application/json' })}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(payload())}\r\n--${b}--`;
      await gfetch(tok, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
      db.settings.lastBackup = Date.now(); save(); render();
      alert('Backup saved to Google Drive: TAAL Manager Backups / ' + name);
    } catch (e) { alert('Backup failed: ' + e.message + '\nYou can still use "Share backup file" and choose Google Drive.'); }
  };
  window.driveRestoreList = async function () {
    try {
      const tok = await driveToken(), folder = await driveFolder(tok);
      const query = encodeURIComponent(`'${folder}' in parents and trashed=false`);
      const f = await (await gfetch(tok, 'https://www.googleapis.com/drive/v3/files?pageSize=10&orderBy=createdTime%20desc&fields=files(id,name,createdTime)&q=' + query)).json();
      window._driveTok = tok;
      openModal('Restore from Google Drive', (f.files || []).map(x => `<div class="card" style="margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:10px"><div><b>${esc(x.name)}</b><br><span class="muted">${new Date(x.createdTime).toLocaleString()}</span></div><button class="btn small danger" onclick="driveRestore('${x.id}')">Restore</button></div>`).join('') || '<div class="empty">No backups found in Drive yet.</div>');
    } catch (e) { alert('Could not open Drive: ' + e.message); }
  };
  window.driveRestore = async function (id) {
    if (!confirm('This REPLACES all shared data for every user with this backup. Continue?')) return;
    try {
      const d = await (await gfetch(window._driveTok, 'https://www.googleapis.com/drive/v3/files/' + id + '?alt=media')).json();
      if (!d.students || !d.transactions) throw new Error('This file is not a valid backup.');
      db.students = d.students; db.attendance = d.attendance || []; db.fees = d.fees || []; db.transactions = d.transactions;
      db.settings = Object.assign({}, d.settings || db.settings, { lastBackup: db.settings.lastBackup });
      save(); closeModal(); render(); alert('Backup restored.');
    } catch (e) { alert('Restore failed: ' + e.message); }
  };
  window.shareBackup = async function () {
    const name = 'taal-manager-backup-' + today() + '.json', P = window.Capacitor && Capacitor.Plugins;
    if (P && P.Filesystem && P.Share) {
      try {
        const f = await P.Filesystem.writeFile({ path: name, data: JSON.stringify(payload(), null, 2), directory: 'CACHE', encoding: 'utf8' });
        await P.Share.share({ title: name, url: f.uri });
      } catch (e) { if (!/cancel/i.test(e.message || '')) alert('Could not share: ' + e.message); }
    } else exportData();
  };

  const _settings = window.settingsPage;
  window.settingsPage = function () {
    _settings();
    if (!isAdmin()) return;
    const last = db.settings.lastBackup ? new Date(db.settings.lastBackup).toLocaleString() : 'never';
    q('#pageContent').insertAdjacentHTML('beforeend', `<div class="card" style="margin-top:14px"><h3>Google Drive backup</h3><p class="muted">Last Drive backup: <b>${last}</b>. Backups go to a Drive folder called “TAAL Manager Backups”. Back up at least once a week.</p><div class="actions"><button class="btn" onclick="driveBackup()">Back up to Google Drive</button><button class="btn secondary" onclick="driveRestoreList()">Restore from Drive</button><button class="btn secondary" onclick="shareBackup()">Share backup file…</button></div></div>`);
  };
  function staleNotice() {
    const last = db.settings.lastBackup, hrs = last ? (Date.now() - last) / 36e5 : Infinity;
    if (hrs < 24 || window._backupBannerHidden) return;
    const age = !last ? 'You have no Google Drive backup yet.'
      : 'Your last Google Drive backup was ' + (hrs < 48 ? Math.floor(hrs) + ' hours' : Math.floor(hrs / 24) + ' days') + ' ago.';
    q('#pageContent').insertAdjacentHTML('afterbegin', `<div class="notice" style="background:#fff6df;border-color:#f3e0a8;color:#7a5608;display:flex;gap:12px;align-items:center;flex-wrap:wrap"><span style="flex:1;min-width:180px">${age}</span><button class="btn small" onclick="driveBackup()">Back up now</button> <button class="btn small secondary" onclick="window._backupBannerHidden=true;render()">Later</button></div>`);
  }

  /* ---------- Start ---------- */
  function init() {
    q('#loginForm').addEventListener('submit', window.cloudLogin);
    if (!configured) { showLogin('Firebase is not set up yet. Open www/firebase-config.js and paste your project settings (see README).'); q('#loginBtn').disabled = true; return; }
    firebase.initializeApp(CFG); auth = firebase.auth(); fs = firebase.firestore();
    fs.enablePersistence({ synchronizeTabs: true }).catch(() => {});
    auth.onAuthStateChanged(onAuth);
  }
  init();
})();
