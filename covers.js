// Book covers.
// Each book can carry b.cover (an image link) and b.coverFor (what that link was found for):
//  - coverFor === "own": you pasted the link yourself; it is never replaced automatically.
//  - coverFor === key(b) ("title|author"): it was looked up for this title and author.
//    b.cover is "" when nothing was found. b.coverAt says when, and b.coverPart is true when one
//    service didn't answer (Google Books often refuses requests over its daily limit). An empty
//    result is looked up again after a week, or after a day when it was partial.
//  - b.coverSkip lists links that turned out broken or blank, so they are not picked again.
//  - anything else (missing, or an older title/author): the cover still has to be looked up.
// Covers are links to the images, not copies. Open Library is asked first (search by title and
// author, then the cover by its id, which Open Library does not rate-limit); Google Books is the
// backup.
(() => {
  const norm = (s) =>
    String(s ?? "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const key = (b) => norm(b.title) + "|" + norm(b.author);
  const lookable = (b) => !!norm(b.title) && b.title !== "New book";
  const DAY = 864e5;
  const stale = (b) => !b.cover && Date.now() - (b.coverAt || 0) > (b.coverPart ? 1 : 7) * DAY;
  const needs = (b) => lookable(b) && b.coverFor !== "own" && (b.coverFor !== key(b) || stale(b));
  const surname = (a) => norm(a).split(" ").pop() || "";
  // A hit from a looser search only counts when one of its authors shares the book's surname, so a
  // title-only search can't pick another author's book with the same title.
  const byAuthor = (b, names) => {
    const s = surname(b.author);
    return !s || (names || []).some((n) => norm(n).split(" ").includes(s));
  };
  // Searches from strict to loose: title + author, then title + surname as free text (catches
  // "Stephen Covey" vs "Stephen R. Covey"), then the Spanish title.
  const tries = (b) => {
    const t = [{ title: b.title, author: b.author }];
    if (norm(b.author)) t.push({ q: b.title + " " + surname(b.author) });
    const es = String(b.es || "").replace(/\(.*?\)/g, "").trim();
    if (es && norm(es) !== norm(b.title)) t.push({ q: es + (norm(b.author) ? " " + surname(b.author) : "") });
    return t;
  };
  // Only plain web links (or a pasted data:image) are used as a cover
  const okUrl = (u) => /^(https?:\/\/|data:image\/)/i.test(String(u || "").trim());

  async function json(url, signal) {
    const r = await fetch(url, { signal });
    if (!r.ok) throw new Error(r.status + " " + url);
    return r.json();
  }

  const gUrl = (u) =>
    String(u)
      .replace(/^http:/, "https:")
      .replace(/&edge=curl/, "");

  async function openLibrary(b, t, skip, signal) {
    const p = new URLSearchParams({ fields: "cover_i,author_name", limit: "10" });
    if (t.q) p.set("q", t.q);
    else {
      p.set("title", t.title);
      if (norm(t.author)) p.set("author", t.author);
    }
    const d = await json("https://openlibrary.org/search.json?" + p, signal);
    for (const x of d.docs || []) {
      const u = x.cover_i > 0 ? `https://covers.openlibrary.org/b/id/${x.cover_i}-M.jpg` : "";
      if (u && !skip.includes(u) && (!t.q || byAuthor(b, x.author_name))) return u;
    }
    return "";
  }

  async function googleBooks(b, t, skip, signal) {
    const q = t.q || `intitle:${t.title}` + (norm(t.author) ? ` inauthor:${t.author}` : "");
    const p = new URLSearchParams({ q, maxResults: "10", printType: "books", fields: "items(volumeInfo(authors,imageLinks))" });
    const d = await json("https://www.googleapis.com/books/v1/volumes?" + p, signal);
    for (const x of d.items || []) {
      const v = x.volumeInfo || {},
        l = v.imageLinks;
      const u = l && (l.thumbnail || l.smallThumbnail) ? gUrl(l.thumbnail || l.smallThumbnail) : "";
      if (u && !skip.includes(u) && (!t.q || byAuthor(b, v.authors))) return u;
    }
    return "";
  }

  // Resolves to { url, partial }: url is "" when no search found a cover, and partial is true when
  // a service failed to answer for at least one search. Throws only when every search failed
  // (offline, blocked...), so the caller can try again soon instead of remembering "no cover".
  async function find(b, signal) {
    const skip = b.coverSkip || [];
    let failed = 0,
      asked = 0;
    for (const t of tries(b)) {
      for (const src of [openLibrary, googleBooks]) {
        asked++;
        try {
          const u = await src(b, t, skip, signal);
          if (u) return { url: u, partial: failed > 0 };
        } catch (e) {
          if (signal && signal.aborted) throw e;
          failed++;
        }
      }
    }
    if (failed === asked) throw new Error("cover lookup failed");
    return { url: "", partial: failed > 0 };
  }

  // Several cover options for the cover picker in the book panel (up to "max" links, current
  // cover first). Open Library gives one cover per edition of the best-matching work, plus the
  // covers of the other search hits; Google Books adds its thumbnails. Throws only when every
  // service failed to answer.
  async function options(b, signal, max = 12) {
    const out = [],
      skip = b.coverSkip || [],
      add = (u) => u && okUrl(u) && !skip.includes(u) && !out.includes(u) && out.length < max && out.push(u);
    add(b.cover);
    let failed = 0;
    try {
      const p = new URLSearchParams({ title: b.title, fields: "key,cover_i", limit: "5" });
      if (norm(b.author)) p.set("author", b.author);
      const d = await json("https://openlibrary.org/search.json?" + p, signal);
      const docs = d.docs || [];
      const ol = (id) => `https://covers.openlibrary.org/b/id/${id}-M.jpg`;
      docs.forEach((x) => x.cover_i > 0 && add(ol(x.cover_i)));
      const work = docs.find((x) => x.key);
      if (work) {
        try {
          const e = await json(`https://openlibrary.org${work.key}/editions.json?limit=50`, signal);
          (e.entries || []).forEach((x) => (x.covers || []).forEach((id) => id > 0 && add(ol(id))));
        } catch (err) {
          if (signal && signal.aborted) throw err;
        }
      }
    } catch (err) {
      if (signal && signal.aborted) throw err;
      failed++;
    }
    try {
      const q = `intitle:${b.title}` + (norm(b.author) ? ` inauthor:${b.author}` : "");
      const p = new URLSearchParams({ q, maxResults: "10", printType: "books", fields: "items(volumeInfo/imageLinks)" });
      const d = await json("https://www.googleapis.com/books/v1/volumes?" + p, signal);
      (d.items || []).forEach((x) => {
        const l = (x.volumeInfo || {}).imageLinks;
        const u = l && (l.thumbnail || l.smallThumbnail);
        if (u) add(String(u).replace(/^http:/, "https:").replace(/&edge=curl/, ""));
      });
    } catch (err) {
      if (signal && signal.aborted) throw err;
      failed++;
    }
    if (failed === 2 && out.length < 2) throw new Error("cover lookup failed");
    return out;
  }

  // After a sync picks the newer shelf, keep covers that only the other copy has looked up,
  // so a cover found on one device is not dropped because another device saved later.
  function keepCovers(out, other) {
    const byId = new Map((other.books || []).map((b) => [b.id, b]));
    let n = 0;
    for (const b of out.books || []) {
      const o = byId.get(b.id);
      if (!o || !needs(b) || o.coverFor == null || needs(o)) continue;
      if (o.coverFor === key(b) || (o.coverFor === "own" && b.coverFor == null)) {
        b.cover = o.cover;
        b.coverFor = o.coverFor;
        for (const f of ["coverAt", "coverPart"]) o[f] == null ? delete b[f] : (b[f] = o[f]);
        const sk = [...new Set([...(b.coverSkip || []), ...(o.coverSkip || [])])].slice(-20);
        if (sk.length) b.coverSkip = sk;
        n++;
      }
    }
    return n;
  }

  window.ShelfCovers = { key, needs, okUrl, find, options, keepCovers };
})();
