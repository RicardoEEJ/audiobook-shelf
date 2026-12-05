// Cloud storage with Supabase.
// When you are signed in, everything on the shelf (books, notes, status, tier, score, listens, quiz
// results) is saved as one row in your Supabase shelf_state table, a moment after each change.
// localStorage is only an offline copy, so the page still opens and keeps edits without internet;
// those edits are uploaded as soon as it is back online.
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

  // Email links (confirm account, reset password) come back as #access_token=...&refresh_token=...
  // Take that off the address before app.js reads the hash (it uses the hash for the current tab).
  let linkTokens = null,
    linkType = "",
    linkError = "";
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get("access_token") && h.get("refresh_token")) {
    linkTokens = { access_token: h.get("access_token"), refresh_token: h.get("refresh_token") };
    linkType = h.get("type") || "";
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
    // "checking": a saved sign-in exists and is being restored (renewing it after an hour away takes a network trip).
    // Show that instead of the sign-in form, so nobody signs in again while it is already on its way.
    state = ON ? (get("shelf-auth") ? "checking" : "out") : CFG.url && CFG.key ? "offline" : "off", // off | checking | out | sent | syncing | ok | offline | error
    detail = !ON && CFG.url && CFG.key ? "The sync library did not load (no internet?). Reload the page when you are back online." : "",
    lastOk = 0,
    pending = false,
    running = null,
    timer = null,
    sentTo = "",
    dirty = false, // a change is saved on this device but not yet in the database
    mode = "in", // signed-out form: in (sign in) | up (create account) | forgot
    mustReset = false; // came back from a "reset password" email: ask for the new password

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
    // Covers are filled in without counting as an edit (covers.js), so keep the ones the older copy found
    if (window.ShelfCovers) window.ShelfCovers.keepCovers(out, older);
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
        dirty = false; // this upload carries every change made so far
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
    timer = setTimeout(() => {
      timer = null;
      syncNow();
    }, ms);
  }
  // Leaving or hiding the page: upload a waiting change now instead of after the delay
  function flush() {
    if (timer && user) {
      clearTimeout(timer);
      timer = null;
      syncNow();
    }
  }

  // ---------- Status + panel ----------
  const LABEL = {
    off: "Sync not set up",
    checking: "Signing you in…",
    out: "Sync: sign in",
    sent: "Sync: check your email",
    syncing: "Syncing…",
    ok: "Synced",
    offline: "Offline: saved here, syncs later",
    error: "Sync problem",
  };
  // The footer line next to the sync button says where the latest change is saved.
  function footer() {
    const e = $("#sv");
    if (!e) return;
    let t;
    if (state === "off") t = "Saved on this device only (database not set up)";
    else if (!sb) t = "Saved on this device only (the database library did not load; reload when online)";
    else if (!user && state === "checking") t = "Saved on this device. Signing you back in…";
    else if (!user) t = "Saved on this device only. Sign in to save to your database";
    else if (state === "offline") t = "Offline: saved on this device, goes to your database when back online";
    else if (state === "error") t = "Saved on this device. Could not reach your database, will retry";
    else if (dirty || state === "syncing") t = "Saving to your database…";
    else t = "Saved in your Supabase database";
    e.textContent = t;
  }
  function set(s, d) {
    state = s;
    if (d !== undefined) detail = d;
    footer();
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
    else if (!user && state === "checking")
      body = `<p>Signing you back in with your saved login…</p>`;
    else if (!user) {
      const email = esc(sentTo || get("shelf-sync-email") || "");
      const tabs = `<div class="stabs" role="tablist"><button class="chip" data-mode="in" aria-pressed="${mode === "in"}">Sign in</button><button class="chip" data-mode="up" aria-pressed="${mode === "up"}">Create account</button></div>`;
      const msg = detail ? `<p class="${state === "sent" ? "sok" : "serr"}">${esc(detail)}</p>` : "";
      if (mode === "forgot")
        body = `<p>Type your email and we'll send a link to choose a new password. Open it on any device; after that you sign in with the password everywhere.</p>
<form id="s-form" data-act="forgot"><label class="sfield">Email<input class="inp" id="s-email" type="email" autocomplete="email" required value="${email}"></label>
<div class="row"><button class="btn pri" type="submit">Send reset link</button><button class="btn" type="button" data-mode="in">Back to sign in</button></div></form>${msg}`;
      else
        body = `<p>Use one account on all your devices to keep your shelf, quiz results and review dates the same everywhere. Your shelf keeps working offline.</p>${tabs}
<form id="s-form" data-act="${mode}"><label class="sfield">Email<input class="inp" id="s-email" type="email" autocomplete="email" required value="${email}"></label>
<label class="sfield">Password${mode === "up" ? " (at least 6 characters)" : ""}<input class="inp" id="s-pass" type="password" minlength="6" required autocomplete="${mode === "up" ? "new-password" : "current-password"}"></label>
<div class="row"><button class="btn pri" type="submit">${mode === "up" ? "Create account" : "Sign in"}</button>${mode === "in" ? '<button class="btn" type="button" data-mode="forgot">Forgot password?</button>' : ""}</div></form>${msg}`;
    } else if (mustReset)
      body = `<p>Signed in as <b>${esc(user.email)}</b>. Choose your password; you'll use it to sign in on your other devices.</p>
<form id="s-form" data-act="setpass"><label class="sfield">New password (at least 6 characters)<input class="inp" id="s-pass" type="password" minlength="6" required autocomplete="new-password"></label>
<div class="row"><button class="btn pri" type="submit">Save password</button></div></form>${detail ? `<p class="${state === "error" || /password/i.test(detail) ? "serr" : "sok"}">${esc(detail)}</p>` : ""}`;
    else
      body = `<p>Signed in as <b>${esc(user.email)}</b>.</p><p>${esc(LABEL[state])}${lastOk ? ` · last synced ${ago(lastOk)}` : ""}</p>${detail ? `<p class="${state === "error" ? "serr" : "sok"}">${esc(detail)}</p>` : ""}
<div class="row"><button class="btn pri" id="s-now">Sync now</button><button class="btn" id="s-out">Sign out</button></div>
<p class="mut">Signing out only signs out this device and keeps a copy of your shelf in this browser.</p>
<details class="spass"><summary>Set or change password</summary><form id="s-form" data-act="setpass"><label class="sfield">New password (at least 6 characters)<input class="inp" id="s-pass" type="password" minlength="6" required autocomplete="new-password"></label><div class="row"><button class="btn" type="submit">Save password</button></div></form></details>`;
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

  const back = location.origin + location.pathname;
  function nice(err) {
    const m = (err && err.message) || String(err);
    if (/invalid login credentials/i.test(m))
      return "Wrong email or password, or this email has no account yet. New here? Tap Create account above. Forgot your password? Tap Forgot password?";
    if (/email not confirmed/i.test(m)) return "Confirm your email first: open the link Supabase sent you, then sign in here.";
    if (/already registered|already exists/i.test(m)) return "That email already has an account. Sign in instead, or tap Forgot password? to set a new password.";
    if (/rate limit|too many/i.test(m)) return "Supabase is limiting emails right now. Wait 15–20 minutes and try again.";
    return m;
  }
  async function submit(form) {
    const act = form.dataset.act,
      email = ($("#s-email")?.value || "").trim(),
      password = $("#s-pass")?.value || "";
    if (email) put("shelf-sync-email", email);
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true;
    let r;
    if (act === "in") r = await sb.auth.signInWithPassword({ email, password });
    else if (act === "up") {
      r = await sb.auth.signUp({ email, password, options: { emailRedirectTo: back } });
      // Supabase hides "already registered" behind a fake success with no identities
      if (!r.error && r.data.user && !r.data.session && !(r.data.user.identities || []).length)
        r = { error: { message: "already registered" } };
      else if (!r.error && !r.data.session) {
        sentTo = email;
        mode = "in";
        return set("sent", `Account created. Open the confirmation email sent to ${email}, then sign in here with your password.`);
      }
    } else if (act === "forgot") {
      r = await sb.auth.resetPasswordForEmail(email, { redirectTo: back });
      if (!r.error) {
        sentTo = email;
        return set("sent", `Sent to ${email}. Open the link (on any device) and choose your new password there.`);
      }
    } else if (act === "setpass") {
      r = await sb.auth.updateUser({ password });
      if (!r.error) {
        mustReset = false;
        form.closest("details")?.removeAttribute("open");
        return set(state === "sent" || state === "out" ? "syncing" : state, "Password saved. Use it to sign in on your other devices.");
      }
    }
    if (r && r.error) {
      btn.disabled = false;
      set(user ? state : state === "sent" ? "sent" : "out", nice(r.error));
    }
  }
  document.addEventListener("submit", (e) => {
    if (e.target.id !== "s-form") return;
    e.preventDefault();
    submit(e.target);
  });

  document.addEventListener("click", async (e) => {
    const el = e.target.closest("button,[data-sclose]");
    if (!el) return;
    if (el.id === "sync") openPanel();
    else if (el.hasAttribute("data-sclose")) closePanel();
    else if (el.dataset.mode) {
      mode = el.dataset.mode;
      set(state === "sent" ? "out" : state, "");
      $("#s-email")?.focus();
    }
    else if (el.id === "s-now") syncNow();
    else if (el.id === "s-out") {
      await sb.auth.signOut({ scope: "local" }); // only this device: the default ("global") would sign out every other device too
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
          if (mustReset) openPanel();
          else if ($("#syncdlg").innerHTML && !$("#syncdlg details")) closePanel();
        } else if (!u && was) set("out", "");
      });
      (async () => {
        if (linkTokens) {
          mustReset = linkType === "recovery";
          const { error } = await sb.auth.setSession(linkTokens);
          if (error) set("out", "That sign-in link did not work: " + error.message);
        } else if (linkError) set("out", "That sign-in link did not work: " + linkError);
        let session = null;
        try {
          session = (await sb.auth.getSession()).data.session;
        } catch (e) {
          console.warn("[sync]", e);
        }
        if (!session && state !== "out") set("out");
      })();
      addEventListener("online", () => later(500));
      addEventListener("offline", () => user && set("offline"));
      addEventListener("focus", () => later(300));
      document.addEventListener("visibilitychange", () => (document.visibilityState === "visible" ? later(300) : flush()));
      addEventListener("pagehide", flush);
      setInterval(() => document.visibilityState === "visible" && syncNow(), 3 * 60 * 1000);
    },
    // app.js calls this after every local change
    // Typing (notes, summary...) calls this on every key; the upload waits 1.5 s after the last one.
    changed() {
      if (!user) return footer();
      dirty = true;
      footer();
      later(1500);
    },
    footer,
    merge, // exposed for testing
  };
})();
