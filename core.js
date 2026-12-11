/* Hunter Core — shared sign-in, sync, backup, versions and themes for every Hunter app.
   Hosted at https://andyb-apphunter.github.io/hunter-core/core.js
   All Hunter apps live on the same address (andyb-apphunter.github.io), so signing in
   once signs you in to every app on that device, and the theme is shared too.

   Usage in an app:
     import { Hunter } from "https://andyb-apphunter.github.io/hunter-core/core.js";
     const h = await Hunter.start({ app: "penny", name: "Penny Hunter", version: "0.9.0", household: true });
     h.onReady(({ user, house }) => { ... });          // user/house are null until signed in
     const me = h.store("me");    await me.set("settings", {...});
     const home = h.store("house"); home.watch("budgets", data => ...);
*/

export const CORE_VERSION = "1.0.0";

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBOoRP9oQgEVYcMWEOzbzVN-VmuXlzF0Mw",
  authDomain: "dust-hunter-b1ec3.firebaseapp.com",
  projectId: "dust-hunter-b1ec3",
  storageBucket: "dust-hunter-b1ec3.firebasestorage.app",
  messagingSenderId: "554169146086",
  appId: "1:554169146086:web:619063d016f48f69543927"
};

const SDK = "https://www.gstatic.com/firebasejs/10.14.1/";

/* ---------- themes (named after feelings, shared by every app) ---------- */
export const THEMES = {
  calm:       { label: "Calm",       bg: "#f4f7f6", card: "#ffffff", ink: "#1f2d2a", muted: "#6b7c78", accent: "#3f8f7f", good: "#3c9a5f", bad: "#c4534a", line: "#e2e9e7" },
  carefree:   { label: "Carefree",   bg: "#fff8f0", card: "#ffffff", ink: "#2b2230", muted: "#7d6f82", accent: "#e07a5f", good: "#4f9d69", bad: "#c8553d", line: "#f1e4d6" },
  cosy:       { label: "Cosy",       bg: "#f6f1fb", card: "#ffffff", ink: "#2c2638", muted: "#7a7090", accent: "#9b7fd1", good: "#5c9f7a", bad: "#cc5f6b", line: "#e7def3" },
  serious:    { label: "Serious",    bg: "#eef1f5", card: "#ffffff", ink: "#16202c", muted: "#5d6b7c", accent: "#2f5d9b", good: "#2e7d4f", bad: "#b23a3a", line: "#dbe1e9" },
  minimalist: { label: "Minimalist", bg: "#ffffff", card: "#ffffff", ink: "#111111", muted: "#777777", accent: "#111111", good: "#2f7a43", bad: "#b3261e", line: "#e6e6e6" },
  night:      { label: "Night",      bg: "#14171c", card: "#1d2128", ink: "#e9edf2", muted: "#9aa4b1", accent: "#7fb3a7", good: "#6cc08b", bad: "#e47a72", line: "#2a2f38" }
};

const THEME_KEY = "hunter.theme";

export function applyTheme(name) {
  const t = THEMES[name] || THEMES.calm;
  const r = document.documentElement.style;
  for (const [k, v] of Object.entries(t)) if (k !== "label") r.setProperty("--" + k, v);
  document.documentElement.dataset.theme = THEMES[name] ? name : "calm";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t.bg);
}
// Apply the saved theme straight away, before sign-in, so there's no flash.
try { applyTheme(localStorage.getItem(THEME_KEY) || "calm"); } catch (e) {}

/* ---------- small helpers ---------- */
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const download = (name, text) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
};
const cmpVersion = (a, b) => {
  const pa = String(a).split(".").map(n => parseInt(n, 10) || 0), pb = String(b).split(".").map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
};

