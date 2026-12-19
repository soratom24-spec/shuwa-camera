import { frameFeatures, toSequence, classify, calibrate, evaluate, toCsv, DIALECTS, dialectOf } from "./core.js?v=008093fd";
import { openDb, tx, getMeta, setMeta, validSample, videoName, folderSupported, pickFolder, folderPermission, syncFolder, writeSample, deleteFromFolder, getUsers, saveUsers, writeUsers } from "./store.js?v=008093fd";

const MEDIAPIPE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0";
const MODELS = "https://storage.googleapis.com/mediapipe-models";
const DEFAULT_WORDS = ["痛い", "トイレ", "寒い", "水", "大丈夫"];
const ID_PATTERN = /^[A-Za-z0-9_-]{1,12}$/;
const END_AFTER_MS = 500;   // 手を下ろしてこれだけ経ったら区切る
const MAX_MS = 5000;

const $ = (id) => document.getElementById(id);
const video = $("video"), canvas = $("points"), ctx = canvas.getContext("2d");

let samples = [];
let words = loadWords();
let limit = null;           // 「分かりません」の境目。データが変わったら作り直す
let tab = "read";
let detectors = null;
let capture = null;         // いま取り込んでいる1回分
let waitHandsDown = false;
let countdown = false;
let folder = null;          // つながっている保存フォルダ
let listItems = [];         // 単語リストの { word, cat }
let listYubi = [];          // 指文字リストの { ch, cat }（登録するときの言葉は「指文字・あ」の形）
const YUBI = "指文字・";
const CAT_YUBI = "指文字", CAT_EXTRA = "追加した言葉";
let catPick = localStorage.getItem("shuwa-word-cat") || "";   // 「分類」の選択
let current = null;         // ログイン中のユーザー { speakerId, name, consentId, signType }。ログインなしのときは null
let guest = false;          // ログインせずに使っている（読み取り・確かめるだけ）
let users = [];             // 登録ずみのユーザー（名前つき）

// ---- 保存（ブラウザの中＋保存フォルダ） ----
const db = await openDb();
const store = (mode, run) => tx(db, "samples", mode, run);

async function reload() {
  users = await getUsers(db);
  const all = await store("readonly", (s) => s.getAll());
  samples = all.map((s) => ({ ...s, seq: toSequence(s.frames) })).filter((s) => s.seq)
    .sort((a, b) => a.createdAt - b.createdAt);
  for (const s of samples) if (!words.includes(s.word)) words.push(s.word);
  limit = null;
  render();
}

function loadWords() {
  try {
    const saved = JSON.parse(localStorage.getItem("shuwa-words"));
    if (Array.isArray(saved) && saved.length) return saved;
  } catch { /* 壊れていたら初期の5語に戻す */ }
  return [...DEFAULT_WORDS];
}

// ---- 画面 ----
function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  Object.assign(node, attrs);
  return node;
}

function row(cells, tag = "td") {
  const tr = el("tr");
  for (const c of cells) {
    const td = el(tag);
    td.append(c);
    tr.append(td);
  }
  return tr;
}

function options(select, values) {
  const current = select.value;
  select.replaceChildren(...values.map((v) => el("option", v)));
  if (values.includes(current)) select.value = current;
}

// ---- ユーザー（ログイン） ----
const nameOf = (id) => users.find((u) => u.speakerId === id)?.name ?? id;

// 登録したユーザーと、録画のデータだけで分かる人（名前はまだない）を合わせる
function allUsers() {
  const by = new Map(users.map((u) => [u.speakerId, { ...u, n: 0 }]));
  for (const s of samples) {
    const u = by.get(s.speakerId) ?? { speakerId: s.speakerId, name: s.speakerId, derived: true, n: 0 };
    if (u.derived) { u.consentId = s.consentId; u.signType = s.signType; }
    u.n++;
    by.set(s.speakerId, u);
  }
  return [...by.values()].sort((x, y) => x.speakerId.localeCompare(y.speakerId));
}

async function persistUsers(list) {
  users = list;
  await saveUsers(db, list);
  if (folder) { try { await writeUsers(folder, list); } catch (error) { console.error(error); } }
}

