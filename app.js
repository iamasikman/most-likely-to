"use strict";
{
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rid = (n, abc = "abcdefghijkmnpqrstuvwxyz23456789") =>
  [...crypto.getRandomValues(new Uint32Array(n))].map(x => abc[x % abc.length]).join("");
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const CROWNS = ["#ff6b9a", "#ffa02e", "#ffd93b", "#35c9b4", "#a583f0", "#ff5a45", "#6cb8ff", "#b5dc4b"];

const mem = {}; // stands in when the browser refuses localStorage
const local = {
  get(k) { try { return localStorage.getItem("mlt-" + k) ?? mem[k] ?? null; } catch (e) { return mem[k] ?? null; } },
  set(k, v) { mem[k] = v; try { localStorage.setItem("mlt-" + k, v); } catch (e) { /* kept in mem */ } },
  del(k) { delete mem[k]; try { localStorage.removeItem("mlt-" + k); } catch (e) { /* nothing stored */ } },
};
const device = local.get("device") || rid(16);
local.set("device", device);

let store = null;
let role = "home";      // home | host | voter
let demo = false;
let host = null;        // the host's own record: questions, results, settings
let me = null;          // the voter's player id
let photoDraft = null;
let autoTimer = null;

// ---------- shared pieces ----------

const players = () => store.data.players || {};
const claims = () => store.data.claims || {};
const pub = () => store.data.pub || { phase: "lobby" };
const votesNow = () => (store.data.votes || {})[pub().qid] || {};
const voters = () => Object.keys(claims()).filter(p => players()[p]);
const validVotes = () => Object.entries(votesNow()).filter(([v, t]) => claims()[v] && players()[v] && players()[t]);
const byName = () => Object.entries(players()).sort((a, b) => a[1].n.localeCompare(b[1].n));
const name = p => esc(players()[p]?.n || "Someone");
const nameList = ps => ps.map(name).join(ps.length > 2 ? ", " : " and ");

function hat(p) {
  const c = CROWNS[(players()[p]?.c || 0) % CROWNS.length];
  return `<svg class="hat" viewBox="0 0 100 50" aria-hidden="true"><path fill="${c}" d="M6 48 2 10l17 17L31 3l19 21L69 3l12 24 17-17-4 38Q50 38 6 48Z"/><path fill="#0002" d="M6 48l-1-9q45-10 90 0l-1 9Q50 38 6 48Z"/></svg>`;
}
function face(p, crowned) {
  const pl = players()[p] || {};
  const ok = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(pl.p || "");
  const inner = ok ? `<img src="${pl.p}" alt="">` : `<b>${esc((pl.n || "?").slice(0, 1).toUpperCase())}</b>`;
  return `<span class="face${crowned ? " crowned" : ""}" style="--c:${CROWNS[(pl.c || 0) % CROWNS.length]}">${crowned ? hat(p) : ""}<span class="disc">${inner}</span></span>`;
}

// Draws a screen once, then only replaces the named parts whose HTML has changed.
let screenKey = "", partHtml = {};
function draw(key, shell, parts = {}) {
  if (key !== screenKey) {
    screenKey = key; partHtml = {};
    document.querySelectorAll(".confetti").forEach(c => c.remove());
    $("#app").innerHTML = shell;
    scrollTo(0, 0);
  }
  for (const [id, html] of Object.entries(parts)) {
    if (partHtml[id] === html) continue;
    partHtml[id] = html;
    const el = $("#" + id);
    if (el) el.innerHTML = html;
  }
  fitTv();
}
// Long questions and big families shrink the TV layout until it clears the buttons.
function fitTv() {
  const tv = $(".tv");
  if (!tv) return;
  const room = parseFloat(getComputedStyle(tv).paddingBottom);
  for (let k = 1; k > 0.4; k -= 0.05) {
    tv.style.setProperty("--k", k);
    const floor = tv.getBoundingClientRect().bottom - room + 2;
    if (![...tv.querySelectorAll(":scope > :not(.bar)")].some(el => el.getBoundingClientRect().bottom > floor || el.scrollHeight > el.clientHeight + 4)) break;
  }
}
addEventListener("resize", fitTv);
document.fonts?.ready.then(fitTv);
let toastTimer;
function toast(t) {
  $("#toast").textContent = t; $("#toast").className = "on";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("#toast").className = ""; }, 3200);
}
const failed = () => toast("That didn't save. Check the connection and try again.");
const openSheet = html => { $("#sheet").innerHTML = `<div class="panel" role="dialog" aria-modal="true">${html}</div>`; $("#sheet").className = "on"; };
const closeSheet = () => { $("#sheet").className = ""; $("#sheet").innerHTML = ""; sheetName = ""; };
let sheetName = "";

