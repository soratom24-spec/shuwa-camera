// 読み取りの計算部分。画面やカメラに依存しないので、node でテストできる。
//
// 1コマ = { t: ミリ秒, hands: [ [[x,y] × 21], ... ], pose: [[x,y] × 33] | null }
// 座標は画面上のピクセル（左右反転していない元の映像）。

export const STEPS = 24;          // 動きを何コマにそろえて比べるか
const WINDOW = 6;                 // 比べるときに許す時間のずれ
const HAND_DIM = 45;              // [有無, 肩からの位置xy, 鼻からの位置xy, 手の形40]
export const FRAME_DIM = HAND_DIM * 2;
const RAISED_LIMIT = 1.3;         // 肩より下に肩幅の1.3倍まで下がったら「手を下ろした」
const DEFAULT_MAX_DIST = 1.2;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (v) => Math.hypot(v[0], v[1]);

// 左右の手を、体の手首の位置（左15・右16）で割り当てる。
function assignHands(hands, pose) {
  const out = [null, null];
  const wrists = [pose[15], pose[16]];
  const list = hands.slice(0, 2).map((h) => ({
    h,
    d: wrists.map((w) => len(sub(h[0], w))),
  }));
  list.sort((a, b) => Math.min(...a.d) - Math.min(...b.d));
  for (const item of list) {
    let side = item.d[0] <= item.d[1] ? 0 : 1;
    if (out[side]) side = 1 - side;
    out[side] = item.h;
  }
  return out;
}

