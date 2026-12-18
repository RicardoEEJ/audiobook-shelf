(() => {
  const SKELETON =
    '<header class="band top"><div class="wrap"><div class="acct"><button class="btn sync" id="sync">Sign in</button></div><div class="hrow"><div><h1>My audiobook shelf</h1><p>Principles and character over tricks and tactics.</p></div><div class="stats" id="stats"></div></div><nav class="tabs"><button class="tab" data-view="pyramid">Pyramid</button><button class="tab" data-view="shelf">Shelf</button><button class="tab" data-view="next">Up next</button><button class="tab" data-view="test">Test me</button><button class="add" id="add">+ Add book</button></nav></div></header><main class="band"><div class="wrap" id="main"></div></main><footer class="band foot"><div class="wrap"><span id="sv">Loading…</span><button class="btn" id="copy">Copy backup</button><details><summary>Restore from a backup</summary><textarea class="inp" id="imp" placeholder="Paste backup data here"></textarea><button class="btn" id="load">Load backup</button></details></div></footer><div id="dlg"></div><div id="syncdlg"></div><div class="toast" id="toast" hidden></div>';
  const STORE_KEY = "shelf-state";
  const $ = (s) => document.querySelector(s);
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const TIERS = [
    { t: 1, name: "Life-changing", w: 44 },
    { t: 2, name: "Shaped me", w: 62 },
    { t: 3, name: "Loved", w: 80 },
    { t: 4, name: "Good", w: 100 },
  ];
  const TN = {
    1: "Life-changing",
    2: "Shaped me",
    3: "Loved",
    4: "Good",
    0: "Didn't work for me",
  };
  const ST = {
    read: "Read",
    listening: "Listening now",
    next: "Up next",
    later: "Later",
  };
  const CLOTH = [
    ["#7a1f2b", "#fff"],
    ["#1f3a93", "#fff"],
    ["#d9a21b", "#1d1606"],
    ["#2f5d50", "#fff"],
    ["#5b2a6e", "#fff"],
    ["#b0442b", "#fff"],
    ["#24506e", "#fff"],
    ["#e7dcc6", "#2a2216"],
  ];

  // Load: starting data from data.js, replaced by newer saved data from this browser
  let S = JSON.parse(
    JSON.stringify(window.INITIAL_STATE || { v: 1, savedAt: 0, books: [] }),
  );
  try {
    const L = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    // ">=": covers are filled in without changing savedAt, so an equal copy may still hold them
    if (L && L.books && L.savedAt >= (S.savedAt || 0)) S = L;
  } catch (e) {}

  // Listening log: b.listens holds every month a book was listened to (newest first).
  // b.lastRead is kept equal to the newest entry so older code and backups still work.
  function syncListens(b) {
    const l = Array.isArray(b.listens) ? b.listens : b.lastRead ? [b.lastRead] : [];
    b.listens = [...new Set(l.filter((m) => /^\d{4}-\d{2}$/.test(m)))]
      .sort()
      .reverse();
    b.lastRead = b.listens[0] || "";
  }
  // Re-listens: a book from the pyramid that goes back to Listening now keeps its spot there.
  // b.relisten marks it as playing again; b.relistens counts how many times it was re-listened.
  // A book that was moved out of the pyramid into Listening now before this existed (it still
  // has its tier) is put back on load.
  function syncRelisten(b) {
    if (b.status === "listening" && b.tier != null && !b.relisten) {
      b.relisten = true;
      b.relistens = Math.max(b.relistens || 0, 1);
    }
    if (b.status !== "listening" && b.relisten) delete b.relisten;
  }
  const migrate = () =>
    S.books.forEach((b) => {
      syncListens(b);
      syncRelisten(b);
    });
  migrate();

  let view = "pyramid",
    filter = "all",
    q = "",
    sort = "score",
    openId = null,
    undoSnap = null;
  const hash = (s) => {
    let h = 7;
    for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return h;
  };
  const cloth = (b) => CLOTH[hash(b.id) % CLOTH.length];
  const byId = (id) => S.books.find((b) => b.id === id);
  const fmtS = (n) => (+n % 1 ? (+n).toFixed(1) : String(+n));
  const fmtM = (m) => {
    if (!m) return "";
    const [y, mo] = m.split("-");
    return new Date(+y, +mo - 1, 1).toLocaleDateString("en", {
      month: "short",
      year: "numeric",
    });
  };
  // Last-modified dates: b.addedAt (book added), b.scoredAt (stars last changed), and the newest
  // test in S.quiz. Books added before these were saved have no addedAt / scoredAt.
  const fmtDay = (t) =>
    new Date(t).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });
  const lastTest = (b) => Math.max(0, ...((S.quiz?.[b.id]?.history) || []).map((x) => x.at || 0));
  const lastChange = (b) => Math.max(b.addedAt || 0, b.scoredAt || 0, lastTest(b));
  function datesHtml(b) {
    const t = lastTest(b);
    return [
      b.addedAt ? `Added ${fmtDay(b.addedAt)}` : "Added: not recorded",
      b.scoredAt ? `Stars changed ${fmtDay(b.scoredAt)}` : b.score ? "Stars changed: not recorded" : "",
      t ? `Last test ${fmtDay(t)}` : "No tests yet",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const thisMonth = () => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  };
  const byScore = (a) =>
    a
      .slice()
      .sort(
        (x, y) =>
          (y.score || 0) - (x.score || 0) || x.title.localeCompare(y.title),
      );
  const byRank = (a) =>
    a
      .slice()
      .sort(
        (x, y) =>
          (x.rank ?? 1e9) - (y.rank ?? 1e9) ||
          (y.score || 0) - (x.score || 0) ||
          x.title.localeCompare(y.title),
      );
  const inPyr = (b) => b.status === "read" || !!b.relisten;
  // Times listened, first listen included: the counter, or the listening log if it holds more.
  const timesListened = (b) =>
    Math.max((b.relistens || 0) + 1, b.listens.length + (b.relisten ? 1 : 0));
  // "Times read" stepper in the book panel: sets the counter so the book shows n reads. It can't
  // go below the listening log (each logged month is one read).
  const minTimes = (b) => Math.max(1, b.listens.length + (b.relisten ? 1 : 0));
  function setTimes(b, n) {
    b.relistens = Math.max(n, minTimes(b)) - 1;
  }
  // Moves a book to Listening now. One that comes from the pyramid (directly, or through
  // "Listen again" in Next in line) stays in the pyramid and adds one to its re-listen count.
  function startListening(b) {
    const fromPyr =
      b.status === "read" || (b.status === "next" && b.prev?.status === "read");
    b.status = "listening";
    if (fromPyr && !b.relisten) {
      if (b.prev?.status === "read" && b.prev.tier != null) b.tier = b.prev.tier;
      b.tier = b.tier ?? 4;
      b.relisten = true;
      b.relistens = (b.relistens || 0) + 1;
    }
  }
  const queue = () =>
    S.books
      .filter((b) => b.status === "next")
      .sort((a, b) => a.order - b.order);
  const maxOrder = () => Math.max(0, ...S.books.map((b) => b.order || 0));
  const sty = (b) => {
    const [c, f] = cloth(b);
    return `--c:${c};--f:${f}`;
  };
  // The real cover sits on top of the cloth cover; if the image can't load it removes itself
  // and the cloth cover (title and author) shows again.
  const C = window.ShelfCovers;
  // On the wide shelf cards the whole cover shows on a blurred copy of itself, instead of being cut.
  const coverImg = (b) => {
    if (!(b.cover && C && C.okUrl(b.cover))) return "";
    const src = `src="${esc(b.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer"`;
    return `<span class="cimg"><img class="cbg" ${src}><img class="cfg" ${src} onerror="ShelfCoverBad(this)" onload="this.naturalWidth < 20 && ShelfCoverBad(this)"></span>`;
  };
  const mini = (b) =>
    `<div class="mini" data-cov="${b.id}" style="${sty(b)}" aria-hidden="true">${esc(b.title)}${coverImg(b)}</div>`;

  function spine(b, i) {
    const h = hash(b.id);
    return `<button class="spine" data-open="${b.id}" style="${sty(b)};width:${91 + (h % 10)}%;left:${((h >> 4) % 9) - 4}px;animation-delay:${i * 40}ms"><span class="st">${esc(b.title)}</span><span class="sa">${esc(b.author.split(" ").slice(-1)[0])}</span>${spineCount(b)}${b.score ? `<span class="ss">${fmtS(b.score)}</span>` : ""}</button>`;
  }
  function spineCount(b) {
    const n = timesListened(b);
    if (n < 2) return "";
    const tip = `Listened ${n} times${b.relisten ? ", listening again now" : ""}`;
    return `<span class="sx${b.relisten ? " now" : ""}" title="${tip}" aria-label="${tip}">×${n}</span>`;
  }
  function stats() {
    const n = (s) =>
      S.books.filter((b) => (s === "read" ? inPyr(b) : b.status === s)).length;
    $("#stats").innerHTML = [
      ["read", "Read"],
      ["listening", "Listening"],
      ["next", "Up next"],
      ["later", "Later"],
    ]
      .map(([k, l]) => `<div><b>${n(k)}</b><span>${l}</span></div>`)
      .join("");
  }

  function vPyramid() {
    const read = S.books.filter(inPyr);
    let i = 0;
    const tiers = TIERS.map((T) => {
      const bs = byRank(read.filter((b) => b.tier === T.t));
      return `<div class="tier" style="--w:${T.w}%"><div class="tl">${T.name}<span>${bs.length}</span></div><div class="stk" data-tier="${T.t}">${bs.length ? bs.map((b) => spine(b, i++)).join("") : '<div class="empty">Open a book and move it up here</div>'}</div></div>`;
    }).join("");
    const dnf = byRank(read.filter((b) => b.tier === 0 || b.tier == null));
    const lis = S.books.filter((b) => b.status === "listening"),
      qu = queue(),
      lat = S.books.filter((b) => b.status === "later"),
      rd = S.books.filter((b) => b.status === "read");
    return `<div class="pgrid"><section><h2>My pyramid of influence</h2><p class="mut">The higher a book sits, the more it shaped me. Drag a spine to reorder it or move it to another level (press and hold on a phone). Tap it to score it.</p><div class="pyr">${tiers}<div class="plank"></div><div class="tier dnf" style="--w:100%"><div class="tl">Didn't work for me<span>${dnf.length}</span></div><div class="stk" data-tier="0">${dnf.map((b) => spine(b, i++)).join("") || '<div class="empty">Nothing here</div>'}</div></div></div></section>
<aside class="side"><h2>Listening now</h2>${lis.map((b) => `<article class="lcard">${mini(b)}<div><h3>${esc(b.title)}</h3><p class="mut">${esc(b.author)}</p>${b.version ? `<p class="ver">${esc(b.version.length > 110 ? b.version.slice(0, 110) + "…" : b.version)}</p>` : ""}<div class="row"><button class="btn" data-open="${b.id}">Details</button><button class="btn pri" data-finish="${b.id}">Finished</button>${revertHtml(b, true)}</div></div></article>`).join("") || '<div class="empty">Nothing playing. Start one from Up next.</div>'}
<h2 style="margin-top:12px">Next in line</h2><div class="nl">${qu.map((b, i) => `<article class="nrow">${mini(b)}<div><h3>${esc(b.title)}</h3><p class="mut">${esc(b.author)}</p></div><div class="nb">${i === 0 ? `<button class="btn pri rm" data-start="${b.id}">Start</button>` : ""}<button class="btn rm" data-unqueue="${b.id}" aria-label="Remove ${esc(b.title)} from Next in line">Remove</button></div></article>`).join("") || '<div class="empty">No books lined up</div>'}</div>
<label class="addq">Add a book to this list<select class="inp" id="addq"><option value="">Choose a book…</option>${lat.length ? `<optgroup label="Ideas for later">${lat.map((b) => `<option value="${b.id}">${esc(b.title)}</option>`).join("")}</optgroup>` : ""}${rd.length ? `<optgroup label="Listen again">${rd.map((b) => `<option value="${b.id}">${esc(b.title)}</option>`).join("")}</optgroup>` : ""}<option value="new">+ A new book</option></select></label>${qu.length ? '<button class="btn" data-view="next">Open full queue</button>' : ""}</aside></div>`;
  }

  // Status history: every status move saves where the book was in b.hist (newest last, synced
  // with the rest of the shelf), so "Undo last move" can put it back exactly, queue spot included.
  const HIST_MAX = 10;
  const BACK = { read: "Read", listening: "Listening now", next: "Next in line", later: "Later" };
  const backName = (h) =>
    h.status === "read" ? (h.tier === 0 ? TN[0] : "Read") : BACK[h.status];
  function snapStatus(b, extra) {
    const h = {
      status: b.status,
      tier: b.tier ?? null,
      relisten: !!b.relisten,
      relistens: b.relistens || 0,
      at: Date.now(),
      ...extra,
    };
    if (b.status === "next") h.pos = queue().findIndex((x) => x.id === b.id);
    if (b.prev) h.prev = JSON.parse(JSON.stringify(b.prev));
    b.hist = [...(b.hist || []), h].slice(-HIST_MAX);
  }
  // The step "Undo last move" goes back to. A book that was started before history existed can
  // still go back to the front of Next in line.
  const lastMove = (b) =>
    b.hist?.length
      ? b.hist[b.hist.length - 1]
      : b.status === "listening"
        ? { status: "next", tier: b.tier ?? null, pos: 0 }
        : null;
  function revertStatus(b) {
    const h = lastMove(b);
    if (!h) return null;
    if (b.hist?.length) b.hist.pop();
    if (b.hist && !b.hist.length) delete b.hist;
    const qu = queue().filter((x) => x.id !== b.id);
    b.status = h.status;
    b.tier = h.tier;
    if ("relisten" in h) {
      if (h.relisten) b.relisten = true;
      else delete b.relisten;
      if (h.relistens) b.relistens = h.relistens;
      else delete b.relistens;
    } else if (h.status !== "listening") delete b.relisten;
    if (h.prev) b.prev = JSON.parse(JSON.stringify(h.prev));
    else delete b.prev;
    if (h.month) {
      // the listen date that Finished added
      const i = b.listens.indexOf(h.month);
      if (i >= 0) b.listens.splice(i, 1);
      syncListens(b);
    }
    if (h.status === "next") {
      qu.splice(Math.min(Math.max(h.pos ?? qu.length, 0), qu.length), 0, b);
      qu.forEach((x, i) => (x.order = i + 1));
    }
    return h;
  }
  function revertHtml(b, short) {
    const h = lastMove(b);
    return h
      ? `<button class="btn undo" data-revert="${b.id}" title="Undo last move">${short ? "Back" : "Undo last move: back"} to ${esc(backName(h))}</button>`
      : "";
  }

  function queueBook(b) {
    snapStatus(b);
    if (b.status === "read") b.prev = { status: "read", tier: b.tier };
    b.status = "next";
    b.order = maxOrder() + 1;
  }
  function unqueue(b) {
    snapStatus(b);
    if (b.prev) {
      Object.assign(b, b.prev);
      delete b.prev;
    } else b.status = "later";
  }

  function vShelf() {
    const f = [
      ["all", "All"],
      ["read", "Read"],
      ["listening", "Listening"],
      ["next", "Up next"],
      ["later", "Later"],
      ["dnf", "Didn't work"],
    ];
    return `<h2>The whole shelf</h2><div class="ctrl">${f.map(([k, l]) => `<button class="chip" data-filter="${k}" aria-pressed="${filter === k}">${l}</button>`).join("")}<input class="inp" id="q" type="search" placeholder="Search title, author or idea" value="${esc(q)}" aria-label="Search"><select class="inp" id="sort" aria-label="Sort"><option value="score">Sort: my score</option><option value="title">Sort: title</option><option value="last">Sort: last listened</option><option value="tier">Sort: pyramid tier</option><option value="recent">Sort: recently changed</option></select></div><div class="grid" id="list"></div>`;
  }

  function renderList() {
    const el = $("#list");
    if (!el) return;
    const t = q.toLowerCase();
    let bs = S.books
      .filter(
        (b) =>
          filter === "all" ||
          (filter === "dnf"
            ? b.status === "read" && b.tier === 0
            : b.status === filter),
      )
      .filter(
        (b) =>
          !t ||
          [b.title, b.author, b.es, b.summary, b.ideas.join(" "), b.notes]
            .join(" ")
            .toLowerCase()
            .includes(t),
      );
    const tv = (b) =>
      !inPyr(b) ? 9 : b.tier === 0 ? 8 : b.tier || 7;
    bs =
      sort === "title"
        ? bs.sort((a, b) => a.title.localeCompare(b.title))
        : sort === "last"
          ? bs.sort((a, b) =>
              (b.lastRead || "").localeCompare(a.lastRead || ""),
            )
          : sort === "recent"
            ? bs.sort((a, b) => lastChange(b) - lastChange(a) || a.title.localeCompare(b.title))
          : sort === "tier"
            ? bs.sort(
                (a, b) => tv(a) - tv(b) || (b.score || 0) - (a.score || 0),
              )
            : byScore(bs);
    el.innerHTML =
      bs
        .map(
          (b) =>
            `<button class="card" data-open="${b.id}"><div class="cover" data-cov="${b.id}" style="${sty(b)}"><span class="ct">${esc(b.title)}</span><span class="ca">${esc(b.author)}</span>${coverImg(b)}</div><div class="cm"><span class="pill">${b.relisten ? "Listening again" : b.status === "read" ? TN[b.tier ?? 4] : ST[b.status]}</span><span>${b.score ? `<span class="star">★ ${fmtS(b.score)}</span> · ` : ""}${b.lastRead ? "Last: " + fmtM(b.lastRead) + (timesListened(b) > 1 ? ` · ${timesListened(b)}×` : "") : timesListened(b) > 1 ? `${timesListened(b)}×` : b.status === "read" ? "Add when you listened" : ""}</span></div></button>`,
        )
        .join("") || '<p class="mut">No books match.</p>';
  }

  function vNext() {
    const qu = queue(),
      lt = S.books.filter((b) => b.status === "later");
    return `<h2>Up next</h2><p class="mut">Your queue, in order, with the version to pick when you get there. Drag a book to reorder (press and hold on a phone).</p><ol class="q">${qu.map((b, i) => `<li data-id="${b.id}"><div><span class="qn">${i + 1}</span><span class="grip" aria-hidden="true"></span></div>${mini(b)}<div><h3>${esc(b.title)}</h3><p class="mut">${esc(b.author)}${b.year ? " · " + esc(b.year) : ""}${b.es ? " · <i>" + esc(b.es) + "</i>" : ""}</p><p class="ver"><b>Version:</b> ${b.version ? esc(b.version) : '<span class="mut">None chosen yet</span>'}</p>${b.why ? `<p>${esc(b.why)}</p>` : ""}<div class="row"><button class="btn" data-up="${b.id}" aria-label="Move up" ${i ? "" : "disabled"}>↑</button><button class="btn" data-down="${b.id}" aria-label="Move down" ${i < qu.length - 1 ? "" : "disabled"}>↓</button><button class="btn" data-open="${b.id}">Details</button><button class="btn" data-unqueue="${b.id}">Remove</button><button class="btn pri" data-start="${b.id}">Start listening</button></div></div></li>`).join("") || '<div class="empty">Queue is empty. Add from Later below.</div>'}</ol>
<section class="sec"><h2>Ideas for later</h2><div class="later">${lt.map((b) => `<article>${mini(b)}<div><h3>${esc(b.title)}</h3><p class="mut">${esc(b.author)}</p></div><button class="btn" data-open="${b.id}">Details</button><button class="btn pri" data-queue="${b.id}">Queue</button></article>`).join("") || '<p class="mut">Nothing saved for later.</p>'}</div></section>`;
  }

  // ---- Test me: self-graded quiz, re-listen verdict and spaced reviews ----
  // Questions come from core.js (window.BOOK_CORE, keyed by book id). It is read fresh on
  // every load, so new questions show up even when the shelf itself comes from localStorage.
  // Books without a core entry get a free-recall quiz built from their key ideas.
  // Results live in S.quiz[bookId] = { step, due, history: [{ at, score, verdict, weak }] }.
  const CORE = () => window.BOOK_CORE || {};
  const DAY = 864e5;
  // GUESS: review gaps (1 week, 1 month, 3 months, 6 months) from the plan; tune freely.
  const REVIEW_DAYS = [7, 30, 91, 182];
  const GRADES = [
    [0, "Missed"],
    [1, "Partly"],
    [2, "Nailed"],
  ];
  const VERDICT = {
    part: {
      name: "Part of you",
      cls: "v-part",
      say: "These ideas have stuck. No need to re-listen; just come back for the next check.",
    },
    refresh: {
      name: "Refresh",
      cls: "v-refresh",
      say: "The core is there but some ideas are fading. Re-read the weak ideas below instead of the whole book.",
    },
    relisten: {
      name: "Re-listen",
      cls: "v-relisten",
      say: "Too much has faded to patch with a summary. A full re-listen is worth it.",
    },
  };
  let qz = null; // the quiz in progress: { id, items, i, shown, grades, list, done }

  const quizzable = (b) =>
    b.status === "read" ||
    b.status === "listening" ||
    b.listens.length > 0 ||
    !!S.quiz?.[b.id];
  const qrec = (id) => {
    S.quiz = S.quiz || {};
    return (S.quiz[id] = S.quiz[id] || { step: -1, due: 0, history: [] });
  };
  const lastRes = (id) => {
    const h = S.quiz?.[id]?.history;
    return h && h.length ? h[h.length - 1] : null;
  };
  const monthsSince = (m) => {
    if (!m) return null;
    const [y, mo] = m.split("-").map(Number),
      d = new Date();
    return (d.getFullYear() - y) * 12 + d.getMonth() + 1 - mo;
  };
  const fmtD = (t) =>
    new Date(t).toLocaleDateString("en", { day: "numeric", month: "short" });
  const relD = (t) => {
    const n = Math.round((t - Date.now()) / DAY);
    return n === 0
      ? "today"
      : n > 0
        ? `in ${n} day${n > 1 ? "s" : ""}`
        : `${-n} day${n < -1 ? "s" : ""} overdue`;
  };

  // Turns a book into quiz items. type "list" means one free-recall screen of all key ideas.
  function quizFor(b) {
    const c = CORE()[b.id];
    if (c && Array.isArray(c.questions) && c.questions.length) {
      const ideas = c.ideas || [];
      return {
        list: false,
        conf: c.confidence || "",
        gaps: c.gaps || [],
        items: c.questions.map((x, k) => ({
          id: x.id || b.id + "-q" + k,
          type: x.type || "recall",
          q: x.q,
          a: x.answer || x.a || "",
          idea:
            typeof x.idea === "number"
              ? ideas[x.idea]?.idea || null
              : x.idea || null,
          guess: !!x.guess,
        })),
      };
    }
    return {
      list: true,
      conf: "",
      gaps: [],
      items: b.ideas.map((t, k) => ({
        id: b.id + "-i" + k,
        type: "recall",
        q: "",
        a: t,
        idea: t,
      })),
    };
  }

  // GUESS: thresholds. Score is 0-100 (Nailed = full, Partly = half).
  // Time since the last listen shifts the call: a middling score long after listening means
  // the book has mostly faded (re-listen); a high score right after listening may just be
  // fresh memory, so it is flagged and the next check stays soon.
  function verdictFor(score, months) {
    if (score >= 80) return "part";
    if (score < 50) return "relisten";
    if (score < 65 && months != null && months >= 18) return "relisten";
    return "refresh";
  }

  function startQuiz(id) {
    const b = byId(id);
    if (!b) return;
    const f = quizFor(b);
    if (!f.items.length)
      return toast("This book has no key ideas yet. Add some in its details first.");
    // Ideas missed last time come first, so weak spots get tested while you are fresh.
    const weak = new Set(lastRes(id)?.weak || []);
    const items = f.list
      ? f.items
      : f.items
          .map((x, k) => [weak.has(x.idea) ? 0 : 1, k, x])
          .sort((p, q) => p[0] - q[0] || p[1] - q[1])
          .map((p) => p[2]);
    qz = { id, items, i: 0, shown: false, grades: {}, list: f.list, conf: f.conf, gaps: f.gaps, done: null };
    view === "test" ? renderMain() : setView("test");
    window.scrollTo({ top: 0 });
    focusQuiz();
  }
  function focusQuiz() {
    const el = $("#main [data-autofocus]");
    if (el) el.focus({ preventScroll: true });
  }

  function finishQuiz() {
    const b = byId(qz.id),
      vals = qz.items.map((x) => qz.grades[x.id] ?? 0),
      score = Math.round((vals.reduce((s, v) => s + v, 0) / (2 * vals.length)) * 100),
      months = monthsSince(b.lastRead),
      v = verdictFor(score, months);
    // Weak ideas: any idea with a question you missed or only partly got
    const weak = [
      ...new Set(
        qz.items
          .filter((x) => (qz.grades[x.id] ?? 0) < 2 && x.idea)
          .map((x) => x.idea),
      ),
    ];
    bk();
    const r = qrec(b.id),
      now = Date.now();
    // Spaced review: "Part of you" moves one step out (1w, 1m, 3m, 6m), "Refresh" starts over
    // at 1 week, "Re-listen" re-tests in a month (after the re-listen). GUESS on the last one.
    if (v === "part") r.step = Math.min(r.step + 1, REVIEW_DAYS.length - 1);
    else r.step = -1;
    r.due = now + (v === "part" ? REVIEW_DAYS[r.step] : v === "refresh" ? 7 : 30) * DAY;
    r.history.push({ at: now, score, verdict: v, weak });
    let queued = false;
    if (v === "relisten" && b.status === "read") {
      queueBook(b);
      queued = true;
    }
    changed();
    qz.done = { score, v, weak, months, queued, due: r.due };
    renderMain();
    window.scrollTo({ top: 0 });
    if (queued) toast(`Added ${b.title} to Up next`, true);
  }

  function vQuiz() {
    const b = byId(qz.id);
    if (!b) {
      qz = null;
      return vTest();
    }
    const head = `<div class="qzh">${mini(b)}<div><p class="mut">Testing yourself on</p><h2>${esc(b.title)}</h2></div><button class="btn" data-quit>Stop</button></div>`;
    if (qz.done) return head + vResult(b);
    if (qz.list) {
      const all = qz.items.every((x) => x.id in qz.grades);
      return `${head}<div class="qcard"><span class="qtype">Free recall</span><p class="qq">From memory, say or write the ${qz.items.length} key ideas of this book. Then reveal them and grade yourself on each.</p><textarea class="inp qa" rows="5" placeholder="Your answer (optional, not saved)" aria-label="Your answer" ${qz.shown ? "" : "data-autofocus"}>${esc(qz.typed || "")}</textarea>${
        qz.shown
          ? `<ol class="qlist">${qz.items.map((x) => `<li><p>${esc(x.a)}</p>${gradeBtns(x)}</li>`).join("")}</ol><div class="row"><button class="btn pri" data-qfinish ${all ? "" : "disabled"}>See my verdict</button></div>`
          : `<div class="row"><button class="btn pri" data-reveal>Reveal the key ideas</button></div>`
      }<p class="mut small">This book has no question set yet, so this is a quick check built from its key ideas.</p></div>`;
    }
    const x = qz.items[qz.i],
      n = qz.items.length;
    return `${head}<div class="qprog" role="progressbar" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${qz.i}" aria-label="Question ${qz.i + 1} of ${n}"><span style="width:${(qz.i / n) * 100}%"></span></div><div class="qcard"><span class="qtype">${esc(x.type)} · ${qz.i + 1} of ${n}</span>${x.guess ? '<span class="guess" title="This question may not match the book exactly">unsure</span>' : ""}<p class="qq">${esc(x.q)}</p>${
      qz.shown
        ? `${qz.typed ? `<div class="qmine"><b>Your answer</b><p>${esc(qz.typed)}</p></div>` : ""}<div class="qans"><b>Model answer</b><p>${esc(x.a)}</p>${x.idea ? `<p class="mut small">Idea: ${esc(x.idea)}</p>` : ""}</div><p class="mut small">How close were you?</p>${gradeBtns(x, true)}`
        : `<textarea class="inp qa" rows="3" placeholder="Your answer (optional, not saved)" aria-label="Your answer" data-autofocus></textarea><div class="row"><button class="btn pri" data-reveal>Show answer</button><span class="mut small kbd">Ctrl+Enter</span></div>`
    }</div>`;
  }
  function gradeBtns(x, auto) {
    const g = qz.grades[x.id];
    return `<div class="grades" role="group" aria-label="Grade yourself">${GRADES.map(([v, l], k) => `<button class="gbtn g${v}" data-grade="${v}" data-q="${esc(x.id)}" aria-pressed="${g === v}" ${auto && k === 0 ? "data-autofocus" : ""}>${l}${auto ? `<kbd>${k + 1}</kbd>` : ""}</button>`).join("")}</div>`;
  }

  function vResult(b) {
    const d = qz.done,
      V = VERDICT[d.v],
      fresh = d.v === "part" && d.months != null && d.months <= 2,
      gaps = (qz.gaps || []).slice(0, 3),
      when =
        d.months == null
          ? "No listen date logged, so the verdict uses your score only. Add dates in the book's listening log."
          : d.months <= 0
            ? "Last listened this month."
            : `Last listened ${d.months} month${d.months > 1 ? "s" : ""} ago (${fmtM(b.lastRead)}).`;
    const fill = (f) => {
      if (!f) return "";
      if (f.id && byId(f.id))
        return ` <button class="lnk" data-open="${esc(f.id)}">${esc(byId(f.id).title)}</button>`;
      return f.title ? ` <i>${esc(f.title)}</i>${f.author ? " by " + esc(f.author) : ""}` : "";
    };
    return `<div class="verdict ${V.cls}"><div class="vs"><b>${d.score}</b><span>/ 100</span></div><div><p class="vl">Verdict</p><h3>${V.name}</h3><p>${esc(V.say)}</p><p class="mut small">${esc(when)}${fresh ? " This could be fresh memory, so the next check stays soon." : ""}</p></div></div>
<div class="rgrid"><section><h3>Ideas to strengthen</h3>${
      d.weak.length
        ? `<ul class="weak">${d.weak.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>`
        : '<p class="mut">None. You nailed every idea.</p>'
    }<p class="mut small">Next check: <b>${fmtD(d.due)}</b> (${relD(d.due)}).${d.queued ? " Added to the end of Up next." : ""}</p></section>
<section><h3>Beyond the book</h3>${
      gaps.length
        ? `<ul class="gaps">${gaps.map((g) => `<li><p>${esc(g.gap || g.tip || "")}${g.guess ? ' <span class="guess">unsure</span>' : ""}</p>${g.fill ? `<p class="small">Fill it with:${fill(g.fill)}</p>` : ""}${g.why ? `<p class="mut small">${esc(g.why)}</p>` : ""}</li>`).join("")}</ul>`
        : '<p class="mut">Tips on what this book leaves out arrive with its question set.</p>'
    }${qz.conf === "low" ? '<p class="mut small">The question set for this book is marked low confidence; check the answers against the book.</p>' : ""}</section></div>
<div class="row"><button class="btn" data-quiz="${b.id}">Take it again</button><button class="btn pri" data-quit>Back to all books</button></div>`;
  }

  function testRow(b, due) {
    const r = lastRes(b.id),
      rec = S.quiz?.[b.id],
      hasCore = !!CORE()[b.id]?.questions?.length;
    return `<article class="trow">${mini(b)}<div><h3>${esc(b.title)}</h3><p class="mut small">${
      r
        ? `<span class="vp ${VERDICT[r.verdict].cls}">${VERDICT[r.verdict].name}</span> ${r.score}/100 on ${fmtD(r.at)}`
        : "Not tested yet"
    }${rec && rec.due ? ` · next check ${due ? `<b>${relD(rec.due)}</b>` : fmtD(rec.due)}` : ""}${hasCore ? "" : " · quick recall"}</p></div><button class="btn ${due || !r ? "pri" : ""}" data-quiz="${b.id}">${r ? "Test again" : "Test me"}</button></article>`;
  }

  function vTest() {
    if (qz) return vQuiz();
    const now = Date.now(),
      bs = S.books.filter(quizzable),
      dueOf = (b) => S.quiz?.[b.id]?.due || 0,
      due = bs.filter((b) => dueOf(b) && dueOf(b) <= now).sort((a, b) => dueOf(a) - dueOf(b)),
      soon = bs.filter((b) => dueOf(b) > now && dueOf(b) <= now + 7 * DAY).sort((a, b) => dueOf(a) - dueOf(b)),
      fresh = bs.filter((b) => !lastRes(b.id)),
      rest = bs.filter((b) => lastRes(b.id) && !due.includes(b) && !soon.includes(b)).sort((a, b) => dueOf(a) - dueOf(b));
    const sec = (t, list, isDue, emptyMsg) =>
      list.length || emptyMsg
        ? `<section class="tsec"><h3>${t}<span>${list.length}</span></h3>${list.length ? `<div class="tlist">${list.map((b) => testRow(b, isDue)).join("")}</div>` : `<div class="empty">${emptyMsg}</div>`}</section>`
        : "";
    return `<h2>Test me</h2><p class="mut">Answer from memory, reveal the model answer, and grade yourself honestly. You get a verdict per book: <b>Part of you</b>, <b>Refresh</b> the weak ideas, or <b>Re-listen</b>. Good results come back for a check after 1 week, 1 month, 3 months and 6 months.</p>
${sec("Due for review", due, true, "Nothing due. Nice.")}${sec("Coming up this week", soon, true)}${sec("Not tested yet", fresh, false)}${sec("Tested", rest, false)}`;
  }

  function renderMain() {
    stats();
    document
      .querySelectorAll(".tab")
      .forEach((t) =>
        t.setAttribute(
          "aria-current",
          t.dataset.view === view ? "page" : "false",
        ),
      );
    $("#main").innerHTML =
      view === "shelf"
        ? vShelf()
        : view === "next"
          ? vNext()
          : view === "test"
            ? vTest()
            : vPyramid();
    if (view === "shelf") {
      $("#sort").value = sort;
      renderList();
    }
  }
  function setView(v) {
    view = ["pyramid", "shelf", "next", "test"].includes(v) ? v : "pyramid";
    try {
      localStorage.setItem("shelf-view", view);
    } catch (e) {}
    if (location.hash.slice(1) !== view)
      history.replaceState(null, "", "#" + view);
    renderMain();
  }
  function opt(list, val) {
    return list
      .map(
        ([k, l]) =>
          `<option value="${k}" ${String(k) === String(val) ? "selected" : ""}>${l}</option>`,
      )
      .join("");
  }

  function logHtml(b) {
    const n = b.listens.length,
      t = timesListened(b),
      times =
        inPyr(b) || n
          ? `<div class="times"><span>Times read</span><button class="btn" data-times="-1" aria-label="One time less" ${t <= minTimes(b) ? "disabled" : ""}>−</button><b>${t}×</b><button class="btn" data-times="1" aria-label="One time more">+</button></div>`
          : "";
    return `${times}<div class="lh">Listening log<span>${n ? `${n} date${n > 1 ? "s" : ""}` : "No dates yet"}</span></div><ul class="lg">${b.listens.map((m, i) => `<li>${fmtM(m)}<button class="lx" data-rmlisten="${i}" aria-label="Remove ${fmtM(m)}">×</button></li>`).join("")}</ul><div class="la"><input type="month" id="log-month" value="${thisMonth()}" max="${thisMonth()}" aria-label="Month listened"><button class="btn" id="addlisten">Add date</button></div>`;
  }
  function renderLog() {
    const el = $("#log"),
      b = byId(openId);
    if (el && b) el.innerHTML = logHtml(b);
  }

  function openBook(id) {
    const b = byId(id);
    if (!b) return;
    openId = id;
    askNo = false;
    askTier = null;
    $("#dlg").innerHTML =
      `<div class="ov" data-close></div><div class="panel" role="dialog" aria-modal="true" aria-labelledby="dt"><div class="phead"><button class="pcov" id="pcov" data-pickcover aria-expanded="false" aria-controls="cpick" title="Change cover">${mini(b)}<span class="pcl">Change</span></button><div><h2 id="dt">${esc(b.title)}</h2><p class="mut" id="da">${esc(b.author)}${b.year ? " · " + esc(b.year) : ""}</p>${b.es ? `<p>Spanish: <i>${esc(b.es)}</i></p>` : ""}<p class="mut small dates" id="dd">${esc(datesHtml(b))}</p></div><button class="x" data-close aria-label="Close">×</button></div><div class="cpick" id="cpick" hidden>${pickHtml(b)}</div>
<div class="fields"><label>Status<select id="f-status">${opt(Object.entries(ST), b.status)}</select></label><label id="tierL">Pyramid tier<select id="f-tier">${tierOpts(b)}</select></label><div class="wide ask" id="ask" role="group" aria-label="Have you read this book?"></div><div class="wide rev" id="rev">${revertHtml(b)}</div>
<label>My score <output id="so">${b.score ? fmtS(b.score) + " / 10" : "Not rated"}</output><input type="range" id="f-score" min="0" max="10" step="0.5" value="${b.score || 0}"></label><div class="wide log" id="log">${logHtml(b)}</div>
<label class="wide">Version (the one I use or recommend)<textarea id="f-version" rows="2">${esc(b.version)}</textarea></label><label class="wide">My notes<textarea id="f-notes" rows="3" placeholder="Quotes, takeaways, what I want to apply">${esc(b.notes)}</textarea></label></div>
<section class="about">${b.summary ? `<p>${esc(b.summary)}</p>` : ""}${b.ideas.length ? `<h3>Key ideas</h3><ul>${b.ideas.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}${b.why ? `<h3>How it fits my list</h3><p>${esc(b.why)}</p>` : ""}</section>
<details class="edt" ${b.title === "New book" ? "open" : ""}><summary>Edit title, author, summary and ideas</summary><div><label>Title<input id="f-title" value="${esc(b.title)}"></label><label>Author<input id="f-author" value="${esc(b.author)}"></label><label>Year<input id="f-year" value="${esc(b.year)}"></label><label>Spanish title<input id="f-es" value="${esc(b.es)}"></label><label class="wide">Cover image link<input id="f-cover" type="url" value="${esc(b.cover || "")}" placeholder="${b.coverFor && b.coverFor !== "own" ? "No cover found. Paste an image link" : "Looked up when you close this panel, or paste an image link"}"><span class="mut small">Found automatically from the title and author. Paste your own link to replace it, or clear it to look it up again.</span></label><label class="wide">Summary<textarea id="f-summary" rows="3">${esc(b.summary)}</textarea></label><label class="wide">Key ideas (one per line)<textarea id="f-ideas" rows="4">${esc(b.ideas.join("\n"))}</textarea></label><label class="wide">How it fits my list<textarea id="f-why" rows="2">${esc(b.why)}</textarea></label></div></details>
<div class="pfoot"><button class="btn danger" id="del">Delete book</button><button class="btn pri" data-close>Done</button></div></div>`;
    $("#dlg .x").focus();
  }
  // Pyramid tier field. A book outside the pyramid (Later, Up next, Listening for the first time)
  // shows "Not in the pyramid"; picking a tier or giving it a score asks "Have you read this
  // book?" in the panel. Yes moves it to Read with that tier; No leaves its status alone.
  let askNo = false, // answered No while this panel is open: don't ask again for the score
    askTier = null; // the tier picked while the question is showing
  function tierOpts(b) {
    const list = [1, 2, 3, 4, 0].map((t) => [t, TN[t]]);
    return inPyr(b)
      ? opt(list, b.tier ?? 4)
      : `<option value="" selected>Not in the pyramid</option>${opt(list, "")}`;
  }
  function refreshTier(b) {
    $("#f-tier").innerHTML = tierOpts(b);
    $("#ask").innerHTML = "";
    askTier = null;
  }
  function askRead(b, tier) {
    askTier = tier;
    const where = tier == null ? "your pyramid" : `${TN[tier]} in your pyramid`;
    $("#ask").innerHTML =
      `<p><b>Have you read this book?</b> Yes puts it in ${esc(where)}; No keeps it in ${esc(ST[b.status])}.</p><div class="row"><button class="btn pri" data-readyes>Yes, I've read it</button><button class="btn" data-readno>No, not yet</button></div>`;
  }
  function answerRead(b, yes) {
    if (yes) {
      snapStatus(b);
      b.status = "read";
      delete b.relisten;
      b.tier = askTier ?? b.tier ?? 4;
      $("#f-status").value = "read";
      refreshTier(b);
      $("#rev").innerHTML = revertHtml(b);
      changed();
      renderMain();
      toast(`${b.title} is in your pyramid: ${TN[b.tier]}`);
    } else {
      askNo = true;
      refreshTier(b); // puts the tier field back to "Not in the pyramid"
    }
  }
  // After an undo, update the open panel in place instead of rebuilding it.
  function patchPanel(b) {
    if (openId !== b.id) return;
    $("#f-status").value = b.status;
    refreshTier(b);
    $("#rev").innerHTML = revertHtml(b);
    renderLog();
  }
  // Cover picker (Edit details): the arrows flip through other covers for this title and author
  // (covers.js options). The cover you stop on is saved as your own choice (coverFor "own"), so
  // it is never replaced automatically.
  let pick = null; // { id, key, list, i, busy, err } for the open book
  function pickHtml(b) {
    const p = pick && pick.id === b.id ? pick : null,
      n = p ? p.list.length : 0;
    const cap = !p
      ? "Tap an arrow to see other covers"
      : p.busy
        ? "Looking for covers…"
        : p.err
          ? p.err
          : !n || (n < 2 && p.i >= 0)
            ? "No other covers found for this title and author"
            : p.i < 0
              ? `${n} cover${n > 1 ? "s" : ""} found. Tap an arrow to pick one`
              : `Cover ${p.i + 1} of ${n}`;
    const dis = p && p.busy ? "disabled" : "";
    return `<span class="clab">Choose a cover</span><div class="crow"><button class="btn carr" data-cover="-1" aria-label="Previous cover" ${dis}>‹</button><div class="cover cprev" data-cov="${b.id}" style="${sty(b)}"><span class="ct">${esc(b.title)}</span>${coverImg(b)}</div><button class="btn carr" data-cover="1" aria-label="Next cover" ${dis}>›</button></div><p class="mut small" aria-live="polite">${esc(cap)}</p>`;
  }
  function renderPick() {
    const el = $("#cpick"),
      b = byId(openId);
    if (el && b) el.innerHTML = pickHtml(b);
  }
  // Tapping the cover at the top of the book panel shows or hides the picker, and starts
  // looking for covers right away so the arrows are ready.
  function togglePicker() {
    const el = $("#cpick"),
      btn = $("#pcov");
    if (!el) return;
    el.hidden = !el.hidden;
    btn?.setAttribute("aria-expanded", String(!el.hidden));
    if (!el.hidden) stepCover(0);
  }
  async function stepCover(dir) {
    const b = byId(openId);
    if (!b || !C || (pick && pick.busy)) return;
    const k = C.key(b);
    if (!pick || pick.id !== b.id || pick.key !== k || (!pick.list.length && !pick.busy)) {
      const p = (pick = { id: b.id, key: k, list: [], i: -1, busy: true, err: "" });
      renderPick();
      try {
        p.list = await C.options({ title: b.title, author: b.author, cover: b.cover });
      } catch (e) {
        p.err = "Couldn't reach the cover services. Try again when you're online.";
      }
      p.busy = false;
      if (pick !== p) return;
      const cur = byId(p.id);
      p.i = cur ? p.list.indexOf(cur.cover) : -1;
      if (openId !== p.id || !cur) return renderPick();
    }
    const n = pick.list.length;
    if (dir && n && !(n < 2 && pick.i >= 0)) {
      pick.i = pick.i < 0 ? (dir > 0 ? 0 : n - 1) : (pick.i + dir + n) % n;
      b.cover = pick.list[pick.i];
      b.coverFor = "own";
      const f = $("#f-cover");
      if (f) f.value = b.cover;
      showCover(b);
      changed();
    }
    renderPick();
  }

  function closeDlg() {
    if (!openId) return;
    openId = null;
    $("#dlg").innerHTML = "";
    renderMain();
    fillCovers();
  }

  // Covers: look up the ones still missing, one book at a time (books already on the shelf get
  // theirs the first time the page opens). A found cover is saved and synced, but it does not count
  // as an edit (savedAt stays the same), so a device with an older shelf can't overwrite newer
  // edits from another device just because it found covers; the sync merge keeps them (covers.js).
  let coverBusy = false,
    coverRetry = null;
  async function fillCovers() {
    if (coverBusy || !C) return;
    coverBusy = true;
    try {
      for (;;) {
        // the open book is skipped while its title may still be changing
        const b = S.books.find((x) => x.id !== openId && C.needs(x));
        if (!b) break;
        const id = b.id,
          k = C.key(b);
        let r;
        try {
          r = await C.find({ title: b.title, author: b.author, es: b.es, coverSkip: b.coverSkip });
        } catch (e) {
          // offline or the services did not answer: try again later, don't record "no cover"
          clearTimeout(coverRetry);
          coverRetry = setTimeout(fillCovers, 5 * 60 * 1000);
          break;
        }
        const cur = byId(id); // the shelf may have been replaced by a sync meanwhile
        if (!cur || C.key(cur) !== k || !C.needs(cur)) continue;
        cur.cover = r.url;
        cur.coverFor = k;
        cur.coverAt = Date.now();
        if (r.partial) cur.coverPart = true;
        else delete cur.coverPart;
        store();
        window.ShelfSync?.changed();
        showCover(cur);
        await new Promise((r) => setTimeout(r, 250)); // be gentle with the free services
      }
    } finally {
      coverBusy = false;
    }
  }
  // A cover image that fails to load, or loads as a tiny blank image, takes itself off (the
  // colored cover shows again). A cover that was found automatically is then looked up again,
  // skipping that link; a cover you chose yourself is left as it is.
  window.ShelfCoverBad = (img) => {
    const box = img.closest("[data-cov]"),
      src = img.getAttribute("src");
    img.parentNode.remove();
    const b = box && byId(box.dataset.cov);
    if (!b || !C || b.coverFor === "own" || b.cover !== src) return;
    b.coverSkip = [...(b.coverSkip || []).filter((u) => u !== src), src].slice(-20);
    b.cover = "";
    b.coverFor = "";
    delete b.coverAt;
    store();
    window.ShelfSync?.changed();
    fillCovers();
  };
  // Put the new cover on every place the book is drawn, without redrawing the page
  // (a redraw would interrupt a drag or the quiz).
  function showCover(b) {
    for (const el of document.querySelectorAll(`[data-cov="${b.id}"]`)) {
      el.querySelector(".cimg")?.remove();
      el.insertAdjacentHTML("beforeend", coverImg(b));
    }
  }

  // Saving: every change goes to localStorage at once (offline copy), then sync.js uploads it to
  // the Supabase database when you are signed in (the footer line says which).
  function changed() {
    S.savedAt = Date.now();
    store();
    window.ShelfSync?.changed();
  }
  function store() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(S));
      if (window.ShelfSync) window.ShelfSync.footer();
      else sv("Saved in this browser");
    } catch (e) {
      sv("Could not save in this browser");
    }
  }
  function loadBackup(txt) {
    try {
      const n = JSON.parse(txt);
      if (!Array.isArray(n.books)) throw 0;
      bk();
      S = n;
      migrate();
      qz = null;
      changed();
      renderMain();
      fillCovers();
      toast("Backup loaded", true);
    } catch (x) {
      toast("That backup could not be read");
    }
  }
  function sv(t) {
    const e = $("#sv");
    if (e) e.textContent = t;
  }
  function toast(msg, undo) {
    const t = $("#toast");
    t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button id="undo">Undo</button>' : ""}`;
    t.hidden = false;
    clearTimeout(t._h);
    t._h = setTimeout(() => {
      t.hidden = true;
    }, 6000);
  }
  function bk() {
    undoSnap = JSON.stringify(S);
  }

  document.getElementById("root").innerHTML = SKELETON;

  // Drag and drop (pyramid spines and the Up next queue)
  // Nothing is redrawn: the dragged book (faded) is moved in the page itself while the other books
  // slide aside (FLIP: note where everything is, move the book, then animate each one from its old
  // spot to its new one). Dropping it back where it started saves nothing and redraws nothing.
  let drag = null,
    justDragged = false;
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Where an element sits in the layout, ignoring any slide animation still running on it.
  function restRect(el) {
    const r = el.getBoundingClientRect(),
      t = getComputedStyle(el).transform,
      m = t && t !== "none" ? new DOMMatrixReadOnly(t) : null;
    return m
      ? { left: r.left - m.m41, top: r.top - m.m42, width: r.width, height: r.height }
      : r;
  }
  function slideEls(d) {
    return d.it.tagName === "LI"
      ? [...document.querySelectorAll("#main .q > li")]
      : [...document.querySelectorAll("#main .pyr .spine,#main .pyr .tl,#main .pyr .empty,#main .pyr .plank")];
  }
  function shift(d, mutate) {
    if (calm()) return mutate();
    const els = slideEls(d),
      before = els.map((e) => e.getBoundingClientRect());
    mutate();
    for (const e of els) {
      e.style.transition = "none";
      e.style.transform = "";
    }
    const after = els.map((e) => e.getBoundingClientRect());
    const moved = [];
    els.forEach((e, i) => {
      const a = before[i],
        b = after[i];
      if (!a.width || !b.width || !e.isConnected) return;
      const dx = a.left - b.left,
        dy = a.top - b.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      e.style.transform = `translate(${dx}px,${dy}px)`;
      moved.push(e);
    });
    if (!moved.length) return;
    void document.body.offsetHeight;
    for (const e of moved) {
      e.style.transition = "transform .2s ease";
      e.style.transform = "";
    }
  }
  function ensureEmpties() {
    for (const s of document.querySelectorAll("#main .stk[data-tier]"))
      if (!s.querySelector(".empty")) {
        const e = document.createElement("div");
        e.className = "empty";
        e.textContent =
          s.dataset.tier === "0" ? "Nothing here" : "Open a book and move it up here";
        s.prepend(e);
      }
  }
  function startDrag(d, x, y) {
    d.on = true;
    if (d.it.tagName !== "LI") {
      // the entrance animation would replay each time a spine is moved in the page
      for (const s of document.querySelectorAll("#main .spine")) s.style.animation = "none";
      ensureEmpties();
    }
    const r = d.it.getBoundingClientRect();
    d.ox = x - r.left;
    d.oy = y - r.top;
    d.p0 = d.it.parentElement;
    d.n0 = d.it.nextElementSibling;
    const w = d.p0.cloneNode(false);
    w.classList.add("ghostw");
    w.removeAttribute("data-tier");
    w.style.width = r.width + "px";
    const c = d.it.cloneNode(true);
    c.style.transform = c.style.transition = "";
    w.appendChild(c);
    document.body.appendChild(w);
    d.g = w;
    d.it.classList.add("dragging");
    document.body.classList.add("is-drag");
    try {
      navigator.vibrate && navigator.vibrate(15);
    } catch (e) {}
    moveDrag(d, x, y);
  }
  function moveDrag(d, x, y) {
    d.gx = x - d.ox;
    d.gy = y - d.oy;
    d.g.style.transform = `translate(${d.gx}px,${d.gy}px)`;
    if (y < 70) window.scrollBy(0, -14);
    else if (y > innerHeight - 70) window.scrollBy(0, 14);
    let box;
    if (d.it.tagName === "LI") box = $("#main .q");
    else {
      let best = 1e9;
      for (const s of document.querySelectorAll("#main .stk[data-tier]")) {
        const r = s.parentElement.getBoundingClientRect(),
          dist = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
        if (dist < best) {
          best = dist;
          box = s;
        }
      }
    }
    if (!box) return;
    const kids = [...box.children].filter(
      (c) => c !== d.it && !c.classList.contains("empty"),
    );
    // compare with where books will rest, not where they are mid-slide, so they don't flicker back
    const ref =
      kids.find((c) => {
        const r = restRect(c);
        return y < r.top + r.height / 2;
      }) || null;
    if (d.it.parentElement === box && d.it.nextElementSibling === ref) return;
    shift(d, () => box.insertBefore(d.it, ref));
    if (d.it.tagName !== "LI") refreshAfterDrop(d); // live tier counts
  }
  // The floating copy glides into the book's slot, then the book shows again.
  function land(d) {
    const g = d.g,
      it = d.it;
    const done = () => {
      g.remove();
      it.classList.remove("dragging");
    };
    if (calm()) return done();
    const r = restRect(it);
    g.style.transition = "transform .18s ease";
    g.style.transform = `translate(${r.left}px,${r.top}px)`;
    g.style.width = r.width + "px";
    setTimeout(done, 190);
  }
  function refreshAfterDrop(d) {
    if (d.it.tagName === "LI") {
      const lis = [...document.querySelectorAll("#main .q > li[data-id]")];
      lis.forEach((li, i) => {
        li.querySelector(".qn").textContent = i + 1;
        li.querySelector("[data-up]").disabled = i === 0;
        li.querySelector("[data-down]").disabled = i === lis.length - 1;
      });
    } else
      for (const s of document.querySelectorAll("#main .stk[data-tier]")) {
        const n = s.parentElement.querySelector(".tl span");
        if (n) n.textContent = s.querySelectorAll(".spine").length;
      }
  }
  function endDrag(cancel) {
    const d = drag;
    drag = null;
    if (!d) return;
    clearTimeout(d.t);
    if (!d.on) return;
    document.body.classList.remove("is-drag");
    justDragged = true;
    setTimeout(() => {
      justDragged = false;
    }, 80);
    const same = () =>
      d.it.parentElement === d.p0 && d.it.nextElementSibling === d.n0;
    if (cancel && !same()) {
      shift(d, () => d.p0.insertBefore(d.it, d.n0));
      refreshAfterDrop(d);
    }
    land(d);
    if (cancel || same()) return; // back where it started: nothing to save or redraw
    bk();
    if (d.it.tagName === "LI") {
      [...d.it.parentElement.querySelectorAll("li[data-id]")].forEach(
        (li, i) => {
          byId(li.dataset.id).order = i + 1;
        },
      );
    } else {
      const box = d.it.parentElement,
        b = byId(d.it.dataset.open);
      b.tier = +box.dataset.tier;
      [...box.querySelectorAll(".spine")].forEach((s, i) => {
        byId(s.dataset.open).rank = i;
      });
    }
    changed();
    refreshAfterDrop(d);
    toast(
      d.it.tagName === "LI"
        ? "Queue reordered"
        : "Moved to " + TN[byId(d.it.dataset.open).tier],
      true,
    );
  }
  document.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || openId) return;
    const it = e.target.closest("#main .spine,#main .q li[data-id]");
    if (!it) return;
    const d = {
      it,
      x: e.clientX,
      y: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      id: e.pointerId,
      touch: e.pointerType !== "mouse",
      on: false,
    };
    if (d.touch)
      d.t = setTimeout(() => {
        if (drag === d) startDrag(d, d.lx, d.ly);
      }, 350);
    drag = d;
  });
  document.addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) {
        if (d.touch) {
          clearTimeout(d.t);
          drag = null;
        } else startDrag(d, e.clientX, e.clientY);
      } else {
        d.lx = e.clientX;
        d.ly = e.clientY;
      }
      return;
    }
    e.preventDefault();
    moveDrag(d, e.clientX, e.clientY);
  });
  document.addEventListener("pointerup", () => endDrag(false));
  document.addEventListener("pointercancel", () => endDrag(true));
  document.addEventListener(
    "touchmove",
    (e) => {
      if (drag && drag.on) e.preventDefault();
    },
    { passive: false },
  );
  document.addEventListener("contextmenu", (e) => {
    if (drag) e.preventDefault();
  });

  // Clicks
  document.addEventListener("click", (e) => {
    if (justDragged) return;
    const el = e.target.closest("button,[data-close]");
    if (!el) return;
    const d = el.dataset;
    if (d.view) {
      setView(d.view);
      window.scrollTo({ top: 0 });
    } else if (d.open) openBook(d.open);
    else if (("readyes" in d || "readno" in d) && byId(openId))
      answerRead(byId(openId), "readyes" in d);
    else if (d.quiz) startQuiz(d.quiz);
    else if ("quit" in d) {
      qz = null;
      renderMain();
      window.scrollTo({ top: 0 });
    } else if ("reveal" in d && qz) {
      qz.shown = true;
      renderMain();
      focusQuiz();
    } else if (d.grade && qz) {
      qz.grades[d.q] = +d.grade;
      if (qz.list) renderMain();
      else if (qz.i < qz.items.length - 1) {
        qz.i++;
        qz.shown = false;
        qz.typed = "";
        renderMain();
        focusQuiz();
      } else finishQuiz();
    } else if ("qfinish" in d && qz) finishQuiz();
    else if ("close" in d) closeDlg();
    else if (d.filter) {
      filter = d.filter;
      renderMain();
    } else if (d.finish) {
      const b = byId(d.finish);
      bk();
      snapStatus(b, b.listens.includes(thisMonth()) ? {} : { month: thisMonth() });
      const again = b.relisten;
      Object.assign(b, { status: "read", tier: b.tier ?? 4 });
      delete b.relisten;
      b.listens.push(thisMonth());
      syncListens(b);
      delete b.prev;
      changed();
      renderMain();
      openBook(b.id);
      toast(
        again
          ? `Finished again (×${timesListened(b)}). It keeps its spot; change the score or tier if it moved you differently this time.`
          : "Finished! Give it a score and pick its tier.",
        true,
      );
    } else if (d.start) {
      const b = byId(d.start);
      bk();
      snapStatus(b);
      startListening(b);
      changed();
      renderMain();
      toast(
        b.relisten
          ? `Listening again: ${b.title} (×${timesListened(b)}). It stays in your pyramid.`
          : `Now listening: ${b.title}`,
        true,
      );
    } else if (d.queue) {
      const b = byId(d.queue);
      bk();
      queueBook(b);
      changed();
      renderMain();
      toast("Added to the end of your queue", true);
    } else if (d.unqueue) {
      const b = byId(d.unqueue);
      bk();
      unqueue(b);
      changed();
      renderMain();
      toast(`Removed ${b.title} from Next in line`, true);
    } else if (d.revert) {
      const b = byId(d.revert);
      if (!b || !lastMove(b)) return;
      bk();
      const h = revertStatus(b);
      changed();
      renderMain();
      patchPanel(b);
      toast(`${b.title} is back in ${backName(h)}`, true);
    } else if (d.up || d.down) {
      const qu = queue(),
        i = qu.findIndex((b) => b.id === (d.up || d.down)),
        j = d.up ? i - 1 : i + 1;
      if (qu[j]) {
        qu.forEach((b, k) => (b.order = k + 1));
        [qu[i].order, qu[j].order] = [qu[j].order, qu[i].order];
        changed();
        renderMain();
      }
    } else if (d.times) {
      const b = byId(openId);
      if (!b) return;
      setTimes(b, timesListened(b) + +d.times);
      changed();
      renderLog();
      renderMain();
    } else if (d.cover) {
      stepCover(+d.cover);
    } else if ("pickcover" in d) {
      togglePicker();
    } else if (el.id === "addlisten" || d.rmlisten) {
      const b = byId(openId);
      if (!b) return;
      if (d.rmlisten) b.listens.splice(+d.rmlisten, 1);
      else {
        const m = $("#log-month").value;
        if (!m) return;
        if (b.listens.includes(m)) return toast(`${fmtM(m)} is already in the log`);
        b.listens.push(m);
      }
      syncListens(b);
      changed();
      renderLog();
      renderMain();
    } else if (el.id === "add") {
      bk();
      const id = "b" + Date.now().toString(36);
      S.books.push({
        id,
        title: "New book",
        addedAt: Date.now(),
        author: "",
        year: "",
        es: "",
        status: "later",
        tier: null,
        score: 0,
        lastRead: "",
        listens: [],
        summary: "",
        ideas: [],
        why: "",
        version: "",
        notes: "",
        order: 0,
      });
      changed();
      renderMain();
      openBook(id);
    } else if (el.id === "del") {
      if (el.dataset.sure) {
        bk();
        const t = byId(openId).title;
        S.books = S.books.filter((b) => b.id !== openId);
        openId = null;
        $("#dlg").innerHTML = "";
        changed();
        renderMain();
        toast(`Deleted ${t}`, true);
      } else {
        el.dataset.sure = 1;
        el.textContent = "Tap again to delete";
      }
    } else if (el.id === "undo") {
      if (undoSnap) {
        S = JSON.parse(undoSnap);
        migrate();
        qz = null;
        undoSnap = null;
        openId = null;
        $("#dlg").innerHTML = "";
        changed();
        renderMain();
        $("#toast").hidden = true;
      }
    } else if (el.id === "copy") {
      const txt = JSON.stringify(S);
      navigator.clipboard
        .writeText(txt)
        .then(() => toast("Backup copied. Paste it somewhere safe."))
        .catch(() => {
          const i = $("#imp");
          i.value = txt;
          i.closest("details").open = true;
          i.select();
          toast("Select and copy the text below");
        });
    } else if (el.id === "load") {
      loadBackup($("#imp").value);
    }
  });

  // Form inputs
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.classList.contains("qa") && qz) {
      qz.typed = t.value;
      return;
    }
    if (t.id === "q") {
      q = t.value;
      renderList();
      return;
    }
    if (t.id === "sort") {
      sort = t.value;
      renderList();
      return;
    }
    if (t.id === "addq") {
      const v = t.value;
      if (!v) return;
      bk();
      if (v === "new") {
        const id = "b" + Date.now().toString(36);
        S.books.push({
          id,
          title: "New book",
        addedAt: Date.now(),
          author: "",
          year: "",
          es: "",
          status: "next",
          tier: null,
          score: 0,
          lastRead: "",
          listens: [],
          summary: "",
          ideas: [],
          why: "",
          version: "",
          notes: "",
          order: maxOrder() + 1,
        });
        changed();
        renderMain();
        openBook(id);
      } else {
        const b = byId(v);
        queueBook(b);
        changed();
        renderMain();
        toast(`Added ${b.title} to Next in line`, true);
      }
      return;
    }
    if (!openId || !t.id.startsWith("f-")) return;
    const b = byId(openId),
      k = t.id.slice(2);
    if (k === "score") {
      b.score = +t.value;
      b.scoredAt = Date.now();
      $("#dd").textContent = datesHtml(b);
      $("#so").textContent = b.score ? fmtS(b.score) + " / 10" : "Not rated";
    } else if (k === "tier") {
      // A book outside the pyramid: ask first, so a tier never sits on a book the pyramid hides
      if (!inPyr(b)) return askRead(b, +t.value);
      b.tier = +t.value;
    }
    else if (k === "cover") {
      const u = t.value.trim();
      if (!u) {
        // "" (not deleted): look it up again, and a sync must not bring back the cleared link
        b.cover = "";
        b.coverFor = "";
      } else if (C && C.okUrl(u)) {
        b.cover = u;
        b.coverFor = "own";
      } else return;
      showCover(b);
      if (pick && pick.id === b.id) {
        pick.i = pick.list.indexOf(b.cover);
        renderPick();
      }
    }
    else if (k === "ideas")
      b.ideas = t.value
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
    else if (k === "status") {
      snapStatus(b);
      if (t.value === "listening") startListening(b);
      else {
        b.status = t.value;
        delete b.relisten;
      }
      if (b.status === "read" && b.tier == null) b.tier = 4;
      if (b.status === "next") b.order = maxOrder() + 1;
      refreshTier(b);
      $("#rev").innerHTML = revertHtml(b);
    } else {
      b[k] = t.value;
      if (k === "title") $("#dt").textContent = t.value;
      if (k === "author" || k === "year")
        $("#da").textContent = b.author + (b.year ? " · " + b.year : "");
    }
    changed();
    // Typing in a text field (notes, version, summary, title...) must not redraw the page behind
    // the panel on every key: that rebuilt every cover and made the background blink.
    // The page is redrawn when the panel closes (closeDlg), so text edits still show up there.
    if (t.tagName === "SELECT" || t.type === "range") renderMain();
  });

  // A score given to a book outside the pyramid (once the slider is let go): ask if it was read.
  // The score is kept either way.
  document.addEventListener("change", (e) => {
    if (e.target.id !== "f-score" || !openId) return;
    const b = byId(openId);
    if (b && b.score && !inPyr(b) && !askNo && !$("#ask").innerHTML) askRead(b, null);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDlg();
    // Quiz shortcuts: Ctrl/Cmd+Enter shows the answer, 1/2/3 grade it
    if (!qz || qz.done || qz.list || openId || view !== "test") return;
    if (!qz.shown && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      $("#main [data-reveal]")?.click();
    } else if (qz.shown && ["1", "2", "3"].includes(e.key)) {
      $(`#main [data-grade="${+e.key - 1}"]`)?.click();
    }
  });
  window.addEventListener("hashchange", () => setView(location.hash.slice(1)));

  let v0 = location.hash.slice(1);
  if (!v0) {
    try {
      v0 = localStorage.getItem("shelf-view") || "";
    } catch (e) {}
  }
  setView(v0);
  if (!window.ShelfSync) sv("Saved in this browser");
  fillCovers();
  addEventListener("online", fillCovers);

  // Cloud sync (sync.js): it reads the shelf, and swaps in the merged shelf from other devices.
  window.ShelfSync?.start({
    get: () => S,
    load: loadBackup,
    replace(n) {
      S = n;
      migrate();
      if (qz && !qz.done && !byId(qz.id)) qz = null;
      if (openId && !byId(openId)) {
        openId = null;
        $("#dlg").innerHTML = "";
      }
      store();
      setTimeout(fillCovers, 0); // books that came from another device may still need a cover
      if (openId) return; // don't redraw under an open book panel; the next change will
      if (!(qz && !qz.done)) renderMain();
    },
  });
})();
