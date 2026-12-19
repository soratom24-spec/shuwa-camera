// 保存まわりの部品。手話カメラと、単語リストのページで同じものを使う。
// ・ブラウザの中（IndexedDB）に保存する
// ・「保存フォルダ」を決めると、同じデータをそのフォルダにも残す（samples/ と videos/）
// 次に開いたとき、フォルダのデータを自動で読み込む。
import { DIALECTS } from "./core.js?v=609c30fa";

const ID_PATTERN = /^[A-Za-z0-9_-]{1,12}$/;
const UID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;
const SAFE_VIDEO = /^[A-Za-z0-9_-]{1,80}\.(mp4|webm)$/;

// ---- ブラウザの中 ----
export function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("shuwa-camera", 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("samples")) db.createObjectStore("samples", { keyPath: "uid" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
    };
    req.onsuccess = () => { req.result.onversionchange = () => req.result.close(); resolve(req.result); };
    req.onerror = () => reject(req.error);
  });
}

export function tx(db, name, mode, run) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(name, mode);
    const req = run(t.objectStore(name));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

export const allSamples = (db) => tx(db, "samples", "readonly", (s) => s.getAll());
export const putSamples = (db, list) => tx(db, "samples", "readwrite", (s) => { for (const x of list) s.put(x); });
export const deleteSamples = (db, uids) => tx(db, "samples", "readwrite", (s) => { for (const u of uids) s.delete(u); });
export const getMeta = (db, key) => tx(db, "meta", "readonly", (s) => s.get(key));
export const setMeta = (db, key, value) => tx(db, "meta", "readwrite", (s) => s.put(value, key));

// ---- ユーザー（名前と話者IDの対応）----
// 名前は、ブラウザの中と保存フォルダの users.json にだけ残す。録画データ・書き出し・CSVには入れない。
export const validUser = (u) => !!u && ID_PATTERN.test(u.speakerId) && ID_PATTERN.test(u.consentId)
  && typeof u.name === "string" && u.name.length >= 1 && u.name.length <= 20 && typeof u.signType === "string";
export const getUsers = async (db) => ((await getMeta(db, "users")) ?? []).filter(validUser);
export const saveUsers = (db, list) => setMeta(db, "users", list);

export function mergeUsers(a, b) {
  const by = new Map();
  for (const u of [...a, ...b]) {
    const old = by.get(u.speakerId);
    if (!old || (u.updatedAt ?? 0) >= (old.updatedAt ?? 0)) by.set(u.speakerId, u);
  }
  return [...by.values()].sort((x, y) => x.speakerId.localeCompare(y.speakerId));
}

export async function readUsers(root) {
  try {
    const list = JSON.parse(await (await (await root.getFileHandle("users.json")).getFile()).text());
    return Array.isArray(list) ? list.filter(validUser) : [];
  } catch { return []; }
}

export const writeUsers = (root, list) => writeFile(root, "users.json", JSON.stringify(list));

// ---- 1本分の形の確認 ----
export function validSample(s) {
  const points = (list, n) => Array.isArray(list) && list.length === n && list.every((p) => Array.isArray(p) && p.every(Number.isFinite));
  return !!s && typeof s.uid === "string" && UID_PATTERN.test(s.uid) && typeof s.word === "string" && s.word.length <= 30
    && ID_PATTERN.test(s.speakerId) && ID_PATTERN.test(s.consentId)
    && typeof s.signType === "string" && typeof s.date === "string" && Array.isArray(s.frames)
    && (s.dialect === undefined || DIALECTS.includes(s.dialect))
    && (s.dialectNote === undefined || (typeof s.dialectNote === "string" && s.dialectNote.length <= 30))
    && s.frames.every((f) => Number.isFinite(f.t) && Array.isArray(f.hands) && f.hands.every((h) => points(h, 21))
      && (f.pose === null || points(f.pose, 33)));
}

export const videoName = (s) =>
  s.fileName || `${s.speakerId}_${s.uid.slice(0, 8)}.${s.video?.type?.includes("mp4") ? "mp4" : "webm"}`;