async function dropUser(id) {
  await persistUsers(users.filter((u) => u.speakerId !== id));
  if (!folder && await getMeta(db, "folder")) {    // フォルダにつながっていないときは、つながったときに消す
    await setMeta(db, "deletedUsers", [...((await getMeta(db, "deletedUsers")) ?? []), id]);
  }
}

function nextIds(list) {
  const used = new Set(list.flatMap((p) => [p.speakerId, p.consentId]));
  for (let n = list.length + 1; ; n++) {
    const num = String(n).padStart(2, "0");
    if (!used.has(`S${num}`) && !used.has(`C${num}`)) return [`S${num}`, `C${num}`];
  }
}

function renderUsers() {
  const list = allUsers();
  const last = localStorage.getItem("shuwa-speaker-last");
  $("userList").replaceChildren(...list.map((u) => {
    const card = el("button", undefined, { className: "user", onclick: () => login(u) });
    card.append(el("b", u.name), el("small", `${u.speakerId}・同意ID ${u.consentId}`), el("small", u.signType), el("em", `${u.n}本`));
    if (u.speakerId === last) card.style.boxShadow = "0 0 0 2px var(--lime) inset";
    card.append(el("button", "名前を変える", { className: "mini", onclick: (e) => { e.stopPropagation(); rename(u); } }));
    return card;
  }));
  if (!list.length) $("userList").replaceChildren(el("p", "まだユーザーがいません。下から登録してください。", { className: "sub", style: "grid-column:1/-1" }));
  $("whoNow").textContent = current ? `ログイン中：${current.name}（${current.speakerId}・同意ID ${current.consentId}）`
    : "ログインなし（読み取り・確かめるだけ。録るにはログインしてください）";
  $("toLogin").textContent = current ? "ユーザーを変える" : "ログインする";
}

async function rename(u) {
  const name = (prompt("新しい名前（20文字まで）", u.name) ?? "").trim().slice(0, 20);
  if (!name) return;
  const next = { speakerId: u.speakerId, consentId: u.consentId, signType: u.signType, name, updatedAt: Date.now() };
  await persistUsers([...users.filter((x) => x.speakerId !== u.speakerId), next]);
  render();
}

async function login(u) {
  if (u.derived || !users.some((x) => x.speakerId === u.speakerId)) {   // 録画から分かった人は、登録に加える
    await persistUsers([...users, { speakerId: u.speakerId, consentId: u.consentId, signType: u.signType, name: u.name, updatedAt: Date.now() }]);
  }
  current = { speakerId: u.speakerId, name: u.name, consentId: u.consentId, signType: u.signType };
  guest = false;
  localStorage.setItem("shuwa-speaker-last", u.speakerId);
  $("loginMsg").textContent = "";
  location.hash = "app";
  route();
}

function openNewUser(open) {
  $("userNew").hidden = !open;
  $("userAdd").hidden = open;
  if (open) {
    [$("newSpeaker").value, $("newConsent").value] = nextIds(allUsers());
    $("newName").focus();
  }
}
$("userAdd").onclick = () => openNewUser(true);
$("userCancel").onclick = () => { openNewUser(false); $("loginMsg").textContent = ""; };

$("userDecide").onclick = async () => {
  const fail = (t) => { $("loginMsg").textContent = t; };
  const name = $("newName").value.trim(), id = $("newSpeaker").value.trim(), consent = $("newConsent").value.trim();
  if (!name) return fail("名前を入れてください（ニックネームでもかまいません）。");
  if (!ID_PATTERN.test(id)) return fail("話者IDを半角の英数字で入れてください（例：S01）。");
  if (!ID_PATTERN.test(consent)) return fail("同意IDを半角の英数字で入れてください（例：C01）。");
  if (!$("newAgreed").checked) return fail("同意をもらってから、チェックを入れてください。");
  if (allUsers().some((u) => u.speakerId === id)) return fail("その話者IDは使われています。ほかのIDにしてください。");
  const user = { speakerId: id, consentId: consent, signType: $("newSignType").value, name, updatedAt: Date.now() };
  await persistUsers([...users, user]);
  $("newName").value = ""; $("newAgreed").checked = false;
  openNewUser(false);
  await login(user);
};