async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const s = Math.min(img.naturalWidth, img.naturalHeight), out = 220;
    const cv = document.createElement("canvas");
    cv.width = cv.height = out;
    // Faces sit in the upper half of most portraits, so crop nearer the top.
    cv.getContext("2d").drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) * 0.35, s, s, 0, 0, out, out);
    return cv.toDataURL("image/jpeg", 0.8);
  } finally { URL.revokeObjectURL(url); }
}

const joinLink = () => location.href.split("#")[0].replace(/index\.html$/, "") + "#" + store.code;
function qr(text) {
  const q = qrcode(0, "M");
  q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
}

// ---------- host: running the game ----------

function newHost() {
  const mk = (t, c, off) => ({ id: rid(6), t, c, ...(off && { off: true }) });
  const picks = PICKS.map(t => mk(t.replace(/^\*/, ""), t[0] === "*" ? 1 : 0));
  const all = [...FAMILY.map(t => mk(t, 0, true)), ...CHEEKY.map(t => mk(t, 1, true))];
  for (let i = all.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [all[i], all[j]] = [all[j], all[i]]; }
  return { at: 0, qs: [...picks, ...all], cheeky: true, mode: "auto", used: [], results: [], round: 0 };
}
function saveHost() {
  host.at = Date.now();
  const text = JSON.stringify(host);
  if (!demo) { local.set("host-" + store.code, text); store.saveHost(text); }
}
const remaining = () => host.qs.filter(q => !q.off && !host.used.includes(q.id) && (host.cheeky || !q.c));

