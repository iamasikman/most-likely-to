// Two interchangeable stores: LiveStore talks to Firebase, DemoStore fakes a room of players.
// Both hold the whole game in `data` and call `onChange` when it moves.

function setAt(root, path, value) {
  const keys = path.split("/").filter(Boolean);
  if (!keys.length) return value || {};
  let node = root;
  keys.slice(0, -1).forEach(k => {
    if (!node[k] || typeof node[k] !== "object") node[k] = {};
    node = node[k];
  });
  const last = keys[keys.length - 1];
  if (value === null || value === undefined) delete node[last];
  else node[last] = value;
  return root;
}

const wait = ms => new Promise(r => setTimeout(r, ms));

class LiveStore {
  constructor(code) {
    this.code = code;
    this.data = {};
    this.status = "connecting"; // connecting | live | offline | missing
    this.queue = Promise.resolve();
    this.pending = 0;
    this.onChange = () => {};
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && this.started) this.connect();
    });
    addEventListener("online", () => this.started && this.connect());
    // Firebase sends a keep-alive every 30 seconds. Silence means the stream has died.
    setInterval(() => {
      if (this.started && !document.hidden && Date.now() - this.heard > 45000) this.connect();
    }, 5000);
  }
  url(path = "", top = "games") {
    return `${DB_URL.replace(/\/+$/, "")}/${top}/${this.code}${path ? "/" + path : ""}.json`;
  }
  async create(game) {
    const r = await fetch(this.url(), { method: "PUT", body: JSON.stringify({ created: { ".sv": "timestamp" }, ...game }) });
    if (!r.ok) throw new Error("create " + r.status);
  }
  connect() {
    this.started = true;
    this.heard = Date.now();
    clearTimeout(this.retry);
    if (this.es) this.es.close();
    const es = this.es = new EventSource(this.url());
    const apply = patch => e => {
      this.heard = Date.now();
      const { path, data } = JSON.parse(e.data);
      if (patch) Object.entries(data).forEach(([k, v]) => { this.data = setAt(this.data, path + "/" + k, v); });
      else this.data = setAt(this.data, path, data);
      this.setStatus(this.data.created ? "live" : "missing");
      this.onChange();
    };
    es.addEventListener("put", apply(false));
    es.addEventListener("patch", apply(true));
    es.addEventListener("keep-alive", () => { this.heard = Date.now(); });
    es.addEventListener("cancel", () => { es.close(); this.check(); });
    es.onerror = () => {
      if (es !== this.es) return;
      es.close();
      this.check();
    };
  }
  // The stream can't say why it failed, so ask with a normal request.
  async check() {
    clearTimeout(this.retry);
    try {
      const r = await fetch(this.url("created"), { cache: "no-store" });
      if (r.status === 401 || r.status === 403) return this.setStatus("missing");
    } catch (e) { /* no connection */ }
    this.setStatus("offline");
    this.retry = setTimeout(() => this.connect(), 2000);
  }
  setStatus(s) {
    if (s === this.status) return;
    this.status = s;
    this.onChange();
  }
  // Writes go out one at a time and in order, and retry on a dropped connection.
  put(path, value) {
    this.data = setAt(this.data, path, value);
    this.onChange();
    const job = this.queue.then(() => this.send(this.url(path), value));
    this.queue = job.catch(() => {});
    return job;
  }
  async send(url, value) {
    for (let i = 0; ; i++) {
      let r;
      try {
        r = await fetch(url, { method: "PUT", body: JSON.stringify(value) });
      } catch (e) {
        if (i >= 5) { this.connect(); throw e; }
        await wait(600 * (i + 1));
        continue;
      }
      if (r.ok) return;
      this.connect(); // refused: reload the true state
      throw new Error("refused " + r.status);
    }
  }
  saveHost(text) {
    clearTimeout(this.hostTimer);
    this.hostTimer = setTimeout(() => {
      fetch(this.url("", "hosts"), { method: "PUT", body: JSON.stringify(text) }).catch(() => {});
    }, 400);
  }
  async loadHost() {
    const r = await fetch(this.url("", "hosts"), { cache: "no-store" });
    return r.ok ? r.json() : null;
  }
  async destroy() {
    await this.send(this.url("", "hosts"), null);
    await this.send(this.url(), null);
  }
}

class DemoStore {
  constructor() {
    this.code = "DEMO";
    this.data = {};
    this.status = "live";
    this.onChange = () => {};
    this.timers = [];
  }
  async create(game) { this.data = { created: Date.now(), ...game }; }
  connect() {
    ["Sam", "Priya", "Uncle Jim", "Nan", "Alex", "Meera", "Chris", "Jo", "Auntie Bev"].forEach((n, i) => {
      this.timers.push(setTimeout(() => {
        this.put("players/bot" + i, { n, c: i });
        this.put("claims/bot" + i, "bot");
      }, 500 + i * 450));
    });
    this.onChange();
  }
  put(path, value) {
    this.data = setAt(this.data, path, value && JSON.parse(JSON.stringify(value)));
    if (path === "pub" && value.phase === "vote") this.botsVote(value.qid);
    this.onChange();
    return Promise.resolve();
  }
  botsVote(qid) {
    const ids = Object.keys(this.data.players || {});
    const hot = ids[Math.floor(Math.random() * ids.length)];
    ids.filter(p => p.startsWith("bot")).forEach(p => {
      const pick = Math.random() < 0.45 ? hot : ids[Math.floor(Math.random() * ids.length)];
      setTimeout(() => {
        const pub = this.data.pub;
        if (pub.phase === "vote" && pub.qid === qid && this.data.players[p]) this.put(`votes/${qid}/${p}`, pick);
      }, 900 + Math.random() * 5000);
    });
  }
  saveHost() {}
  async loadHost() { return null; }
  async destroy() { this.timers.forEach(clearTimeout); }
}