/* ---------- the core ---------- */
export const Hunter = {
  async start(opts) {
    const o = Object.assign({ household: false }, opts);
    if (!o.app || !o.name || !o.version) throw new Error("Hunter.start needs app, name and version");
    const [{ initializeApp, getApps }, A, F] = await Promise.all([
      import(SDK + "firebase-app.js"), import(SDK + "firebase-auth.js"), import(SDK + "firebase-firestore.js")
    ]);
    const fbApp = getApps()[0] || initializeApp(FIREBASE_CONFIG);
    const auth = A.getAuth(fbApp);
    let db;
    try { db = F.initializeFirestore(fbApp, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }), ignoreUndefinedProperties: true }); }
    catch (e) { db = F.getFirestore(fbApp); }
    A.getRedirectResult(auth).catch(() => {});

    const state = { user: null, house: null, access: "unknown", listeners: [] };
    const emit = () => state.listeners.forEach(cb => { try { cb({ user: state.user, house: state.house, access: state.access }); } catch (e) { console.error(e); } });

    async function checkAccess(u) {
      // Family emails are allowed in the rules directly; everyone else needs an access/{email} entry.
      try { const s = await F.getDoc(F.doc(db, "access", u.email)); if (s.exists()) return "invited"; } catch (e) { /* denied = not invited, unless family */ }
      try { await F.getDocs(F.query(F.collection(db, "users", u.uid, "apps"), F.limit(1))); return "invited"; }
      catch (e) { return e.code === "permission-denied" ? "denied" : "offline"; }
    }

    async function findHouse(u) {
      if (!o.household) return null;
      const q = F.query(F.collection(db, "households"), F.where("members", "array-contains", u.email), F.limit(5));
      const snap = await F.getDocs(q);
      if (snap.empty) return null;
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      const mine = docs.find(d => d.owner === u.uid) || docs[0];
      return { id: mine.id, owner: mine.owner, members: mine.members || [], isOwner: mine.owner === u.uid };
    }

    A.onAuthStateChanged(auth, async fu => {
      if (!fu) { state.user = null; state.house = null; state.access = "signedOut"; emit(); return; }
      state.user = { uid: fu.uid, email: (fu.email || "").toLowerCase(), name: fu.displayName || "", verified: !!fu.emailVerified };
      state.access = await checkAccess(state.user);
      if (state.access === "denied") { state.house = null; emit(); return; }
      try { state.house = await findHouse(state.user); } catch (e) { state.house = null; }
      // Pull the shared theme once signed in.
      try { const s = await F.getDoc(F.doc(db, "users", fu.uid, "apps", "core", "docs", "settings")); const th = s.exists() && s.data().theme; if (th) { localStorage.setItem(THEME_KEY, th); applyTheme(th); } } catch (e) {}
      emit();
    });

    const pathFor = (scope, key) => {
      if (scope === "me") { if (!state.user) throw new Error("Not signed in"); return ["users", state.user.uid, "apps", o.app, "docs", key]; }
      if (scope === "house") {
        if (!state.house) throw new Error("No household yet");
        // Dust Hunter's existing data stays exactly where it is.
        if (o.app === "dust") return ["households", state.house.id, "data", key];
        return ["households", state.house.id, "apps", o.app, "docs", key];
      }
      throw new Error("scope must be 'me' or 'house'");
    };
    const colFor = scope => pathFor(scope, "_").slice(0, -1);

    const h = {
      app: o.app, name: o.name, version: o.version, coreVersion: CORE_VERSION, F, A, db, auth,
      get user() { return state.user; }, get house() { return state.house; }, get access() { return state.access; },
      onReady(cb) { state.listeners.push(cb); if (state.access !== "unknown") cb({ user: state.user, house: state.house, access: state.access }); return () => { state.listeners = state.listeners.filter(x => x !== cb); }; },

      /* sign-in */
      async signInWithGoogle() {
        const p = new A.GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" });
        try { await A.signInWithPopup(auth, p); }
        catch (e) { if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/cancelled-popup-request"].includes(e.code)) await A.signInWithRedirect(auth, p); else throw e; }
      },
      async sendEmailLink(email) {
        await A.sendSignInLinkToEmail(auth, email, { url: location.href.split("#")[0], handleCodeInApp: true });
        localStorage.setItem("hunter.emailForLink", email);
      },
      async finishEmailLink() {
        if (!A.isSignInWithEmailLink(auth, location.href)) return false;
        const email = localStorage.getItem("hunter.emailForLink") || prompt("Confirm your email to finish signing in");
        if (!email) return false;
        await A.signInWithEmailLink(auth, email, location.href);
        localStorage.removeItem("hunter.emailForLink");
        history.replaceState(null, "", location.pathname);
        return true;
      },
      signOut() { return A.signOut(auth); },

      /* storage: scope "me" (just you) or "house" (your household) */
      store(scope) {
        return {
          async get(key) { const s = await F.getDoc(F.doc(db, ...pathFor(scope, key))); return s.exists() ? s.data() : null; },
          set(key, data) { return F.setDoc(F.doc(db, ...pathFor(scope, key)), { ...data, _updated: F.serverTimestamp(), _by: state.user.email }); },
          merge(key, data) { return F.setDoc(F.doc(db, ...pathFor(scope, key)), { ...data, _updated: F.serverTimestamp(), _by: state.user.email }, { merge: true }); },
          remove(key) { return F.deleteDoc(F.doc(db, ...pathFor(scope, key))); },
          watch(key, cb) { return F.onSnapshot(F.doc(db, ...pathFor(scope, key)), s => cb(s.exists() ? s.data() : null, { fromCache: s.metadata.fromCache, pending: s.metadata.hasPendingWrites })); },
          async list() { const s = await F.getDocs(F.collection(db, ...colFor(scope))); const out = {}; s.forEach(d => { out[d.id] = d.data(); }); return out; }
        };
      },

      /* other apps tell Calm Hunter that a habit was done, e.g. h.tick("Gym", { minutes: 45 }) */
      tick(habit, extra = {}) {
        if (!state.user) return Promise.resolve();
        return F.addDoc(F.collection(db, "users", state.user.uid, "apps", "calm", "inbox"), { habit, from: o.app, date: today(), at: F.serverTimestamp(), ...extra });
      },

      /* themes */
      themes: THEMES,
      async setTheme(name) {
        if (!THEMES[name]) return;
        localStorage.setItem(THEME_KEY, name); applyTheme(name);
        if (state.user) await F.setDoc(F.doc(db, "users", state.user.uid, "apps", "core", "docs", "settings"), { theme: name }, { merge: true });
      },
      get theme() { return localStorage.getItem(THEME_KEY) || "calm"; },

      /* backup and restore: one JSON file with everything this app has stored */
      async backup() {
        const out = { app: o.app, name: o.name, version: o.version, core: CORE_VERSION, exportedAt: new Date().toISOString(), by: state.user && state.user.email, me: {}, house: {} };
        if (state.user) out.me = await h.store("me").list();
        if (state.house) out.house = await h.store("house").list();
        const strip = obj => { for (const k in obj) { delete obj[k]._updated; } return obj; };
        strip(out.me); strip(out.house);
        download(`${o.name.replace(/\s+/g, "-")}-backup-${today()}.json`, JSON.stringify(out, null, 2));
        localStorage.setItem(`hunter.${o.app}.lastBackup`, new Date().toISOString());
        return out;
      },
      async restore(fileOrText) {
        const text = typeof fileOrText === "string" ? fileOrText : await fileOrText.text();
        const data = JSON.parse(text);
        if (data.app !== o.app) throw new Error(`That backup is from ${data.name || data.app}, not ${o.name}.`);
        const b = F.writeBatch(db); let n = 0;
        for (const [k, v] of Object.entries(data.me || {})) { b.set(F.doc(db, ...pathFor("me", k)), v); n++; }
        if (state.house) for (const [k, v] of Object.entries(data.house || {})) { b.set(F.doc(db, ...pathFor("house", k)), v); n++; }
        await b.commit();
        return n;
      },
      get lastBackup() { return localStorage.getItem(`hunter.${o.app}.lastBackup`); },

      /* versions: each app has version.json next to index.html: {"version":"0.9.1","notes":["..."]} */
      async checkForUpdate() {
        try {
          const r = await fetch(`version.json?t=${Date.now()}`, { cache: "no-store" });
          if (!r.ok) return null;
          const v = await r.json();
          return cmpVersion(v.version, o.version) > 0 ? v : null;
        } catch (e) { return null; }
      },

      /* household invites (owner only) */
      async invite(email) {
        if (!state.house || !state.house.isOwner) throw new Error("Only the household owner can invite");
        email = email.trim().toLowerCase();
        const ref = F.doc(db, "households", state.house.id);
        const members = Array.from(new Set([...(state.house.members || []), email]));
        if (members.length > 4) throw new Error("A household can have up to 4 people");
        await F.updateDoc(ref, { members });
        await F.setDoc(F.doc(db, "invites", email), { hid: state.house.id, from: state.user.email, at: F.serverTimestamp() });
        state.house.members = members; emit();
      },
      async createHouse() {
        const ref = await F.addDoc(F.collection(db, "households"), { owner: state.user.uid, members: [state.user.email], created: F.serverTimestamp() });
        state.house = { id: ref.id, owner: state.user.uid, members: [state.user.email], isOwner: true }; emit();
        return state.house;
      },

      today
    };
    h.finishEmailLink().catch(() => {});
    return h;
  }
};
