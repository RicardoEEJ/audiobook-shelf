// Book covers.
// Each book can carry b.cover (an image link) and b.coverFor (what that link was found for):
//  - coverFor === "own": you pasted the link yourself; it is never replaced automatically.
//  - coverFor === key(b) ("title|author"): it was looked up for this title and author.
//    b.cover is "" when nothing was found, so the lookup is not repeated on every visit.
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
  const needs = (b) => lookable(b) && b.coverFor !== "own" && b.coverFor !== key(b);
  // Only plain web links (or a pasted data:image) are used as a cover
  const okUrl = (u) => /^(https?:\/\/|data:image\/)/i.test(String(u || "").trim());

  async function json(url, signal) {
    const r = await fetch(url, { signal });
    if (!r.ok) throw new Error(r.status + " " + url);
    return r.json();
  }

  async function openLibrary(b, signal) {
    const p = new URLSearchParams({ title: b.title, fields: "cover_i", limit: "5" });
    if (norm(b.author)) p.set("author", b.author);
    const d = await json("https://openlibrary.org/search.json?" + p, signal);
    const hit = (d.docs || []).find((x) => x.cover_i > 0);
    return hit ? `https://covers.openlibrary.org/b/id/${hit.cover_i}-M.jpg` : "";
  }

  async function googleBooks(b, signal) {
    const q = `intitle:${b.title}` + (norm(b.author) ? ` inauthor:${b.author}` : "");
    const p = new URLSearchParams({ q, maxResults: "5", printType: "books", fields: "items(volumeInfo/imageLinks)" });
    const d = await json("https://www.googleapis.com/books/v1/volumes?" + p, signal);
    const hit = (d.items || []).map((x) => (x.volumeInfo || {}).imageLinks).find((l) => l && (l.thumbnail || l.smallThumbnail));
    if (!hit) return "";
    return String(hit.thumbnail || hit.smallThumbnail)
      .replace(/^http:/, "https:")
      .replace(/&edge=curl/, "");
  }

  // Resolves to a link ("" when neither service has a cover). Throws only when both services
  // failed to answer (offline, blocked...), so the caller can try again later instead of
  // remembering "no cover".
  async function find(b, signal) {
    let failed = 0;
    for (const src of [openLibrary, googleBooks]) {
      try {
        const u = await src(b, signal);
        if (u) return u;
      } catch (e) {
        if (signal && signal.aborted) throw e;
        failed++;
      }
    }
    if (failed === 2) throw new Error("cover lookup failed");
    return "";
  }

  // Several cover options for the cover picker in the book panel (up to "max" links, current
  // cover first). Open Library gives one cover per edition of the best-matching work, plus the
  // covers of the other search hits; Google Books adds its thumbnails. Throws only when every
  // service failed to answer.
  async function options(b, signal, max = 12) {
    const out = [],
      add = (u) => u && okUrl(u) && !out.includes(u) && out.length < max && out.push(u);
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
      if (!o || !needs(b) || o.coverFor == null) continue;
      if (o.coverFor === key(b) || (o.coverFor === "own" && b.coverFor == null)) {
        b.cover = o.cover;
        b.coverFor = o.coverFor;
        n++;
      }
    }
    return n;
  }

  window.ShelfCovers = { key, needs, okUrl, find, options, keepCovers };
})();
