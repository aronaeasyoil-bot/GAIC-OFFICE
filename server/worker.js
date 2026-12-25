/* GAIC Office : serveur. Chaque action est signée par la session, jamais par le navigateur. */
const SIGNED = ["messages", "acks", "comments", "activity", "corrections", "decisions"];
const OPEN = ["projects", "dossiers", "files", "tasks", "drafts", "agreements", "registry"];
const ADMIN = ["members", "settings"];
const TYPES = {
  "application/pdf": 1, "image/png": 1, "image/jpeg": 1, "image/webp": 1,
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": 0,
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": 0,
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": 0,
  "application/msword": 0, "application/vnd.ms-excel": 0, "text/csv": 0, "text/plain": 0
};
const MAX = 24 * 1024 * 1024, DAY = 864e5;
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const sha = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const rnd = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const J = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...h } });
const bad = (m, s = 400) => J({ error: m }, s);
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const SEC = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow", "strict-transport-security": "max-age=31536000" };

async function hashPw(k, salt) { return sha(salt + ":" + k); }
async function me(req, env) {
  const t = /(?:^|; )gs=([a-f0-9]{64})/.exec(req.headers.get("cookie") || "")?.[1];
  if (!t) return null;
  const s = await env.DB.prepare("SELECT s.seat,s.h,u.off FROM sessions s JOIN users u ON u.seat=s.seat WHERE s.h=? AND s.exp>?").bind(await sha(t), Date.now()).first();
  if (!s || s.off) return null;
  const m = await env.DB.prepare("SELECT data FROM docs WHERE c='members' AND id=?").bind(s.seat).first();
  return m ? { seat: s.seat, h: s.h, role: JSON.parse(m.data).role } : null;
}
async function open(env, seat) {
  const t = rnd(32);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE exp<?").bind(Date.now()),
    env.DB.prepare("INSERT INTO sessions(h,seat,exp) VALUES(?,?,?)").bind(await sha(t), seat, Date.now() + 30 * DAY)
  ]);
  return { "set-cookie": `gs=${t}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax` };
}
async function throttled(env, k) {
  const r = await env.DB.prepare("SELECT COUNT(*) n FROM tries WHERE k=? AND at>?").bind(k, Date.now() - 9e5).first();
  return r.n >= 8;
}
const fail = (env, k) => env.DB.batch([env.DB.prepare("INSERT INTO tries(k,at) VALUES(?,?)").bind(k, Date.now()), env.DB.prepare("DELETE FROM tries WHERE at<?").bind(Date.now() - DAY)]);
const write = (env, c, id, o, by) => env.DB.prepare("INSERT INTO docs(c,id,data,seq,by,at) VALUES(?1,?2,?3,(SELECT COALESCE(MAX(seq),0)+1 FROM docs),?4,?5) ON CONFLICT(c,id) DO UPDATE SET data=?3,seq=(SELECT COALESCE(MAX(seq),0)+1 FROM docs),by=?4,at=?5").bind(c, id, JSON.stringify(o), by, Date.now());