function nextQuestion() {
  const q = remaining()[0];
  if (!q) return toast("No questions left. Add more from the menu, or finish the game.");
  if (byName().length < 2) return toast("You need at least two names first.");
  host.used.push(q.id); host.round++;
  saveHost();
  store.put("pub", { phase: "vote", qid: "r" + host.round + rid(3), n: host.results.length + 1, t: q.t }).catch(failed);
}
function skipQuestion() {
  if (!remaining().length) return toast("That's the last question.");
  nextQuestion();
}
function reveal() {
  clearTimeout(autoTimer); autoTimer = null;
  const p = pub();
  if (p.phase !== "vote") return;
  const votes = Object.fromEntries(validVotes());
  const tally = {};
  Object.values(votes).forEach(t => { tally[t] = (tally[t] || 0) + 1; });
  const top = Math.max(0, ...Object.values(tally));
  if (!top) return toast("Nobody has voted yet.");
  const win = Object.keys(tally).filter(k => tally[k] === top);
  host.results.push({ qid: p.qid, t: p.t, votes, tally, win });
  saveHost();
  store.put("pub", { ...p, phase: "reveal", tally, win }).catch(failed);
}
function reopen() {
  const p = pub();
  host.results = host.results.filter(r => r.qid !== p.qid);
  saveHost();
  autoHold = p.qid;
  store.put("pub", { phase: "vote", qid: p.qid, n: p.n, t: p.t }).catch(failed);
}
let autoHold = null; // a reopened question waits for the host's tap
function watchAuto() {
  const p = pub(), all = voters().length;
  const ready = p.phase === "vote" && host.mode !== "tap" && p.qid !== autoHold && all >= 2 && validVotes().length >= all;
  if (ready && !autoTimer) autoTimer = setTimeout(reveal, 1800);
  if (!ready && autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
}

function awards() {
  const wins = {}, best = {}, crowd = {}, self = {};
  host.results.forEach(r => {
    const total = Object.keys(r.votes).length;
    r.win.forEach(w => { wins[w] = (wins[w] || 0) + 1; });
    Object.entries(r.tally).forEach(([p, n]) => {
      if (!best[p] || n / total > best[p].share) best[p] = { share: n / total, t: r.t };
    });
    Object.entries(r.votes).forEach(([v, t]) => {
      if (r.win.includes(t)) crowd[v] = (crowd[v] || 0) + 1;
      if (v === t) self[v] = (self[v] || 0) + 1;
    });
  });
  const leaders = o => {
    const live = Object.entries(o).filter(([p]) => players()[p]);
    const n = Math.max(0, ...live.map(x => x[1]));
    return { n, who: live.filter(x => x[1] === n).map(x => x[0]) };
  };
  const titles = {};
  Object.entries(best).forEach(([p, b]) => { if (players()[p]) titles[p] = b.t; });
  return { champ: leaders(wins), crowd: leaders(crowd), self: leaders(self), titles };
}
function finish() {
  if (!host.results.length) return toast("Play at least one question first.");
  const a = awards();
  store.put("pub", { phase: "awards", step: 0, ...a }).catch(failed);
  closeSheet();
}
function playAgain() {
  host.results = [];
  if (!remaining().length) host.used = [];
  saveHost();
  store.put("votes", null).catch(failed);
  store.put("pub", { phase: "lobby" }).catch(failed);
}

// ---------- host: what the TV shows ----------

const CNT = `<span id="cnt" class="cnt"></span>`;
const offlinePill = () => store.status === "live" ? "" : `<div class="offline">Reconnecting…</div>`;
const bar = (left, main, mid = "") => `<nav class="bar"><button class="ghost" data-a="menu">Menu</button><span class="grow">${mid}</span>${left}${main}</nav>`;

function columns(tally, win) {
  const ps = byName().map(x => x[0]);
  const top = Math.max(1, ...Object.values(tally));
  return ps.map(p => {
    const n = tally[p] || 0, w = win.includes(p);
    return `<div class="col${w ? " win" : ""}${n ? "" : " zero"}"><div class="track"><i>${n || ""}</i><div class="pole" style="height:${n / top * 100}%"></div></div>${face(p, w)}<span class="nm">${name(p)}</span></div>`;
  }).join("");
}

function hostView() {
  const p = pub();
  watchAuto();
  if (sheetName === "people") peopleSheet(true);
  if (p.phase === "lobby") {
    const inn = voters();
    draw("h-lobby", `<main class="tv lobby"><section class="scan"><div id="qr"></div><p id="link"></p></section>
      <section class="room"><h1>Who's most likely to</h1><p id="count" class="lead"></p><div id="who" class="who"></div></section>
      ${bar(`<button class="ghost" data-a="share">Share link</button>`, `<button class="go" data-a="next">Start</button>`)}<div id="off"></div></main>`, {
      qr: demo ? `<div class="noqr">The QR code to join appears here in the real game</div>` : qr(joinLink()),
      link: demo ? "Practice game" : esc(joinLink().replace(/^https?:\/\//, "")),
      count: inn.length ? `${plural(inn.length, "player")} in` : "Scan the code to join",
      who: byName().map(([id]) => `<div class="p${claims()[id] ? "" : " out"}">${face(id, !!claims()[id])}<span class="nm">${name(id)}</span></div>`).join(""),
      off: offlinePill(),
    });
  } else if (p.phase === "vote") {
    const done = validVotes(), all = voters();
    const liveBars = host.mode === "live";
    const tally = {};
    done.forEach(([, t]) => { tally[t] = (tally[t] || 0) + 1; });
    const parts = {
      n: `Question ${p.n}`,
      cnt: `${done.length} of ${all.length} voted`,
      off: offlinePill(),
    };
    if (liveBars) {
      const key = "h-live-" + p.qid;
      draw(key, `<main class="tv vote res"><header><p id="n"></p><h2><span>Who's most likely to</span> ${esc(p.t)}?</h2></header>
        <div id="cols" class="cols">${columns(tally, [])}</div>
        ${bar(`<button class="ghost" data-a="skip">Skip</button>`, `<button class="go" data-a="reveal">Reveal</button>`, CNT)}<div id="off"></div></main>`, parts);
      const sig = byName().map(x => x[0] + x[1].n).join();
      const cols = $("#cols");
      if (cols.dataset.sig && cols.dataset.sig !== sig) cols.innerHTML = columns(tally, []);
      cols.dataset.sig = sig;
      const top = Math.max(1, ...Object.values(tally));
      byName().forEach(([id], i) => {
        const c = cols.children[i], n = tally[id] || 0;
        c.classList.toggle("zero", !n);
        $(".pole", c).style.height = n / top * 100 + "%";
        $("i", c).textContent = n || "";
      });
    } else {
      draw("h-vote-" + p.qid, `<main class="tv vote"><header><p id="n"></p><h2 class="huge${p.t.length > 38 ? " long" : ""}"><span>Who's most likely to</span> ${esc(p.t)}?</h2></header>
        <div id="who" class="who"></div>
        ${bar(`<button class="ghost" data-a="skip">Skip</button>`, `<button class="go" data-a="reveal">Reveal</button>`, CNT)}<div id="off"></div></main>`, {
        ...parts,
        who: all.map(id => { const v = done.some(d => d[0] === id); return `<div class="p${v ? "" : " out"}">${face(id, v)}<span class="nm">${name(id)}</span></div>`; }).join(""),
      });
    }
  } else if (p.phase === "reveal") {
    const win = (p.win || []).filter(w => players()[w]), tally = p.tally || {};
    const fresh = screenKey !== "h-rev-" + p.qid;
    draw("h-rev-" + p.qid, `<main class="tv res drop"><header><p id="n"></p><h2><span>Who's most likely to</span> ${esc(p.t)}?</h2></header>
      <div id="cols" class="cols"></div>
      ${bar(`<button class="ghost" data-a="finish">Finish</button>`, `<button class="go" data-a="next">Next question</button>`, CNT)}<div id="off"></div></main>`, {
      n: `Question ${p.n}`,
      cols: columns(tally, win),
      cnt: win.length > 1 ? `It's a tie: ${nameList(win)}` : `${nameList(win)}, with ${plural(tally[win[0]] || 0, "vote")}`,
      off: offlinePill(),
    });
    if (fresh) confetti(1500);
  } else if (p.phase === "awards") awardsView(p);
}

function awardsView(p) {
  const who = x => (x?.who || []).filter(id => players()[id]);
  const step = p.step || 0;
  const big = ps => `<div class="who big">${ps.slice(0, 5).map(id => `<div class="p">${face(id, true)}<span class="nm">${name(id)}</span></div>`).join("")}</div>`;
  const next = bar(step ? `<button class="ghost" data-a="back">Back</button>` : "", step < 2 ? `<button class="go" data-a="step">Next</button>` : `<button class="go" data-a="again">Play again</button>`);
  if (step === 0) {
    const w = who(p.champ), fresh = screenKey !== "h-aw0";
    draw("h-aw0", `<main class="tv award"><h1>${w.length > 1 ? "Joint champions" : "Tonight's champion"}</h1>${big(w)}<p class="lead">Won ${plural(p.champ.n, "question")}</p>${next}</main>`);
    if (fresh) confetti(3000);
  } else if (step === 1) {
    const c = who(p.crowd), s = who(p.self);
    draw("h-aw1", `<main class="tv award two"><section><h2>Knows this family best</h2>${big(c)}<p>${c.length ? `Picked the winner ${plural(p.crowd.n, "time")}` : "Nobody this time"}</p></section>
      <section><h2>Voted for themselves most</h2>${s.length ? big(s) : ""}<p>${s.length ? `Owned up ${plural(p.self.n, "time")}` : "Not one person owned up"}</p></section>${next}</main>`);
  } else {
    const t = Object.entries(p.titles || {}).filter(([id]) => players()[id]);
    draw("h-aw2", `<main class="tv award all"><h2>Most likely to…</h2><div class="titles${t.length > 9 ? " many" : ""}">${t.map(([id, q]) => `<div>${face(id, true)}<p><b>${name(id)}</b>${esc(q)}</p></div>`).join("")}</div>${next}</main>`);
  }
}

function confetti(ms) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const cv = document.createElement("canvas");
  cv.className = "confetti";
  document.body.append(cv);
  const W = cv.width = innerWidth, H = cv.height = innerHeight, g = cv.getContext("2d");
  const bits = Array.from({ length: 110 }, () => ({ x: Math.random() * W, y: -Math.random() * H * 0.8, v: H * (0.35 + Math.random() * 0.4), s: 5 + Math.random() * 8, r: Math.random() * 6, c: CROWNS[Math.floor(Math.random() * CROWNS.length)] }));
  const t0 = performance.now(); let last = t0;
  (function tick(t) {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    g.clearRect(0, 0, W, H);
    bits.forEach(b => {
      b.y += b.v * dt; b.r += dt * 4;
      if (b.y > H && t - t0 < ms) b.y = -10;
      g.save(); g.translate(b.x + Math.sin(b.r) * 12, b.y); g.rotate(b.r); g.fillStyle = b.c; g.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2); g.restore();
    });
    if (t - t0 < ms + 3500 && bits.some(b => b.y < H + 20)) requestAnimationFrame(tick); else cv.remove();
  })(t0);
}

// ---------- host: menu sheets ----------

function menuSheet() {
  sheetName = "menu";
  const p = pub();
  openSheet(`<header><h2>Menu</h2><button class="ghost" data-a="close">Close</button></header>
    <button class="row" data-a="questions">Questions<small>${remaining().length} left to play</small></button>
    <button class="row" data-a="people">People<small>${plural(byName().length, "name")}</small></button>
    ${p.phase === "lobby" || demo ? "" : `<button class="row" data-a="code">Show the join code</button>`}
    <fieldset><legend>Show the votes</legend>
      ${[["auto", "When everyone has voted"], ["tap", "Only when I tap Reveal"], ["live", "Live, as they come in"]].map(([v, t]) => `<label><input type="radio" name="mode" value="${v}" ${host.mode === v ? "checked" : ""}>${t}</label>`).join("")}
    </fieldset>
    ${p.phase === "reveal" ? `<button class="row" data-a="reopen">Reopen voting on this question</button>` : ""}
    ${p.phase === "vote" || p.phase === "reveal" ? `<button class="row" data-a="finish">Finish and show awards</button>` : ""}
    ${demo ? (DB_URL ? `<button class="row" data-a="leave">Leave the practice game</button>` : "") : `<button class="row danger" data-a="delete">Delete this game, names and photos</button>`}`);
}
function questionsSheet() {
  sheetName = "questions";
  openSheet(`<header><h2>Questions</h2><button class="ghost" data-a="close">Done</button></header>
    <p class="hint">Look at these before you mirror to the TV. They play from the top down. Untick any you don't want.</p>
    <label class="tog"><input type="checkbox" id="cheeky" ${host.cheeky ? "checked" : ""}>Include the cheeky ones</label>
    <form id="addq"><label for="newq">Who's most likely to…</label><div class="inline"><input id="newq" maxlength="90" placeholder="add your own" autocomplete="off"><button class="go">Add</button></div></form>
    <div class="list">${host.qs.map(q => `<div class="q${host.used.includes(q.id) ? " used" : ""}${q.c && !host.cheeky ? " used" : ""}" data-id="${q.id}">
      <input type="checkbox" data-qon ${q.off ? "" : "checked"} aria-label="Use this question"><textarea data-qt rows="1" maxlength="90" aria-label="Question">${esc(q.t)}</textarea>${q.c ? "<em>cheeky</em>" : ""}<button class="ghost" data-a="top" aria-label="Move to top">Top</button></div>`).join("")}</div>`);
  document.querySelectorAll("#sheet textarea").forEach(fit);
}
const fit = t => { t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; };
function peopleSheet(refresh) {
  const list = byName().map(([id, p]) => `<div class="person" data-id="${esc(id)}">
      <label class="pic">${face(id)}<input type="file" accept="image/*" data-pic aria-label="Photo of ${esc(p.n)}"></label>
      <input data-pn value="${esc(p.n)}" maxlength="14" aria-label="Name">
      <small>${claims()[id] ? "joined" : "no phone"}</small>
      <button class="ghost" data-a="remove">Remove</button></div>`).join("") || `<p class="hint">Nobody yet.</p>`;
  if (refresh) {
    const el = $("#plist");
    if (el && el.dataset.h !== list && !el.contains(document.activeElement)) { el.innerHTML = list; el.dataset.h = list; }
    return;
  }
  sheetName = "people";
  openSheet(`<header><h2>People</h2><button class="ghost" data-a="close">Done</button></header>
    <p class="hint">Everyone adds themselves when they scan the code. Add a name here for anyone who can be voted for but has no phone, or to set names up early. Tap a face to add a photo.</p>
    <form id="addp"><label for="newp">Name</label><div class="inline"><input id="newp" maxlength="14" autocomplete="off"><button class="go">Add</button></div></form>
    <div id="plist" class="list"></div>`);
  $("#plist").innerHTML = list; $("#plist").dataset.h = list;
}
function confirmSheet(text, action, label) {
  sheetName = "confirm";
  openSheet(`<h2>${esc(text)}</h2><div class="inline"><button class="ghost" data-a="close">Cancel</button><button class="go danger" data-a="${action}">${esc(label)}</button></div>`);
}
const nextColour = () => {
  const n = CROWNS.map((_, i) => Object.values(players()).filter(p => p.c === i).length);
  const free = n.flatMap((x, i) => x === Math.min(...n) ? [i] : []);
  return free[Math.floor(Math.random() * free.length)];
};

// ---------- voter ----------

function voterView() {
  if (store.status === "missing") {
    return draw("v-gone", `<main class="phone mid"><h1>No game here</h1><p>This link has ended or the code is wrong. Ask the host for the latest one.</p><button class="go" data-a="home">Type a code</button></main>`);
  }
  if (!store.data.created) return draw("v-wait", `<main class="phone mid"><h1>Finding the game…</h1></main>`);
  if (me && (!players()[me] || claims()[me] !== device)) { me = null; local.del("me-" + store.code); }
  if (!me) return joinView();
  const p = pub(), head = `<header class="you">${face(me)}<b>${name(me)}</b><button class="ghost" data-a="notme">Not me</button></header>`;
  const off = `<div id="off"></div>`;
  if (p.phase === "vote") {
    const mine = votesNow()[me];
    draw("v-vote-" + p.qid, `<main class="phone">${head}<h2><span>Who's most likely to</span> ${esc(p.t)}?</h2><p id="st" class="st"></p><div id="grid" class="grid"></div>${off}</main>`, {
      st: mine && players()[mine] ? `You picked ${name(mine)}. You can change it until the votes are shown.` : "Tap a face to vote.",
      grid: byName().map(([id]) => `<button data-vote="${esc(id)}" class="${mine === id ? "on" : ""}" aria-pressed="${mine === id}">${face(id, mine === id)}<span class="nm">${name(id)}</span></button>`).join(""),
      off: offlinePill(),
    });
  } else if (p.phase === "reveal") {
    const win = p.win || [], n = (p.tally || {})[me] || 0;
    draw("v-rev-" + p.qid, `<main class="phone mid">${head}<h2><span>Most likely to</span> ${esc(p.t)}</h2><div class="who big">${win.slice(0, 4).map(id => `<div class="p">${face(id, true)}<span class="nm">${name(id)}</span></div>`).join("")}</div>
      <p class="lead">${win.includes(me) ? "That's you!" : n ? `You got ${plural(n, "vote")}.` : "You got away with it."}</p>${off}</main>`, { off: offlinePill() });
  } else if (p.phase === "awards") {
    const t = (p.titles || {})[me];
    draw("v-aw", `<main class="phone mid">${head}<h2>${t ? `<span>Your title: most likely to</span> ${esc(t)}` : "Not a single vote all game. Suspicious."}</h2><div class="who big"><div class="p">${face(me, true)}</div></div>${off}</main>`, { off: offlinePill() });
  } else {
    draw("v-lobby-" + me, `<main class="phone mid">${head}<div class="who big"><div class="p" id="mine"></div></div><h1>You're in</h1><p class="lead">Watch the TV. The first question will pop up here.</p>
      <label class="btn ghost" id="pic"></label>${off}</main>`, {
      mine: face(me, true),
      pic: `${players()[me].p ? "Change photo" : "Add a photo"}<input type="file" accept="image/*" data-mypic>`,
      off: offlinePill(),
    });
  }
}
function joinView() {
  draw("v-join", `<main class="phone"><h1>Who are you?</h1><p id="hint"></p><div id="names" class="grid"></div>
    <form id="join"><h2>Add yourself</h2><label class="pic big"><span id="draft"></span><input type="file" accept="image/*" data-draft></label>
    <label for="myname">Your name</label><input id="myname" maxlength="14" autocomplete="off" enterkeyhint="go"><button class="go">Join the game</button></form><div id="off"></div></main>`, {
    hint: byName().length ? "Tap your name if it's here." : "",
    names: byName().map(([id]) => `<button data-claim="${esc(id)}" class="${claims()[id] ? "taken" : ""}">${face(id)}<span class="nm">${name(id)}</span></button>`).join(""),
    draft: photoDraft ? `<span class="face"><span class="disc"><img src="${photoDraft}" alt=""></span></span><small>Change photo</small>` : `<span class="face"><span class="disc"><b>+</b></span></span><small>Add a photo (optional)</small>`,
    off: offlinePill(),
  });
}
async function claim(id) {
  me = id;
  local.set("me-" + store.code, id);
  await store.put("claims/" + id, device).catch(failed);
}

// ---------- starting up ----------

function homeView() {
  const saved = local.get("hosting");
  draw("home", `<main class="phone home"><h1>Who's most likely to</h1><div class="who trio">${["#ff6b9a", "#ffd93b", "#35c9b4"].map((c, i) => `<svg viewBox="0 0 100 120" aria-hidden="true"><circle cx="50" cy="76" r="38" fill="#fff4df"/><circle cx="38" cy="74" r="4"/><circle cx="62" cy="74" r="4"/><path d="M36 ${90 - i}q14 ${10 + i * 3} 28 0" fill="none" stroke="#1b1b1b" stroke-width="4" stroke-linecap="round"/><path fill="${c}" d="M12 58 8 20l17 17L35 13l15 21 15-21 10 24 17-17-4 38Q50 46 12 58Z"/></svg>`).join("")}</div>
    <form id="code"><label for="codein">Game code</label><div class="inline"><input id="codein" maxlength="6" autocapitalize="characters" autocomplete="off" spellcheck="false"><button class="go">Join</button></div></form>
    <div class="stack">${saved ? `<button class="go" data-a="resume">Carry on hosting</button>` : ""}<button class="ghost" data-a="host">Host a new game</button><button class="ghost" data-a="demo">Try a practice game</button></div></main>`);
}
function render() {
  document.body.className = role + (demo ? " demo" : "");
  if (role === "home") return homeView();
  if (role === "host") hostView(); else voterView();
}
function demoSwitch() {
  let b = $("#switch");
  if (!demo) return b?.remove();
  if (!b) { b = document.createElement("button"); b.id = "switch"; b.dataset.a = "switch"; document.body.append(b); }
  b.textContent = role === "host" ? "See a guest's phone" : "See the TV";
}
async function keepAwake() {
  if (role !== "host" || document.hidden) return;
  try { await navigator.wakeLock?.request("screen"); } catch (e) { /* not allowed right now */ }
}
document.addEventListener("visibilitychange", keepAwake);

async function startHost(code) {
  role = "host"; demo = false;
  if (code) {
    store = new LiveStore(code);
    const mine = JSON.parse(local.get("host-" + code) || "null");
    let saved = null;
    try { saved = JSON.parse(await store.loadHost() || "null"); } catch (e) { /* use the copy on this phone */ }
    host = !mine || (saved && saved.at > mine.at) ? saved : mine;
    if (!host) { role = "home"; toast("Couldn't find that game to host."); history.replaceState(null, "", location.pathname); return render(); }
  } else {
    code = rid(6, "ABCDEFGHJKMNPQRSTUVWXYZ23456789");
    store = new LiveStore(code);
    host = newHost();
    try { await store.create({ pub: { phase: "lobby" } }); }
    catch (e) { role = "home"; store = null; render(); return toast("Couldn't start a game. Check the connection and the database setup."); }
    saveHost();
  }
  local.set("hosting", code);
  history.replaceState(null, "", "#host-" + code);
  store.onChange = () => {
    if (store.status === "missing") {
      local.del("hosting");
      return draw("h-gone", `<main class="phone mid"><h1>This game has ended</h1><button class="go" data-a="home">Start again</button></main>`);
    }
    render();
  };
  store.connect(); keepAwake(); render();
}
async function startDemo() {
  demo = true; role = "host"; host = newHost(); store = new DemoStore();
  await store.create({ pub: { phase: "lobby" } });
  store.onChange = render;
  me = null; store.connect(); keepAwake(); render(); demoSwitch();
}
function startVoter(code) {
  role = "voter"; demo = false;
  store = new LiveStore(code);
  me = local.get("me-" + code);
  store.onChange = render;
  store.connect(); render();
}
function route() {
  const h = location.hash.slice(1);
  if (h === "demo" || !DB_URL) return startDemo();
  if (/^host-[A-Z0-9]{6}$/.test(h)) return startHost(h.slice(5));
  if (/^[a-z0-9]{6}$/i.test(h)) return startVoter(h.toUpperCase());
  role = "home"; render();
}

// ---------- taps and typing ----------

const actions = {
  host: () => startHost(), resume: () => startHost(local.get("hosting")), demo: startDemo,
  home: () => { history.replaceState(null, "", location.pathname); location.reload(); },
  next: nextQuestion, skip: skipQuestion, reveal, finish,
  reopen: () => { closeSheet(); reopen(); },
  step: () => store.put("pub/step", (pub().step || 0) + 1).catch(failed),
  back: () => store.put("pub/step", (pub().step || 1) - 1).catch(failed),
  again: playAgain,
  menu: menuSheet, close: closeSheet, questions: questionsSheet, people: () => peopleSheet(),
  code: () => { sheetName = "code"; openSheet(`<header><h2>Join the game</h2><button class="ghost" data-a="close">Close</button></header><div class="qrbig">${qr(joinLink())}</div><p class="hint">${esc(joinLink())}</p>`); },
  share: async () => {
    if (demo) return toast("In the real game this sends the link to your family chat.");
    const url = joinLink();
    try {
      if (navigator.share) await navigator.share({ title: "Who's most likely to", url });
      else { await navigator.clipboard.writeText(url); toast("Link copied."); }
    } catch (e) { if (e.name !== "AbortError") toast(url); }
  },
  delete: () => confirmSheet("Delete this game for everyone, with all names and photos?", "deleteyes", "Delete"),
  deleteyes: async () => {
    try { await store.destroy(); } catch (e) { return failed(); }
    local.del("host-" + store.code); local.del("hosting"); actions.home();
  },
  leave: () => location.hash === "#demo" ? actions.home() : location.reload(),
  notme: () => { const id = me; me = null; local.del("me-" + store.code); store.put("claims/" + id, null).catch(failed); },
  switch: () => { closeSheet(); role = role === "host" ? "voter" : "host"; render(); demoSwitch(); },
  top: el => {
    const id = el.closest("[data-id]").dataset.id, i = host.qs.findIndex(q => q.id === id);
    host.qs.unshift(host.qs.splice(i, 1)[0]);
    host.used = host.used.filter(u => u !== id);
    saveHost(); questionsSheet(); toast("That one's next.");
  },
  remove: el => {
    const id = el.closest("[data-id]").dataset.id;
    if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = "Sure?"; return; }
    el.blur();
    store.put("claims/" + id, null).catch(failed);
    store.put("players/" + id, null).catch(failed);
  },
};

