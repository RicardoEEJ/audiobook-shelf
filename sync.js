// Cloud sync with Supabase.
// The shelf keeps working from localStorage (offline cache). When you sign in, the whole shelf is
// saved as one row in the shelf_state table and merged with the other devices you use.
(() => {
  const CFG = window.SUPABASE_CONFIG || {};
  const ON = !!(CFG.url && CFG.key && window.supabase);
  const SYNCED_KEY = "shelf-sync-user"; // which account this browser has synced with before
  const $ = (s) => document.querySelector(s);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const get = (k) => {
    try {
      return localStorage.getItem(k);
    } catch (e) {
      return null;
    }
  };
  const put = (k, v) => {
    try {
      v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
    } catch (e) {}
  };

  // The magic link comes back as #access_token=...&refresh_token=...  Take it off the address
  // before app.js reads the hash (it uses the hash for the current tab).
  let linkTokens = null,
    linkError = "";
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get("access_token") && h.get("refresh_token")) {
    linkTokens = { access_token: h.get("access_token"), refresh_token: h.get("refresh_token") };
  } else if (h.get("error_description")) {
    linkError = h.get("error_description").replace(/\+/g, " ");
  }
  if (linkTokens || linkError) history.replaceState(null, "", location.pathname + location.search);

  const sb = ON
    ? window.supabase.createClient(CFG.url, CFG.key, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "shelf-auth" },
      })
    : null;

  let app = null, // set by app.js: { get(), replace(state), initial() }
    user = null,
    state = ON ? "out" : CFG.url && CFG.key ? "offline" : "off", // off | out | sent | syncing | ok | offline | error
    detail = !ON && CFG.url && CFG.key ? "The sync library did not load (no internet?). Reload the page when you are back online." : "",
    lastOk = 0,
    pending = false,
    running = null,
    timer = null,
    sentTo = "";

  // ---------- Merge ----------
  // Newer shelf (by savedAt) wins for books and settings. Quiz history is merged entry by entry,
  // so a test taken offline on one device is never lost when another device saved later.
  function merge(local, remote, firstSync) {
    const lNew = (local.savedAt || 0) >= (remote.savedAt || 0);
    const newer = lNew ? local : remote,
      older = lNew ? remote : local;
    const out = JSON.parse(JSON.stringify(newer));
    out.books = out.books || [];
    // First sync on a browser that has its own edits: keep books that only exist here.
    let added = false;
    if (firstSync) {
      const ids = new Set(out.books.map((b) => b.id));
      (older.books || []).forEach((b) => ids.has(b.id) || ((added = true), out.books.push(JSON.parse(JSON.stringify(b)))));
    }
    const qa = local.quiz || {},
      qb = remote.quiz || {},
      keys = new Set([...Object.keys(qa), ...Object.keys(qb)]);
    if (keys.size) out.quiz = {};
    const last = (r) => Math.max(0, ...((r && r.history) || []).map((x) => x.at || 0));
    keys.forEach((id) => {
      const a = qa[id],
        b = qb[id];
      if (!a || !b) return (out.quiz[id] = JSON.parse(JSON.stringify(a || b)));
      const seen = new Map();
      [...(a.history || []), ...(b.history || [])].forEach((x) => seen.set(String(x.at), x));
      const base = last(a) === last(b) ? (lNew ? a : b) : last(a) > last(b) ? a : b;
      out.quiz[id] = { ...JSON.parse(JSON.stringify(base)), history: [...seen.values()].sort((x, y) => (x.at || 0) - (y.at || 0)) };
    });
    out.savedAt = Math.max(local.savedAt || 0, remote.savedAt || 0);
    if (added) out.savedAt = Math.max(out.savedAt + 1, Date.now()); // so the other devices take the added books
    return out;
  }

  // ---------- Sync ----------
  async function syncNow() {
    if (!sb || !user || !app) return;
    if (running) {
      pending = true;
      return running;
    }
    running = (async () => {
      if (!navigator.onLine) return set("offline");
      set("syncing");
      try {
        const { data: row, error } = await sb.from("shelf_state").select("data, saved_at").eq("user_id", user.id).maybeSingle();
        if (error) throw error;
        const local = app.get(); // read after the download, so an edit made meanwhile is included
        let next = local;
        if (row && row.data && Array.isArray(row.data.books)) {
          const edited = (local.savedAt || 0) !== ((window.INITIAL_STATE || {}).savedAt || 0);
          const first = get(SYNCED_KEY) !== user.id && edited;
          next = merge(local, row.data, first);
          if (JSON.stringify(next) !== JSON.stringify(local)) app.replace(next);
        }
        if (!row || JSON.stringify(next) !== JSON.stringify(row.data)) {
          const { error: e2 } = await sb
            .from("shelf_state")
            .upsert({ user_id: user.id, data: next, saved_at: next.savedAt || 0, updated_at: new Date().toISOString() });
          if (e2) throw e2;
        }
        if (!row) detail = "Your shelf from this browser is now saved in the cloud.";
        put(SYNCED_KEY, user.id);
        lastOk = Date.now();
        set("ok");
      } catch (e) {
        console.warn("[sync]", e);
        set(navigator.onLine ? "error" : "offline", e.message || String(e));
      }
    })();
    try {
      await running;
    } finally {
      running = null;
      if (pending) {
        pending = false;
        syncNow();
      }
    }
  }
  function later(ms) {
    clearTimeout(timer);
    timer = setTimeout(syncNow, ms);
  }

  // ---------- Status + panel ----------
  const LABEL = {
    off: "Sync not set up",
    out: "Sync: sign in",
    sent: "Sync: check your email",
    syncing: "Syncing…",
    ok: "Synced",
    offline: "Offline: saved here, syncs later",
    error: "Sync problem",
  };
  function set(s, d) {
    state = s;
    if (d !== undefined) detail = d;
    const b = $("#sync");
    if (b) {
      b.textContent = LABEL[s];
      b.dataset.state = s;
    }
    if ($("#syncdlg").innerHTML) renderPanel();
  }
  function ago(t) {
    const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? "just now" : m < 60 ? m + " min ago" : new Date(t).toLocaleString();
  }
  function renderPanel() {
    let body;
    if (state === "off")
      body = `<p>Sync is not set up yet, so this shelf is saved only in this browser.</p><p>To sync between your devices, create a free Supabase project and put its URL and key in <code>supabase-config.js</code>. The steps are in <code>SUPABASE_SETUP.md</code> in the repository.</p>`;
    else if (!user)
      body = `<p>Sign in to keep your shelf, quiz results and review dates the same on every device. Your shelf keeps working offline.</p>
<label class="sfield">Email<input class="inp" id="s-email" type="email" autocomplete="email" value="${esc(sentTo || get("shelf-sync-email") || "")}"></label>
<div class="row"><button class="btn pri" id="s-send">Email me a sign-in link</button></div>
${state === "sent" ? `<p class="sok">Sent to ${esc(sentTo)}. Open the link on this device, or type the code from the email here:</p><label class="sfield">Code<input class="inp" id="s-code" inputmode="numeric" autocomplete="one-time-code"></label><div class="row"><button class="btn pri" id="s-verify">Sign in with code</button></div>` : ""}
${detail ? `<p class="serr">${esc(detail)}</p>` : ""}`;
    else
      body = `<p>Signed in as <b>${esc(user.email)}</b>.</p><p>${esc(LABEL[state])}${lastOk ? ` · last synced ${ago(lastOk)}` : ""}</p>${detail ? `<p class="${state === "error" ? "serr" : "sok"}">${esc(detail)}</p>` : ""}
<div class="row"><button class="btn pri" id="s-now">Sync now</button><button class="btn" id="s-out">Sign out</button></div>
<p class="mut">Signing out keeps a copy of your shelf in this browser.</p>`;
    $("#syncdlg").innerHTML = `<div class="ov" data-sclose></div><div class="panel spanel" role="dialog" aria-modal="true" aria-labelledby="st"><div class="shead"><h2 id="st">Sync your devices</h2><button class="x" data-sclose aria-label="Close">×</button></div>${body}
<h3>Backup file</h3><p class="mut">A copy of everything (books, quiz results, review dates) you can keep or move by hand.</p><div class="row"><button class="btn" id="s-dl">Download backup</button><label class="btn sfile">Load backup file<input type="file" id="s-file" accept=".json,application/json" hidden></label></div></div>`;
  }
  function openPanel() {
    renderPanel();
    $("#syncdlg .x").focus();
  }
  function closePanel() {
    $("#syncdlg").innerHTML = "";
  }

  async function send() {
    const email = ($("#s-email").value || "").trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return set(state, "Type your email address first.");
    put("shelf-sync-email", email);
    $("#s-send").disabled = true;
    const { error } = await sb.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: location.origin + location.pathname },
    });
    if (error) return set("out", error.message);
    sentTo = email;
    set("sent", "");
  }
  async function verify() {
    const token = ($("#s-code").value || "").replace(/\s/g, "");
    if (!token) return;
    const { error } = await sb.auth.verifyOtp({ email: sentTo, token, type: "email" });
    if (error) set("sent", error.message);
  }

  document.addEventListener("click", async (e) => {
    const el = e.target.closest("button,[data-sclose]");
    if (!el) return;
    if (el.id === "sync") openPanel();
    else if (el.hasAttribute("data-sclose")) closePanel();
    else if (el.id === "s-send") send();
    else if (el.id === "s-verify") verify();
    else if (el.id === "s-now") syncNow();
    else if (el.id === "s-out") {
      await sb.auth.signOut();
      user = null;
      set("out", "");
    } else if (el.id === "s-dl") {
      const blob = new Blob([JSON.stringify(app.get(), null, 1)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `shelf-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  });
  document.addEventListener("change", (e) => {
    if (e.target.id !== "s-file" || !e.target.files[0]) return;
    e.target.files[0].text().then((t) => {
      app.load(t); // same path as "Load backup": undo is offered, then it syncs
      closePanel();
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("#syncdlg").innerHTML) closePanel();
  });

  // ---------- Wiring ----------
  window.ShelfSync = {
    // app.js calls this once it has loaded the shelf
    start(api) {
      app = api;
      set(state);
      if (!sb) return;
      sb.auth.onAuthStateChange((ev, session) => {
        const u = session ? session.user : null;
        const was = user && user.id;
        user = u;
        if (u && u.id !== was) {
          detail = "";
          setTimeout(syncNow, 0); // outside the auth callback, as Supabase recommends
          if (state === "sent") closePanel();
        } else if (!u && was) set("out", "");
      });
      (async () => {
        if (linkTokens) {
          const { error } = await sb.auth.setSession(linkTokens);
          if (error) set("out", "That sign-in link did not work: " + error.message);
        } else if (linkError) set("out", "That sign-in link did not work: " + linkError);
        const { data } = await sb.auth.getSession();
        if (!data.session && state !== "out") set("out");
      })();
      addEventListener("online", () => later(500));
      addEventListener("offline", () => user && set("offline"));
      addEventListener("focus", () => later(300));
      document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && later(300));
      setInterval(() => document.visibilityState === "visible" && syncNow(), 3 * 60 * 1000);
    },
    // app.js calls this after every local change
    changed() {
      if (user) later(1500);
    },
    merge, // exposed for testing
  };
})();