/* qui prévenir, et avec quel texte */
const cut = (t, n = 140) => { t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
async function announce(env, u, c, o, prev) {
  const D = async (k, id) => { const r = await env.DB.prepare("SELECT data FROM docs WHERE c=? AND id=?").bind(k, String(id || "")).first(); return r ? JSON.parse(r.data) : {}; };
  const who = (await D("members", u.seat)).label || "Un membre", dt = async id => (await D("dossiers", id)).title || "un dossier";
  let to = null, t, b = "", l;
  if (c === "comments" && !prev) { t = `${who} a commenté`; b = `${await dt(o.dossier)} : ${o.text}`; l = "dossier-" + o.dossier; }
  else if (c === "corrections" && !prev) { t = `${who} propose une correction`; b = `${await dt(o.dossier)} : ${o.issue}`; l = "dossier-" + o.dossier; }
  else if (c === "decisions") { const k = await D("corrections", o.cor); t = `${who} ${o.status === "accepted" ? "a accepté une correction" : "a laissé le texte tel quel"}`; b = k.issue; l = "dossier-" + k.dossier; }
  else if (c === "messages" && !prev) { if (o.directive && o.to) to = [o.to]; t = o.directive ? `${who} ${o.to ? "vous donne un ordre" : "donne un ordre au bureau"}` : `${who} a écrit`; b = o.text; l = "chat-" + o.ch; }
  else if (c === "tasks" && !prev && !o.id.startsWith("t-m")) { to = [o.assignee]; t = `${who} vous confie une tâche`; b = o.title; l = "board"; }
  else if (c === "files" && (o.versions || []).length > (prev?.versions || []).length) { t = `${who} a déposé ${prev ? "une nouvelle version" : "un document"}`; b = o.name; l = "dossier-" + o.dossier; }
  else if (c === "dossiers" && prev && prev.status !== o.status) { t = `${who} a changé l’état d’un dossier`; b = o.title; l = "dossier-" + o.id; }
  else return;
  const subs = (await env.DB.prepare("SELECT p.endpoint,p.seat FROM push p JOIN users x ON x.seat=p.seat WHERE x.off=0 AND p.seat<>?").bind(u.seat).all()).results.filter(x => !to || to.includes(x.seat));
  if (!subs.length) return;
  const now = Date.now();
  await env.DB.batch([...new Set(subs.map(x => x.seat))].map(x => env.DB.prepare("INSERT INTO pushq(seat,title,body,url,at) VALUES(?,?,?,?,?)").bind(x, cut(t, 80), cut(b), "/#" + l, now)));
  await Promise.all(subs.slice(0, 40).map(x => ring(env, x.endpoint)));
}
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function vapid(env) {
  let r = await env.DB.prepare("SELECT v FROM conf WHERE k='vapid'").first();
  if (!r) {
    const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    await env.DB.prepare("INSERT INTO conf(k,v) VALUES('vapid',?) ON CONFLICT(k) DO NOTHING").bind(JSON.stringify({ priv: await crypto.subtle.exportKey("jwk", k.privateKey), pub: b64(await crypto.subtle.exportKey("raw", k.publicKey)) })).run();
    r = await env.DB.prepare("SELECT v FROM conf WHERE k='vapid'").first();
  }
  return JSON.parse(r.v);
}
/* le signal ne contient aucun texte : l’appareil vient lire la nouvelle avec sa propre session */
async function ring(env, endpoint) {
  try {
    const v = await vapid(env), j = o => b64(enc.encode(JSON.stringify(o)));
    const m = j({ typ: "JWT", alg: "ES256" }) + "." + j({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: "mailto:arona@gaic.ae" });
    const k = await crypto.subtle.importKey("jwk", v.priv, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const sig = b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, enc.encode(m)));
    const r = await fetch(endpoint, { method: "POST", headers: { ttl: "86400", urgency: "high", authorization: `vapid t=${m}.${sig}, k=${v.pub}` } });
    if (r.status === 404 || r.status === 410) await env.DB.prepare("DELETE FROM push WHERE endpoint=?").bind(endpoint).run();
    else if (!r.ok) console.error("push", r.status, (await r.text()).slice(0, 200));
  } catch (e) { console.error("push", e.message); }
}

async function put(env, u, c, o, ctx) {
  const id = String(o?.id || ""), lead = ["admin", "director"].includes(u.role);
  if (!/^[\w-]{1,80}$/.test(id)) return bad("identifiant invalide");
  if (u.role === "viewer") return bad("lecture seule", 403);
  const old = await env.DB.prepare("SELECT data,by FROM docs WHERE c=? AND id=?").bind(c, id).first(), prev = old && JSON.parse(old.data);
  if (SIGNED.includes(c)) {
    if (old && old.by !== u.seat) return bad("ce contenu appartient à un autre membre", 403);
    if (c === "decisions" && !lead) return bad("réservé à la direction", 403);
    if (c === "messages" && o.directive && !lead) return bad("réservé à la direction", 403);
    o.at = prev?.at || Date.now(); delete o.uid;
    if (c === "acks") o.id = o.id.split("__")[0] + "__" + u.seat;
  } else if (ADMIN.includes(c)) {
    if (u.role !== "admin") return bad("réservé à l’administrateur", 403);
    if (c === "members" && id === u.seat && o.role !== "admin") return bad("vous ne pouvez pas retirer vos propres droits", 403);
  } else if (OPEN.includes(c)) {
    if (c === "dossiers" && o.status === "final" && prev?.status !== "final" && !lead) return bad("la direction valide les dossiers", 403);
    if (c === "registry" && ["ok", "no"].includes(o.status) && prev?.status !== o.status && !lead) return bad("la direction valide les adhésions", 403);
    if (c === "files") {
      if (!!o.partner !== !!prev?.partner && !lead) return bad("réservé à la direction", 403);
      const pv = prev?.versions || [], nv = o.versions || [];
      if (nv.length < pv.length) return bad("une version ne peut pas être supprimée", 403);
      o.versions = nv.map((v, i) => pv[i] || { ...v, by: u.seat, at: Date.now() });
    }
    if (c === "tasks") { o.from = prev ? prev.from : u.seat; o.at = prev ? prev.at : Date.now(); }
    if (c === "drafts") { o.by = u.seat; o.at = Date.now(); }
  } else return bad("inconnu");
  if (JSON.stringify(o).length > 4e5) return bad("contenu trop long", 413);
  await write(env, c, o.id, o, u.seat).run();
  ctx?.waitUntil(announce(env, u, c, o, prev).catch(e => console.error(e.stack || e)));
  return J({ ok: 1 });
}