document.addEventListener("click", e => {
  if (e.target.id === "sheet") return closeSheet();
  const el = e.target.closest("button");
  if (!el) return;
  if (el.dataset.vote) return store.put(`votes/${pub().qid}/${me}`, el.dataset.vote).catch(() => toast("Too late, or no connection. Your vote didn't count."));
  if (el.dataset.claim) {
    const id = el.dataset.claim;
    if (claims()[id] && claims()[id] !== device && !el.dataset.sure) {
      el.dataset.sure = 1; $(".nm", el).textContent = "Tap again if it's you";
      return;
    }
    return claim(id);
  }
  actions[el.dataset.a]?.(el);
});
document.addEventListener("submit", e => {
  e.preventDefault();
  const f = e.target.id;
  if (f === "code") {
    const c = $("#codein").value.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(c)) return toast("The code is six letters and numbers.");
    history.replaceState(null, "", "#" + c); startVoter(c);
  }
  if (f === "join") {
    const n = $("#myname").value.trim();
    if (!n) return toast("Type your name first.");
    if (byName().some(([, p]) => p.n.toLowerCase() === n.toLowerCase())) return toast("That name is already up there. Tap it, or add an initial.");
    const id = "p" + rid(7), p = { n, c: nextColour() };
    if (photoDraft) p.p = photoDraft;
    store.put("players/" + id, p).then(() => claim(id)).catch(failed);
  }
  if (f === "addp") {
    const n = $("#newp").value.trim();
    if (!n) return;
    if (byName().some(([, p]) => p.n.toLowerCase() === n.toLowerCase())) return toast("That name is already there.");
    store.put("players/p" + rid(7), { n, c: nextColour() }).catch(failed);
    peopleSheet(); $("#newp").focus();
  }
  if (f === "addq") {
    const t = $("#newq").value.trim().replace(/\?+$/, "");
    if (!t) return;
    host.qs.unshift({ id: rid(6), t, c: 0 });
    saveHost(); questionsSheet(); toast("Added. It plays next.");
  }
});
document.addEventListener("input", e => { if (e.target.matches("[data-qt]")) fit(e.target); });
document.addEventListener("change", async e => {
  const el = e.target, id = el.closest("[data-id]")?.dataset.id;
  if (el.name === "mode") { host.mode = el.value; saveHost(); render(); }
  if (el.id === "cheeky") { host.cheeky = el.checked; saveHost(); questionsSheet(); }
  if (el.matches("[data-qon]")) { host.qs.find(q => q.id === id).off = !el.checked; saveHost(); }
  if (el.matches("[data-qt]")) {
    const q = host.qs.find(x => x.id === id), t = el.value.trim();
    if (t) { q.t = t; saveHost(); } else el.value = q.t;
  }
  if (el.matches("[data-pn]")) {
    const n = el.value.trim();
    if (n) store.put(`players/${id}/n`, n).catch(failed); else el.value = players()[id].n;
  }
  if (el.type === "file" && el.files[0]) {
    let img;
    try { img = await shrinkPhoto(el.files[0]); } catch (err) { return toast("That photo wouldn't open. Try another."); }
    if (el.matches("[data-draft]")) { photoDraft = img; render(); }
    if (el.matches("[data-mypic]")) store.put(`players/${me}/p`, img).catch(failed);
    if (el.matches("[data-pic]")) { el.blur(); store.put(`players/${id}/p`, img).catch(failed); }
  }
});
addEventListener("hashchange", () => location.reload());
route();
}