// カメラを止めて、読み取りも止める（映像はどこにも送られていない）
function stopCamera() {
  cancelCapture();
  video.srcObject?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
  $("status").textContent = "カメラは止まっています。";
  $("start").hidden = false;
  $("start").disabled = false;
  const c = $("points").getContext("2d");
  c.clearRect(0, 0, $("points").width, $("points").height);
}

function quit() {
  stopCamera();
  const mine = current ? samples.filter((s) => s.speakerId === current.speakerId).length : 0;
  const lines = [
    "カメラを止めて、ログアウトしました。",
    current ? `${current.name} さんの録画 ${mine}本は、保存されています。` : "",
    folder ? "保存フォルダにも、保存ずみです。" : "（保存フォルダをつないでいないので、データはこのブラウザの中にあります。）",
  ].filter(Boolean);
  $("byeText").textContent = lines.join("　");
  current = null; guest = false;
  location.hash = "bye";
  route();
  try { window.close(); } catch { /* 自分で開いたタブでなければ閉じられない。画面の案内に従ってもらう */ }
}
$("quit").onclick = quit;
$("byeAgain").onclick = () => { location.hash = "login"; route(); };
$("byeHome").onclick = () => { location.href = "../"; };

// ---- 画面の切り替え（ログイン画面 ⇄ 読み取る・登録する…） ----
function selectTab(name) { document.querySelector(`[data-tab=${name}]`).click(); }

function showLogin() {
  stopCamera();
  $("byeView").hidden = true;
  current = null; guest = false;
  $("loginView").hidden = false;
  $("appView").hidden = true;
  $("loginMsg").textContent = "";
  render();
}

function showApp(tabName) {
  $("loginView").hidden = true;
  $("byeView").hidden = true;
  $("appView").hidden = false;
  renderUsers();
  if (tabName) selectTab(tabName);
}

function route() {
  const h = location.hash.slice(1);
  if (h === "app" && current) showApp("read");
  else if (h === "check") { guest = true; showApp("check"); }
  else if (h === "guest") { guest = true; showApp("read"); }
  else if (h === "bye" && !$("byeText").textContent) showLogin();
  else if (h === "bye") { $("loginView").hidden = true; $("appView").hidden = true; $("byeView").hidden = false; }
  else showLogin();
}
window.addEventListener("hashchange", route);
$("toLogin").onclick = () => { location.hash = "login"; route(); };
$("goCheck").onclick = () => { location.hash = "check"; route(); };
$("goGuest").onclick = () => { location.hash = "guest"; route(); };

// 言葉がどの分類か
const catOf = (w) => w.startsWith(YUBI) ? CAT_YUBI : (listItems.find((x) => x.word === w)?.cat ?? CAT_EXTRA);

function wordSelect() {
  const select = $("word"), catSelect = $("wordCat"), current = select.value;
  const count = (w) => samples.filter((s) => s.word === w).length;
  const label = (w, text) => el("option", count(w) ? `${text}（${count(w)}本）` : text, { value: w });
  const extra = words.filter((w) => catOf(w) === CAT_EXTRA);
  const listCats = [...new Set(listItems.map((x) => x.cat))];
  const cats = [...listCats, ...(listYubi.length ? [CAT_YUBI] : []), ...(extra.length || !listCats.length ? [CAT_EXTRA] : [])];

  // 分類（登録ずみの数／全体の数つき）
  const inCat = (c) => c === CAT_YUBI ? listYubi.map((y) => YUBI + y.ch) : c === CAT_EXTRA ? extra : listItems.filter((x) => x.cat === c).map((x) => x.word);
  catSelect.replaceChildren(...cats.map((c) => {
    const ws = inCat(c), done = ws.filter((w) => count(w)).length;
    return el("option", c === CAT_EXTRA ? `${c}（${ws.length}）` : `${c}（登録 ${done}/${ws.length}）`, { value: c });
  }));
  const cat = cats.includes(catPick) ? catPick : cats[0];
  catSelect.value = cat;

  // 言葉（選んだ分類の分だけ）
  if (cat === CAT_YUBI) {
    const by = new Map();
    for (const y of listYubi) { if (!by.has(y.cat)) by.set(y.cat, []); by.get(y.cat).push(y); }
    select.replaceChildren(...[...by].map(([c, items]) => {
      const g = el("optgroup", undefined, { label: c });
      g.append(...items.map((y) => label(YUBI + y.ch, y.ch)));
      return g;
    }));
  } else {
    select.replaceChildren(...inCat(cat).map((w) => label(w, w)));
  }
  if ([...select.options].some((o) => o.value === current)) select.value = current;
}