// ---- 保存フォルダ ----
export const folderSupported = () => typeof window !== "undefined" && "showDirectoryPicker" in window;

export const pickFolder = () => window.showDirectoryPicker({ id: "shuwa-data", mode: "readwrite", startIn: "documents" });

export async function folderPermission(handle, ask = false) {
  const opts = { mode: "readwrite" };
  if ((await handle.queryPermission(opts)) === "granted") return true;
  return ask && (await handle.requestPermission(opts)) === "granted";
}

async function writeFile(dir, name, data) {
  const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await out.write(data);
  await out.close();
}

export async function writeSample(root, sample) {
  const samples = await root.getDirectoryHandle("samples", { create: true });
  const name = sample.video && SAFE_VIDEO.test(videoName(sample)) ? videoName(sample) : "";
  if (name) await writeFile(await root.getDirectoryHandle("videos", { create: true }), name, sample.video);
  const { video: _v, seq: _s, ...rest } = sample;
  await writeFile(samples, `${sample.uid}.json`, JSON.stringify({ ...rest, fileName: name }));
}

export async function deleteFromFolder(root, { uid, fileName }) {
  const targets = [["samples", `${uid}.json`]];
  if (SAFE_VIDEO.test(fileName ?? "")) targets.push(["videos", fileName]);
  for (const [dir, name] of targets) {
    try { await (await root.getDirectoryHandle(dir)).removeEntry(name); }
    catch (e) { if (e.name !== "NotFoundError") throw e; }
  }
}

export async function readFolder(root) {
  let dir;
  try { dir = await root.getDirectoryHandle("samples"); }
  catch (e) { if (e.name === "NotFoundError") return { samples: [], skipped: 0 }; throw e; }
  let videos = null;
  try { videos = await root.getDirectoryHandle("videos"); } catch { /* 動画のフォルダはなくてもよい */ }
  const samples = [];
  let skipped = 0;
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind !== "file" || !name.endsWith(".json")) continue;
    try {
      const s = JSON.parse(await (await handle.getFile()).text());
      if (!validSample(s)) { skipped++; continue; }
      s.video = null;
      if (videos && SAFE_VIDEO.test(s.fileName ?? "")) {
        try { s.video = await (await videos.getFileHandle(s.fileName)).getFile(); } catch { /* 動画がなくても点のデータは使える */ }
      }
      samples.push(s);
    } catch { skipped++; }
  }
  return { samples, skipped };
}

// ブラウザの中とフォルダを、同じ内容にそろえる（足りない方に足す）。
// フォルダにつながっていないときに消したものは、つながったときにフォルダからも消す。
export async function syncFolder(db, root) {
  const gone = (await getMeta(db, "tombstones")) ?? [];
  for (const g of gone) await deleteFromFolder(root, g);
  if (gone.length) { await deleteSamples(db, gone.map((g) => g.uid)); await setMeta(db, "tombstones", []); }

  const { samples: inFolder, skipped } = await readFolder(root);
  const local = await allSamples(db);
  const haveLocal = new Set(local.map((s) => s.uid));
  const haveFolder = new Set(inFolder.map((s) => s.uid));

  const toLocal = inFolder.filter((s) => !haveLocal.has(s.uid));
  if (toLocal.length) await putSamples(db, toLocal);
  const toFolder = local.filter((s) => !haveFolder.has(s.uid));
  for (const s of toFolder) await writeSample(root, s);

  // ユーザー（名前）もそろえる。つながっていないときに消したユーザーは、ここで消す。
  const removed = (await getMeta(db, "deletedUsers")) ?? [];
  const users = mergeUsers(await getUsers(db), await readUsers(root)).filter((u) => !removed.includes(u.speakerId));
  await saveUsers(db, users);
  await writeUsers(root, users);
  if (removed.length) await setMeta(db, "deletedUsers", []);
  return { fromFolder: toLocal.length, toFolder: toFolder.length, skipped, users: users.length };
}