// 1コマを、体の大きさや立ち位置に左右されない数の並びにする。
export function frameFeatures(frame) {
  const pose = frame.pose;
  if (!pose) return null;
  const ls = pose[11], rs = pose[12], nose = pose[0];
  const scale = len(sub(ls, rs));
  if (!(scale > 1)) return null;
  const mid = [(ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2];
  const vec = new Array(FRAME_DIM).fill(0);
  let raised = false;
  assignHands(frame.hands || [], pose).forEach((hand, side) => {
    if (!hand) return;
    const o = side * HAND_DIM;
    const wrist = hand[0];
    const fromShoulder = sub(wrist, mid).map((v) => v / scale);
    const fromNose = sub(wrist, nose).map((v) => v / scale);
    const palm = len(sub(hand[9], wrist)) || 1;
    vec[o] = 1;
    vec[o + 1] = fromShoulder[0];
    vec[o + 2] = fromShoulder[1];
    vec[o + 3] = fromNose[0];
    vec[o + 4] = fromNose[1];
    for (let i = 1; i < 21; i++) {
      vec[o + 3 + i * 2] = (hand[i][0] - wrist[0]) / palm;
      vec[o + 4 + i * 2] = (hand[i][1] - wrist[1]) / palm;
    }
    if (fromShoulder[1] < RAISED_LIMIT) raised = true;
  });
  return { vec, raised };
}

// 録ったコマから「手を上げていた区間」を切り出し、決まった長さにそろえる。
// 短すぎる・手が写っていないときは null。
export function toSequence(frames) {
  const feats = frames.map((f) => ({ t: f.t, f: frameFeatures(f) })).filter((x) => x.f);
  const first = feats.findIndex((x) => x.f.raised);
  if (first < 0) return null;
  let last = feats.length - 1;
  while (!feats[last].f.raised) last--;
  const part = feats.slice(first, last + 1);
  if (part.length < 6 || part[part.length - 1].t - part[0].t < 300) return null;
  const t0 = part[0].t;
  const span = part[part.length - 1].t - t0;
  const seq = [];
  let j = 0;
  for (let i = 0; i < STEPS; i++) {
    const t = t0 + (span * i) / (STEPS - 1);
    while (j < part.length - 1 && Math.abs(part[j + 1].t - t) <= Math.abs(part[j].t - t)) j++;
    seq.push(part[j].f.vec);
  }
  return seq;
}

// 左利きの人のために、左右を入れ替えた形も作る。
export function mirrorSequence(seq) {
  return seq.map((vec) => {
    const out = new Array(FRAME_DIM).fill(0);
    for (let side = 0; side < 2; side++) {
      const from = side * HAND_DIM;
      const to = (1 - side) * HAND_DIM;
      for (let i = 0; i < HAND_DIM; i++) {
        const isX = i >= 1 && i % 2 === 1; // 1,3,5,…がx座標
        out[to + i] = isX ? -vec[from + i] : vec[from + i];
      }
    }
    return out;
  });
}

function handDistance(a, b, o) {
  if (!a[o] && !b[o]) return 0;
  if (!a[o] || !b[o]) return 1.5;
  let shoulder = 0, nose = 0, shape = 0;
  for (let i = 1; i <= 2; i++) shoulder += (a[o + i] - b[o + i]) ** 2;
  for (let i = 3; i <= 4; i++) nose += (a[o + i] - b[o + i]) ** 2;
  for (let i = 5; i < HAND_DIM; i++) shape += (a[o + i] - b[o + i]) ** 2;
  return 0.5 * Math.sqrt(shoulder) + 0.5 * Math.sqrt(nose) + 0.6 * Math.sqrt(shape / 20);
}

const frameDistance = (a, b) => handDistance(a, b, 0) + handDistance(a, b, HAND_DIM);

// 動きの速さの違いを吸収して比べる（DTW）。
export function sequenceDistance(a, b) {
  const n = a.length, m = b.length;
  let prev = new Array(m + 1).fill(Infinity);
  prev[0] = 0;
  for (let i = 1; i <= n; i++) {
    const cur = new Array(m + 1).fill(Infinity);
    for (let j = Math.max(1, i - WINDOW); j <= Math.min(m, i + WINDOW); j++) {
      cur[j] = frameDistance(a[i - 1], b[j - 1]) + Math.min(prev[j], cur[j - 1], prev[j - 1]);
    }
    prev = cur;
  }
  return prev[m] / Math.max(n, m);
}

export const COMMON_DIALECT = "共通・不明";
export const DIALECTS = [COMMON_DIALECT, "北海道", "東北", "関東", "中部", "近畿（関西）", "中国", "四国", "九州", "沖縄", "その他"];
export const dialectOf = (t) => t.dialect || COMMON_DIALECT;

// 「これより遠ければ知らない動き」の境目を、登録データのばらつきから決める。
export function calibrate(templates) {
  const nearest = [];
  for (const a of templates) {
    let best = Infinity;
    for (const b of templates) {
      if (a !== b && a.word === b.word && dialectOf(a) === dialectOf(b)) best = Math.min(best, sequenceDistance(a.seq, b.seq));
    }
    if (best < Infinity) nearest.push(best);
  }
  if (nearest.length < 4) return DEFAULT_MAX_DIST;
  nearest.sort((x, y) => x - y);
  const p95 = nearest[Math.floor((nearest.length - 1) * 0.95)];
  return Math.max(0.6, p95 * 1.35);
}

// templates = [{ word, seq }]。strictness が大きいほど「分かりません」が増える。
export function classify(seq, templates, { maxDist = DEFAULT_MAX_DIST, strictness = 1 } = {}) {
  if (!templates.length) return { word: null, reason: "登録がありません", level: null };
  const mirrored = mirrorSequence(seq);
  // 同じ言葉でも、方言ごとの表し方は別の型として比べる（混ぜると平均が悪くなる）
  const byForm = new Map();
  for (const t of templates) {
    const d = Math.min(sequenceDistance(seq, t.seq), sequenceDistance(mirrored, t.seq));
    const key = `${t.word}\u0000${dialectOf(t)}`;
    if (!byForm.has(key)) byForm.set(key, { word: t.word, dialect: dialectOf(t), ds: [] });
    byForm.get(key).ds.push(d);
  }
  const ranked = [...byForm.values()].map(({ word, dialect, ds }) => {
    ds.sort((a, b) => a - b);
    const top = ds.slice(0, 3);
    return { word, dialect, dist: top.reduce((s, v) => s + v, 0) / top.length };
  }).sort((a, b) => a.dist - b.dist);

  const best = ranked[0];
  const second = ranked.find((r) => r.word !== best.word); // 同じ言葉の別の方言とは迷わない
  const limit = maxDist / strictness;
  const margin = second ? (second.dist - best.dist) / (second.dist || 1) : 1;
  if (best.dist > limit) return { word: null, reason: "どの登録とも似ていません", level: null, ranked };
  if (margin < 0.1 * strictness) return { word: null, reason: "2つの言葉で迷っています", level: null, ranked };
  const level = margin >= 0.3 && best.dist <= limit * 0.8 ? "高" : "中";
  return { word: best.word, dialect: best.dialect, level, ranked };
}

// 合格判定：テストする人のデータを、ほかの人のデータだけで読めるか。
// 話者が1人しかいないときは、その人の中で1本ずつ抜いて調べる（合格判定には使えない）。
export function evaluate(samples, testSpeaker, strictness = 1) {
  const others = samples.filter((s) => s.speakerId !== testSpeaker);
  const mine = samples.filter((s) => s.speakerId === testSpeaker);
  const crossSpeaker = others.length > 0;
  const fixedLimit = crossSpeaker ? calibrate(others) : calibrate(mine);
  const trained = new Set((crossSpeaker ? others : mine).map((s) => s.word));
  const rows = [];
  for (const s of mine) {
    const templates = crossSpeaker ? others : mine.filter((x) => x !== s);
    if (!trained.has(s.word) || !templates.some((t) => t.word === s.word)) continue;
    const r = classify(s.seq, templates, { maxDist: fixedLimit, strictness });
    rows.push({ expected: s.word, got: r.word, dialect: dialectOf(s) });
  }
  const correct = rows.filter((r) => r.got === r.expected).length;
  const unknown = rows.filter((r) => r.got === null).length;
  return { crossSpeaker, total: rows.length, correct, unknown, wrong: rows.length - correct - unknown, rows };
}

export function toCsv(samples) {
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@]/.test(s)) s = "'" + s; // 表計算ソフトで式として実行されないように
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["ファイル名", "日本語訳", "話者ID", "手話の種類", "方言", "方言のメモ", "収録日", "同意ID"];
  const lines = samples.map((s) =>
    [s.fileName, s.word, s.speakerId, s.signType, dialectOf(s), s.dialectNote, s.date, s.consentId].map(cell).join(","));
  return "﻿" + [head.join(","), ...lines].join("\r\n") + "\r\n";
}