$("wordCat").onchange = () => {
  catPick = $("wordCat").value;
  localStorage.setItem("shuwa-word-cat", catPick);
  $("word").replaceChildren();   // 前の分類の言葉は残さない
  wordSelect();
};

const speakers = () => [...new Set(samples.map((s) => s.speakerId))].sort();
const message = (text) => { $("msg").textContent = text; };

function render() {
  wordSelect();
  renderUsers();
  options($("dialect"), DIALECTS);
  const who = speakers();
  options($("testSpeaker"), who);
  options($("delSpeaker"), who);
  for (const o of $("delSpeaker").options) o.textContent = `${nameOf(o.value)}（${o.value}）`;

  $("countHead").replaceChildren(row(["言葉", ...who.map(nameOf), "計", "方言別"], "th"));
  $("counts").replaceChildren(...words.map((w) => {
    const mine = samples.filter((s) => s.word === w);
    const byDialect = new Map();
    for (const s of mine) byDialect.set(dialectOf(s), (byDialect.get(dialectOf(s)) ?? 0) + 1);
    const split = byDialect.size > 1 || (byDialect.size === 1 && !byDialect.has(DIALECTS[0]))
      ? [...byDialect].map(([d, n]) => `${d.replace(/（.*）/, "")}${n}`).join("・") : "";
    return row([w, ...who.map((p) => String(mine.filter((s) => s.speakerId === p).length)), String(mine.length), split]);
  }));

  $("recent").replaceChildren(...samples.slice(-8).reverse().map((s) => {
    const actions = el("div", undefined, { className: "row" });
    if (s.video) actions.append(el("button", "見る", { onclick: () => play(s) }));
    actions.append(el("button", "消す", {
      onclick: async () => { await forget([s]); $("replay").hidden = true; await reload(); },
    }));
    return row([`${s.word}（${nameOf(s.speakerId)}・${dialectOf(s)}）`, actions]);
  }));
}

function play(sample) {
  const replay = $("replay");
  URL.revokeObjectURL(replay.src);
  replay.src = URL.createObjectURL(sample.video);
  replay.hidden = false;
  replay.play();
}

for (const button of document.querySelectorAll("[data-tab]")) {
  button.onclick = () => {
    tab = button.dataset.tab;
    document.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b === button)));
    document.querySelectorAll("[data-panel]").forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    cancelCapture();
    $("result").textContent = "";
    $("reason").textContent = "";
    message("");
  };
}

// ---- カメラと読み取り部品 ----
async function createDetectors() {
  const vision = await import(`${MEDIAPIPE}/vision_bundle.mjs`);
  const files = await vision.FilesetResolver.forVisionTasks(`${MEDIAPIPE}/wasm`);
  const make = async (Task, path, extra) => {
    const options = (delegate) => ({
      baseOptions: { modelAssetPath: `${MODELS}/${path}`, delegate },
      runningMode: "VIDEO",
      ...extra,
    });
    try { return await Task.createFromOptions(files, options("GPU")); }
    catch { return await Task.createFromOptions(files, options("CPU")); }
  };
  return {
    hand: await make(vision.HandLandmarker, "hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task", { numHands: 2 }),
    pose: await make(vision.PoseLandmarker, "pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task", { numPoses: 1 }),
  };
}