async function api(req, env, url, ctx) {
  const p = url.pathname.slice(5), post = req.method === "POST";
  if (post && req.headers.get("x-gaic") !== "1") return bad("requête refusée", 403);
  const ip = req.headers.get("cf-connecting-ip") || "local";
  if (p === "login" && post) {
    const { email, key } = await req.json(), e = String(email || "").trim().toLowerCase();
    if (await throttled(env, e) || await throttled(env, ip)) return bad("Trop d’essais. Réessayez dans 15 minutes.", 429);
    const r = await env.DB.prepare("SELECT seat,salt,pw,off FROM users WHERE email=?").bind(e).first();
    const h = await hashPw(String(key), r?.salt || "x");
    if (!r || r.off || !r.pw || h !== r.pw) { await fail(env, e); await fail(env, ip); return bad("E-mail ou mot de passe incorrect.", 401); }
    return J({ ok: 1 }, 200, await open(env, r.seat));
  }
  if (p === "invite" && post) {
    const { token } = await req.json();
    if (await throttled(env, ip)) return bad("Trop d’essais. Réessayez dans 15 minutes.", 429);
    const r = await env.DB.prepare("SELECT seat,email FROM users WHERE inv=? AND invexp>?").bind(await sha(String(token)), Date.now()).first();
    if (!r) { await fail(env, ip); return bad("Ce lien d’invitation n’est plus valable. Demandez-en un nouveau.", 404); }
    const m = await env.DB.prepare("SELECT data FROM docs WHERE c='members' AND id=?").bind(r.seat).first(), d = JSON.parse(m.data);
    return J({ name: d.label, title: d.title, email: r.email || "" });
  }
  if (p === "join" && post) {
    const { token, email, key } = await req.json(), e = String(email || "").trim().toLowerCase();
    if (await throttled(env, ip)) return bad("Trop d’essais. Réessayez dans 15 minutes.", 429);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || !/^[a-f0-9]{64}$/.test(key)) return bad("E-mail invalide.");
    const h = await sha(String(token)), r = await env.DB.prepare("SELECT seat FROM users WHERE inv=? AND invexp>?").bind(h, Date.now()).first();
    if (!r) { await fail(env, ip); return bad("Ce lien d’invitation n’est plus valable.", 404); }
    if (await env.DB.prepare("SELECT 1 FROM users WHERE email=? AND seat<>?").bind(e, r.seat).first()) return bad("Cet e-mail est déjà utilisé par un autre siège.");
    const salt = rnd(16), done = await env.DB.prepare("UPDATE users SET email=?,salt=?,pw=?,inv=NULL,invexp=NULL,off=0 WHERE seat=? AND inv=?").bind(e, salt, await hashPw(key, salt), r.seat, h).run();
    if (!done.meta.changes) return bad("Ce lien a déjà servi.", 409);
    await env.DB.batch([env.DB.prepare("DELETE FROM sessions WHERE seat=?").bind(r.seat), env.DB.prepare("DELETE FROM push WHERE seat=?").bind(r.seat)]);
    return J({ ok: 1 }, 200, await open(env, r.seat));
  }
  if (p === "register" && post) {
    const { name, title, email, key } = await req.json(), e = String(email || "").trim().toLowerCase(), n = String(name || "").replace(/\s+/g, " ").trim().slice(0, 80), k = "r:" + ip;
    const st = await env.DB.prepare("SELECT data FROM docs WHERE c='settings' AND id='signup'").first();
    if (st && JSON.parse(st.data).open === false) return bad("Les inscriptions sont fermées. Contactez le président.", 403);
    if (n.length < 3) return bad("Indiquez votre nom complet.");
    if (e.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || !/^[a-f0-9]{64}$/.test(key)) return bad("E-mail invalide.");
    if (await throttled(env, k)) return bad("Trop d’essais. Réessayez dans 15 minutes.", 429);
    await env.DB.prepare("INSERT INTO tries(k,at) VALUES(?,?)").bind(k, Date.now()).run();
    if (await env.DB.prepare("SELECT 1 FROM users WHERE email=?").bind(e).first()) return bad("Cet e-mail a déjà un accès. Utilisez « Se connecter ».", 409);
    const ms = (await env.DB.prepare("SELECT d.id,d.data,u.pw,u.inv,u.off FROM docs d LEFT JOIN users u ON u.seat=d.id WHERE d.c='members'").all()).results.map(r => ({ ...r, d: JSON.parse(r.data) }));
    if (ms.length >= 200) return bad("Le bureau est complet. Contactez le président.", 403);
    const w = x => String(x).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z]+/).filter(y => y.length > 2), mine = w(n);
    const eh = await sha(e), same = m => w(m.d.label).filter(y => mine.includes(y)).length >= 2;
    /* une place déjà prévue et encore libre est reprise ; une place occupée ou de direction ne l’est que si son e-mail a été réservé */
    const seat = ms.find(m => same(m) && !m.off && ((m.d.reserved || []).includes(eh) || (!m.pw && ["editor", "viewer"].includes(m.d.role))));
    if (!seat && ms.some(m => same(m) && m.pw && !m.d.reserved && ["admin", "director"].includes(m.d.role))) return bad("Ce nom est celui d’un membre de la direction qui a déjà son accès. Utilisez « Se connecter ».", 409);
    const s = seat ? seat.id : "m" + rnd(6), salt = rnd(16), pw = await hashPw(key, salt), now = Date.now();
    const o = seat ? { ...seat.d, title: seat.d.title || String(title || "").trim().slice(0, 80), self: now } : { id: s, label: n, title: String(title || "").trim().slice(0, 80), role: "editor", color: ["#2f6fd0", "#1f8f6b", "#c0623a", "#8a5bd6", "#1a8aa6", "#b04a78"][ms.length % 6], self: now };
    delete o.reserved;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO users(seat,email,salt,pw,off) VALUES(?1,?2,?3,?4,0) ON CONFLICT(seat) DO UPDATE SET email=?2,salt=?3,pw=?4,inv=NULL,invexp=NULL").bind(s, e, salt, pw),
      env.DB.prepare("DELETE FROM sessions WHERE seat=?").bind(s),
      env.DB.prepare("DELETE FROM push WHERE seat=?").bind(s),
      write(env, "members", s, o, s)
    ]);
    return J({ ok: 1 }, 200, await open(env, s));
  }
  if (p === "logout" && post) {
    const t = /gs=([a-f0-9]{64})/.exec(req.headers.get("cookie") || "")?.[1];
    if (t) await env.DB.prepare("DELETE FROM sessions WHERE h=?").bind(await sha(t)).run();
    return J({ ok: 1 }, 200, { "set-cookie": "gs=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" });
  }
  if (p === "shared") {
    const d = await shared(env, url.searchParams.get("t"));
    return d ? J({ name: d.f.name, project: d.project, date: d.v.at, type: d.v.type }) : bad("Lien non disponible", 404);
  }
  const u = await me(req, env);
  if (!u) return bad("connexion requise", 401);
  if (p === "sync" && post) {
    const { since, view, quiet } = await req.json(), now = Date.now();
    const rs = await env.DB.prepare("SELECT c,id,data,seq,by FROM docs WHERE seq>? ORDER BY seq LIMIT 1500").bind(+since || 0).all();
    const pr = (await env.DB.prepare("SELECT seat,view,at FROM presence").all()).results, mine = pr.find(x => x.seat === u.seat);
    if (!quiet && (!mine || mine.view !== view || now - mine.at > 3e4)) await env.DB.prepare("INSERT INTO presence(seat,view,at) VALUES(?1,?2,?3) ON CONFLICT(seat) DO UPDATE SET view=?2,at=?3").bind(u.seat, String(view || "").slice(0, 80), now).run();
    const joined = (await env.DB.prepare("SELECT seat FROM users WHERE pw IS NOT NULL AND off=0").all()).results.map(x => x.seat);
    const sn = await env.DB.prepare("SELECT data FROM seen WHERE seat=?").bind(u.seat).first();
    return J({ me: u.seat, role: u.role, joined, seen: sn ? JSON.parse(sn.data) : {}, docs: rs.results.map(r => ({ c: r.c, by: r.by, seq: r.seq, d: JSON.parse(r.data) })), peers: pr.filter(x => x.seat !== u.seat && now - x.at < 7e4).map(x => ({ state: { member: x.seat, view: x.view } })) });
  }
  if (p === "put" && post) { const { c, o } = await req.json(); return put(env, u, c, o, ctx); }
  if (p === "upload" && post) {
    if (u.role === "viewer") return bad("lecture seule", 403);
    const type = (req.headers.get("content-type") || "").split(";")[0];
    if (!(type in TYPES)) return bad("Format non accepté. Envoyez un PDF, une image, un Word, un Excel ou un PowerPoint.", 415);
    const b = await req.arrayBuffer();
    if (!b.byteLength || b.byteLength > MAX) return bad("Le fichier dépasse 24 Mo.", 413);
    const id = rnd(16), name = decodeURIComponent(req.headers.get("x-name") || "document").replace(/[^\p{L}\p{N} ._()-]/gu, "").slice(0, 120);
    await env.KV.put("f:" + id, b, { metadata: { type, name, by: u.seat, at: Date.now() } });
    return J({ id, url: "/f/" + id, sizeBytes: b.byteLength, contentType: type });
  }
  if (p === "seen" && post) {
    const { k, at, all } = await req.json(), now = Date.now(), r = await env.DB.prepare("SELECT data FROM seen WHERE seat=?").bind(u.seat).first();
    let d = r ? JSON.parse(r.data) : {};
    if (all) d = { all: now };
    else if (/^[\w-]{1,100}$/.test(k)) d[k] = Math.max(d[k] || 0, Math.min(+at || now, now));
    const ks = Object.keys(d); if (ks.length > 400) ks.filter(x => x !== "all").sort((a, b) => d[a] - d[b]).slice(0, 100).forEach(x => delete d[x]);
    await env.DB.prepare("INSERT INTO seen(seat,data) VALUES(?1,?2) ON CONFLICT(seat) DO UPDATE SET data=?2").bind(u.seat, JSON.stringify(d)).run();
    return J({ seen: d });
  }
  if (p === "push" && post) {
    const { endpoint, off } = await req.json();
    if (endpoint === undefined) return J({ key: (await vapid(env)).pub });
    let h = ""; try { const x = new URL(endpoint); h = x.protocol === "https:" && String(endpoint).length < 1000 ? x.hostname : ""; } catch { }
    if (!/^(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.notify\.windows\.com)$/.test(h)) return bad("Ce navigateur n’est pas pris en charge.");
    if (off) await env.DB.prepare("DELETE FROM push WHERE endpoint=?").bind(endpoint).run();
    else await env.DB.batch([env.DB.prepare("INSERT INTO push(endpoint,seat,at) VALUES(?1,?2,?3) ON CONFLICT(endpoint) DO UPDATE SET seat=?2,at=?3").bind(endpoint, u.seat, Date.now()), env.DB.prepare("DELETE FROM push WHERE seat=?1 AND endpoint NOT IN (SELECT endpoint FROM push WHERE seat=?1 ORDER BY at DESC LIMIT 8)").bind(u.seat)]);
    return J({ ok: 1 });
  }
  if (p === "news" && post) {
    const r = (await env.DB.prepare("SELECT id,title,body,url FROM pushq WHERE seat=? AND at>? ORDER BY id DESC LIMIT 4").bind(u.seat, Date.now() - DAY).all()).results;
    await env.DB.prepare("DELETE FROM pushq WHERE seat=?").bind(u.seat).run();
    return J({ news: r.reverse() });
  }
  if (p === "share" && post) {
    if (!["admin", "director"].includes(u.role)) return bad("réservé à la direction", 403);
    const { file, off } = await req.json();
    if (off) { await env.DB.prepare("DELETE FROM shares WHERE file=?").bind(file).run(); return J({ ok: 1 }); }
    const d = await env.DB.prepare("SELECT data FROM docs WHERE c='files' AND id=?").bind(String(file)).first();
    if (!d || !JSON.parse(d.data).partner) return bad("Marquez d’abord ce document comme final.");
    let r = await env.DB.prepare("SELECT t FROM shares WHERE file=?").bind(file).first();
    if (!r) { r = { t: rnd(16) }; await env.DB.prepare("INSERT INTO shares(t,file,by,at) VALUES(?,?,?,?)").bind(r.t, file, u.seat, Date.now()).run(); }
    return J({ url: url.origin + "/p/" + r.t });
  }
  if (p === "seat" && post) {
    if (u.role !== "admin") return bad("réservé à l’administrateur", 403);
    const { seat, off } = await req.json();
    if (!await env.DB.prepare("SELECT 1 FROM docs WHERE c='members' AND id=?").bind(String(seat)).first()) return bad("siège inconnu", 404);
    if (off) {
      if (seat === u.seat) return bad("vous ne pouvez pas fermer votre propre accès", 403);
      await env.DB.batch([env.DB.prepare("UPDATE users SET off=1,inv=NULL WHERE seat=?").bind(seat), env.DB.prepare("DELETE FROM push WHERE seat=?").bind(seat), env.DB.prepare("DELETE FROM sessions WHERE seat=?").bind(seat)]);
      return J({ ok: 1 });
    }
    const t = rnd(20);
    await env.DB.prepare("INSERT INTO users(seat,inv,invexp,off) VALUES(?1,?2,?3,0) ON CONFLICT(seat) DO UPDATE SET inv=?2,invexp=?3").bind(seat, await sha(t), Date.now() + 7 * DAY).run();
    return J({ url: url.origin + "/#invitation-" + t });
  }
  return bad("inconnu", 404);
}
async function shared(env, t) {
  if (!/^[a-f0-9]{32}$/.test(t || "")) return null;
  const s = await env.DB.prepare("SELECT file FROM shares WHERE t=?").bind(t).first(); if (!s) return null;
  const d = await env.DB.prepare("SELECT data FROM docs WHERE c='files' AND id=?").bind(s.file).first(); if (!d) return null;
  const f = JSON.parse(d.data); if (!f.partner) return null;
  const q = await env.DB.prepare("SELECT p.data FROM docs d JOIN docs p ON p.c='projects' AND p.id=json_extract(d.data,'$.project') WHERE d.c='dossiers' AND d.id=?").bind(f.dossier).first();
  const v = (f.versions || []).at(-1);
  return v ? { f, v, project: q ? JSON.parse(q.data).name : "" } : null;
}
async function file(env, id) {
  if (!/^[a-f0-9]{32}$/.test(id || "")) return bad("introuvable", 404);
  const { value, metadata: m } = await env.KV.getWithMetadata("f:" + id, "stream");
  if (!value) return bad("introuvable", 404);
  return new Response(value, { headers: { ...SEC, "content-type": m.type, "cache-control": "private, max-age=3600", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; sandbox", "content-disposition": `${TYPES[m.type] ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(m.name)}` } });
}
const MIME = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8", png: "image/png", webmanifest: "application/manifest+json" };
async function page(env, name) {
  const r = await fetch(env.SRC + name, { cf: { cacheTtl: 60, cacheEverything: true } });
  let body = r.ok ? await r.arrayBuffer() : null;
  const ext = name.split(".").pop();
  if (!body) return new Response("Page momentanément indisponible. Rechargez dans une minute.", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
  return new Response(body, { headers: { ...SEC, "content-type": MIME[ext], "content-security-policy": CSP, "cache-control": ext === "html" || name === "sw.js" ? "no-store" : "public, max-age=3600" } });
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), p = url.pathname;
    try {
      if (p.startsWith("/api/")) return await api(req, env, url, ctx);
      if (p.startsWith("/f/")) return await me(req, env) ? file(env, p.slice(3)) : bad("connexion requise", 401);
      if (p.startsWith("/pf/")) { const d = await shared(env, p.slice(4)); return d ? file(env, d.v.asset) : bad("Lien non disponible", 404); }
      if (p === "/") return page(env, "index.html");
      if (/^\/p\/[a-f0-9]{32}$/.test(p)) return page(env, "partenaire.html");
      if (/^\/(sw\.js|lib\/[\w.]+\.js|icon\.png|app\.webmanifest)$/.test(p)) return page(env, p.slice(1));
      return new Response("Page introuvable", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    } catch (e) { console.error(e.stack || e); return bad("Erreur du serveur, réessayez.", 500); }
  }
};