$("start").onclick = async () => {
  $("start").disabled = true;
  message("");
  try {
    $("status").textContent = "カメラの許可を待っています…";
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } }, audio: false,
    });
    await video.play();
    $("status").textContent = "読み取りの部品を読み込んでいます（初回は少しかかります）…";
    detectors ??= await createDetectors();
    $("start").hidden = true;
    requestAnimationFrame(loop);
  } catch (error) {
    console.error(error);
    video.srcObject?.getTracks().forEach((t) => t.stop());
    $("status").textContent = "カメラは止まっています。";
    message(error.name === "NotAllowedError"
      ? "カメラが許可されていません。ブラウザの設定で許可してください。"
      : "始められませんでした。インターネットにつながっているか確かめてください。");
    $("start").disabled = false;
  }
};

// 肩は大きさの基準なので、写っていないのに推測された位置は使わない。
function shouldersVisible(body) {
  const [l, r] = [body[11], body[12]];
  return [l, r].every((p) => (p.visibility ?? 0) > 0.5 && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1)
    && Math.abs(l.x - r.x) > 0.05;
}

let lastVideoTime = -1;
function loop() {
  if (!video.srcObject) return;   // カメラを止めたら、読み取りも止める
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const w = video.videoWidth, h = video.videoHeight;
    const now = performance.now();
    const px = (p) => [Math.round(p.x * w * 10) / 10, Math.round(p.y * h * 10) / 10];
    try {
      const hands = detectors.hand.detectForVideo(video, now).landmarks.map((l) => l.map(px));
      const body = detectors.pose.detectForVideo(video, now).landmarks[0];
      const pose = body && shouldersVisible(body) ? body.map(px) : null;
      const frame = { t: Math.round(now), hands, pose };
      draw(frame, w, h);
      $("status").textContent = pose ? `肩：見えています／手：${hands.length}本` : "肩が見えません。少し離れてください。";
      follow(frame, w, h);
    } catch (error) {
      console.error(error);
      message("読み取り中にエラーが起きました。ページを読み込み直してください。");
      return;
    }
  }
  requestAnimationFrame(loop);
}

function draw(frame, w, h) {
  if (canvas.width !== w) { canvas.width = w; canvas.height = h; }
  ctx.clearRect(0, 0, w, h);
  const dot = (p, color, r) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 7); ctx.fill(); };
  for (const hand of frame.hands) for (const p of hand) dot(p, "#3ee0ad", 4);
  if (frame.pose) for (const i of [0, 11, 12, 15, 16]) dot(frame.pose[i], "#ffd166", 6);
}

// ---- 1回分の区切り ----
function follow(frame, width, height) {
  const raised = frameFeatures(frame)?.raised ?? false;
  if (!raised) waitHandsDown = false;

  if (!capture) {
    if (tab === "read" && raised && !waitHandsDown && !countdown) capture = newCapture("read", frame.t);
    else return;
  }
  capture.frames.push(frame);
  capture.width = width;
  capture.height = height;
  if (raised) capture.lastRaised = frame.t;

  if (capture.lastRaised === null) {
    if (frame.t - capture.startedAt > MAX_MS) { cancelCapture(); message("手が見えませんでした。もう一度録ってください。"); }
    return;
  }
  const tooLong = frame.t - capture.startedAt > MAX_MS;
  if (frame.t - capture.lastRaised > END_AFTER_MS || tooLong) {
    waitHandsDown = tooLong;
    finishCapture();
  }
}

function newCapture(mode, startedAt, extra = {}) {
  $("badge").hidden = mode !== "record";
  return { mode, startedAt, frames: [], lastRaised: null, ...extra };
}

function cancelCapture() {
  if (capture?.recorder?.state === "recording") capture.recorder.stop();
  capture = null;
  $("badge").hidden = true;
}

async function finishCapture() {
  const done = capture;
  capture = null;
  $("badge").hidden = true;
  const videoBlob = done.recorder ? await stopRecorder(done) : null;
  const seq = toSequence(done.frames);
  if (!seq) { message("短すぎて読めませんでした。"); return; }
  message("");
  if (done.mode === "read") showReading(seq);
  else await saveSample(done, videoBlob);
}

function showReading(seq) {
  limit ??= calibrate(samples);
  const r = classify(seq, samples, { maxDist: limit, strictness: Number($("strict").value) });
  $("result").textContent = r.word ?? "分かりません";
  const form = r.word && dialectOf(r) !== DIALECTS[0] ? `／表し方：${dialectOf(r)}` : "";
  $("reason").textContent = r.word ? `自信：${r.level}${form}` : r.reason;
  const time = new Date().toLocaleTimeString("ja-JP");
  $("history").prepend(row([time, r.word ? `${r.word}（自信：${r.level}）` : "分かりません"]));
  while ($("history").children.length > 8) $("history").lastChild.remove();
}

// ---- 登録 ----
function startRecorder() {
  if (!window.MediaRecorder) return {};
  const mime = ["video/mp4", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m));
  const recorder = new MediaRecorder(video.srcObject, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.start();
  return { recorder, chunks };
}

function stopRecorder({ recorder, chunks }) {
  return new Promise((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
    recorder.stop();
  });
}

function recordForm() {
  if (!detectors) return "先に「カメラを始める」を押してください。";
  if (!current) return "録るには、ログインが必要です。右上の「ログインする」から、ユーザーを選んでください。";
  return {
    word: $("word").value,
    speakerId: current.speakerId,
    consentId: current.consentId,
    signType: current.signType,
    dialect: $("dialect").value,
    dialectNote: $("dialectNote").value.trim().slice(0, 30),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function record() {
  if (countdown || capture) return;
  const form = recordForm();
  if (typeof form === "string") { message(form); return; }
  message("");
  $("result").textContent = "";
  $("reason").textContent = "";
  countdown = true;
  for (const n of ["2", "1"]) { $("overlay").textContent = n; await sleep(800); }
  $("overlay").textContent = "";
  countdown = false;
  if (tab !== "record") return;
  capture = newCapture("record", performance.now(), { form, ...startRecorder() });
}

async function saveSample({ form, frames, width, height }, videoBlob) {
  const sample = {
    uid: crypto.randomUUID(), ...form,
    date: new Date().toLocaleDateString("sv-SE"), createdAt: Date.now(),
    width, height, frames, video: videoBlob,
  };
  sample.fileName = videoBlob ? videoName(sample) : "";
  try {
    await store("readwrite", (o) => o.put(sample));
  } catch (error) {
    console.error(error);
    message("保存できませんでした。空き容量を確かめてください。");
    return;
  }
  await mirror([sample]);
  await reload();
  const count = samples.filter((s) => s.word === form.word && s.speakerId === form.speakerId).length;
  $("result").textContent = `${form.word}：${count}本目を保存`;
}

$("record").onclick = (e) => { e.currentTarget.blur(); record(); };
document.addEventListener("keydown", (e) => {
  if (e.code !== "Space" || tab !== "record" || e.repeat) return;
  if (e.target.matches("input[type=text], select, button")) return;
  e.preventDefault();
  record();
});

$("addWord").onclick = () => {
  const word = $("newWord").value.trim();
  if (!word) return;
  if (!words.includes(word)) words.push(word);
  localStorage.setItem("shuwa-words", JSON.stringify(words));
  $("newWord").value = "";
  catPick = catOf(word);
  localStorage.setItem("shuwa-word-cat", catPick);
  render();
  $("word").value = word;
};

// ---- 確かめる ----
$("runCheck").onclick = () => {
  const who = $("testSpeaker").value;
  const out = $("checkResult");
  if (!who) { out.textContent = "先に「登録する」でデータを録ってください。"; return; }
  const r = evaluate(samples, who, Number($("strict").value));
  if (!r.total) { out.textContent = "調べられる録画がありません。同じ言葉を、ほかの人にも録ってもらってください。"; return; }
  const rate = Math.round((r.correct / r.total) * 100);
  const wordCount = new Set(r.rows.map((x) => x.expected)).size;
  const verdict = !r.crossSpeaker
    ? "1人のデータだけなので、合格判定はできません（本人の中での確認です）。"
    : wordCount < 5 || r.total < 25
      ? `参考の数字です。合格判定には、5語を各5本以上（計25本）録った人が必要です（今は${wordCount}語・${r.total}本）。`
      : rate >= 80 ? "合格です。" : "まだ合格ではありません。";
  const nodes = [
    el("div", `${rate}%`, { style: "font-size:40px;font-weight:600" }),
    el("div", `${r.total}本中 正解${r.correct}／分からない${r.unknown}／間違い${r.wrong}`),
    el("p", verdict),
  ];
  const dialects = [...new Set(r.rows.map((x) => x.dialect))];
  if (dialects.length > 1) {
    const table = el("table");
    table.append(row(["方言", "本数", "正解率"], "th"), ...dialects.map((d) => {
      const part = r.rows.filter((x) => x.dialect === d);
      return row([d, String(part.length), `${Math.round((part.filter((x) => x.got === x.expected).length / part.length) * 100)}%`]);
    }));
    nodes.push(table);
  }
  const misses = new Map();
  for (const x of r.rows) {
    if (x.got === x.expected) continue;
    const key = `${x.expected} → ${x.got ?? "分からない"}`;
    misses.set(key, (misses.get(key) ?? 0) + 1);
  }
  if (misses.size) {
    const table = el("table");
    table.append(row(["外れ方", "本数"], "th"), ...[...misses].map(([k, v]) => row([k, String(v)])));
    nodes.push(table);
  }
  out.replaceChildren(...nodes);
};

// ---- 書き出し・読み込み・削除 ----
function landmarksJson() {
  return JSON.stringify({
    version: 1,
    samples: samples.map(({ video: _v, seq: _s, ...rest }) => rest),
  });
}

function download(name, text) {
  const a = el("a", undefined, { href: URL.createObjectURL(new Blob([text], { type: "application/json" })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$("exportJson").onclick = () => {
  if (!samples.length) { message("書き出すデータがありません。"); return; }
  download("landmarks.json", landmarksJson());
};

$("exportFolder").onclick = async () => {
  if (!samples.length) { message("書き出すデータがありません。"); return; }
  if (!window.showDirectoryPicker) { message("この機能は Google Chrome で使ってください。"); return; }
  try {
    const root = await window.showDirectoryPicker({ mode: "readwrite" });
    const stamp = new Date().toLocaleString("sv-SE").replace(/[^0-9]/g, "").slice(0, 14);
    const dir = await root.getDirectoryHandle(`shuwa-data-${stamp}`, { create: true });
    const videos = await dir.getDirectoryHandle("videos", { create: true });
    const write = async (folder, name, data) => {
      const out = await (await folder.getFileHandle(name, { create: true })).createWritable();
      await out.write(data);
      await out.close();
    };
    for (const s of samples) if (s.video) await write(videos, videoName(s), s.video);
    await write(dir, "data.csv", toCsv(samples.map((s) => ({ ...s, fileName: s.video ? videoName(s) : "" }))));
    await write(dir, "landmarks.json", landmarksJson());
    message(`書き出しました：shuwa-data-${stamp}`);
  } catch (error) {
    if (error.name !== "AbortError") { console.error(error); message("書き出せませんでした。"); }
  }
};

$("importJson").onchange = async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const incoming = data.samples.filter(validSample);
    const have = new Set(samples.map((s) => s.uid));
    const fresh = incoming.filter((s) => !have.has(s.uid));
    const added = fresh.map((s) => ({ ...s, video: null, fileName: "" }));
    await store("readwrite", (o) => { for (const s of added) o.put(s); });
    await mirror(added);
    await reload();
    message(`${fresh.length}本を読み込みました。`);
  } catch (error) {
    console.error(error);
    message("このファイルは読み込めません。");
  }
  event.target.value = "";
};

$("delete").onclick = async () => {
  const who = $("delSpeaker").value;
  if (!who) return;
  const mine = samples.filter((s) => s.speakerId === who);
  if (!confirm(`${who} の録画 ${mine.length}本を消します。元に戻せません。`)) return;
  await forget(mine);
  await dropUser(who);
  if (current?.speakerId === who) current = null;
  $("replay").hidden = true;
  await reload();
  message(`${who} のデータを消しました。`);
};

// ---- 保存フォルダ ----
async function mirror(list) {
  if (!folder) return;
  try { for (const s of list) await writeSample(folder, s); }
  catch (error) {
    console.error(error);
    folderUi("error");
    message("フォルダに保存できませんでした。ブラウザの中には保存してあります。");
  }
}

async function forget(list) {
  await store("readwrite", (o) => { for (const s of list) o.delete(s.uid); });
  const gone = list.map((s) => ({ uid: s.uid, fileName: s.fileName || (s.video ? videoName(s) : "") }));
  if (folder) {
    try { for (const g of gone) await deleteFromFolder(folder, g); return; } catch (error) { console.error(error); }
  }
  if (await getMeta(db, "folder")) {   // フォルダにつながっていないときは、つながったときに消す
    const pending = (await getMeta(db, "tombstones")) ?? [];
    await setMeta(db, "tombstones", [...pending, ...gone]);
  }
}

function folderUi(state, name = "", detail = "") {
  const text = $("folderText"), btn = $("folderBtn");
  $("folderBar").dataset.state = state;
  btn.hidden = true;
  const set = (t, label, run) => { text.textContent = t; if (label) { btn.textContent = label; btn.onclick = run; btn.hidden = false; } };
  if (state === "unsupported") set("保存フォルダはGoogle Chromeで使えます。いまは、このブラウザの中にだけ保存されます。");
  else if (state === "none") set("保存フォルダが未設定です。選ぶと、データがそこに残り、次に開いたときも読み取れます。", "保存フォルダを選ぶ", chooseFolder);
  else if (state === "ask") set(`前回の保存フォルダ「${name}」を読み込みます。`, "読み込む", reopenFolder);
  else if (state === "ok") set(`保存先：フォルダ「${name}」${detail}`);
  else set("保存フォルダを開けませんでした。移動や削除をしていないか確かめてください。", "保存フォルダを選び直す", chooseFolder);
}

async function connect(handle) {
  try {
    const r = await syncFolder(db, handle);
    folder = handle;
    await reload();
    const parts = [];
    if (r.fromFolder) parts.push(`フォルダから${r.fromFolder}本を読み込みました`);
    if (r.toFolder) parts.push(`ブラウザのデータ${r.toFolder}本をフォルダに保存しました`);
    if (r.skipped) parts.push(`${r.skipped}件は読めませんでした`);
    folderUi("ok", handle.name, parts.length ? `。${parts.join("。")}。` : `（${samples.length}本）`);
  } catch (error) {
    console.error(error);
    folder = null;
    folderUi("error");
  }
}

async function chooseFolder() {
  try {
    const handle = await pickFolder();
    await setMeta(db, "folder", handle);
    await connect(handle);
  } catch (error) {
    if (error.name !== "AbortError") { console.error(error); folderUi("error"); }
  }
}

async function reopenFolder() {
  try {
    const handle = await getMeta(db, "folder");
    if (handle && await folderPermission(handle, true)) await connect(handle);
  } catch (error) { console.error(error); folderUi("error"); }
}

async function initFolder() {
  navigator.storage?.persist?.().catch(() => {});
  if (!folderSupported()) { folderUi("unsupported"); return; }
  let handle = null;
  try { handle = await getMeta(db, "folder"); } catch { /* 読めなければ未設定として扱う */ }
  if (!handle) { folderUi("none"); return; }
  try {
    if (await folderPermission(handle, false)) await connect(handle);
    else folderUi("ask", handle.name);
  } catch (error) { console.error(error); folderUi("error"); }
}
$("folderChange").onclick = chooseFolder;

fetch("../data/words.json").then((r) => (r.ok ? r.json() : [])).then((d) => {
  listItems = d.map((x) => ({ word: x.word, cat: x.cat }));
  render();
}).catch(() => { /* 単語リストがない場所（手元の確認用）では、言葉の候補が出ないだけ */ });
fetch("../data/yubimoji.json").then((r) => (r.ok ? r.json() : [])).then((d) => {
  listYubi = d.map((x) => ({ ch: x.ch, cat: x.cat }));
  render();
}).catch(() => { /* 指文字リストがない場所では、選択肢に出ないだけ */ });

await reload();
route();
await initFolder();
