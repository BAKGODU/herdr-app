// HERDR ko: 오피스가 없는 윈도우에서 pptx 를 슬라이드마다 한 쪽짜리 HTML 로 그립니다. 전역 JSZip 만 씁니다.
// documents.js 가 창 없는 Edge 의 빈 페이지에서 띄워 PDF 로 인쇄합니다.
// 쓰는 법: const { width, height, slides } = await renderPptx(bytes, root)
//   부르는 쪽이 @page { size: <width>px <height>px; margin: 0 } 를 넣고 인쇄합니다.
// 받은 파일은 믿을 수 없는 자료로 다룹니다. 글은 textContent 로만, 그림은 data: 주소로만 넣고 네트워크를 쓰지 않습니다.
(() => {
"use strict";

const LIMIT = { xml: 32 << 20, image: 64 << 20, slides: 300, shapes: 20000, nodes: 500000, entries: 20000, depth: 24 };
const EMU = 9525; // 1px(96dpi)의 EMU 값입니다.
const FALLBACK_FONTS = '"Malgun Gothic","Apple SD Gothic Neo",sans-serif';
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", jpe: "image/jpeg", jfif: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp" };
const CJK = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;

// ── XML 읽기 도우미 ── 이름공간 접두(p: · a: · dsp:)는 가리지 않고 localName 으로 찾습니다.
const kids = (node, name) => node ? [...node.children].filter(e => e.localName === name) : [];
const kid = (node, ...path) => path.reduce((at, name) => at && [...at.children].find(e => e.localName === name), node) || null;
const deep = (node, name) => node ? [...node.getElementsByTagNameNS("*", name)] : [];
const attr = (node, name) => node?.getAttribute(name) ?? null;
const num = (node, name, fallback = 0) => { const v = parseFloat(attr(node, name)); return Number.isFinite(v) ? Math.max(-1e9, Math.min(1e9, v)) : fallback; };
const flag = (node, name, fallback = false) => { const v = attr(node, name); return v === null ? fallback : /^(1|true|on)$/.test(v); };
const relId = (node, name) => node ? [...node.attributes].find(a => a.localName === name && /\/relationships$/.test(a.namespaceURI || ""))?.value : undefined;
const pick = (list, read) => { for (const item of list) { const v = read(item); if (v !== null && v !== undefined) return v; } return null; };
const round = v => Math.round(v * 100) / 100;

// mc:AlternateContent 를 풀어 자식을 돌려줍니다. 새 형식(Choice)을 못 그리면 대체본(Fallback)을 씁니다.
const drawable = node => /^(sp|pic|cxnSp|grpSp|r|br|fld)$/.test(node.localName) || (node.localName === "graphicFrame" && (deep(node, "tbl").length || deep(node, "relIds").length));
const expand = node => node ? [...node.children].flatMap(child => {
  if (child.localName !== "AlternateContent") return [child];
  const choice = kid(child, "Choice"), fallback = kid(child, "Fallback");
  const useChoice = choice && ([...choice.children].every(drawable) || !fallback?.children.length);
  return [...((useChoice ? choice : fallback)?.children ?? [])];
}) : [];

// 창 없이 인쇄할 때의 가상 시간은 Blob · FileReader 를 기다려 주지 않아, 바이트를 직접 잇고 바꿉니다.
function join(chunks) {
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}
function base64(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 24576) out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)))); // 3 의 배수라 조각을 그대로 이을 수 있습니다.
  return out.join("");
}

// ── zip 꾸러미 ── 압축을 풀며 실제로 나온 크기를 세어 한도를 넘으면 멈춥니다.
function openPackage(zip) {
  const left = { xml: LIMIT.xml, image: LIMIT.image }, images = new Map(), parts = new Map();

  const inflate = (path, kind) => new Promise((done, fail) => {
    const file = zip.file(path), chunks = [];
    if (!file) return fail(new Error("파일이 없습니다: " + path));
    if ((file._data?.uncompressedSize ?? 0) > left[kind]) return fail(new Error("크기 한도를 넘었습니다"));
    const stream = file.internalStream("uint8array");
    stream.on("data", chunk => {
      left[kind] -= chunk.length;
      if (left[kind] >= 0) chunks.push(chunk);
      else { stream.pause(); chunks.length = 0; fail(new Error("크기 한도를 넘었습니다")); }
    }).on("error", fail).on("end", () => done(join(chunks))).resume();
  });

  async function xml(path) {
    const bytes = await inflate(path, "xml");
    const code = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
    const text = new TextDecoder(code).decode(bytes);
    if (/<!DOCTYPE/i.test(text)) throw new Error("DOCTYPE 이 든 XML 은 읽지 않습니다");
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("XML 이 깨졌습니다: " + path);
    return doc.documentElement;
  }

  // 관계 주소는 zip 안의 ppt/ 아래만 따르고, 외부 주소는 버립니다.
  function resolve(from, target) {
    const out = target.startsWith("/") ? [] : from.split("/").slice(0, -1);
    for (const piece of target.split("/")) {
      if (piece === "..") { if (!out.length) return null; out.pop(); } else if (piece && piece !== ".") out.push(piece);
    }
    return out[0] === "ppt" ? out.join("/") : null;
  }

  function image(path) {
    if (!images.has(path)) images.set(path, (async () => {
      const type = MIME[path.split(".").pop().toLowerCase()];
      if (!type) return null; // emf · wmf · tiff 는 브라우저가 못 그립니다.
      return `data:${type};base64,` + base64(await inflate(path, "image"));
    })().catch(() => null));
    return images.get(path);
  }

  // 부품 하나와 그 관계를 읽습니다. nested 면 차트 · 다이어그램 부품까지 한 단계만 더 읽습니다(서로 물린 관계로 멈추지 않게).
  function part(path, nested = false) {
    const key = path + (nested ? "+" : "");
    if (!parts.has(key)) parts.set(key, (async () => {
      const root = await xml(path), rels = new Map();
      const relsPath = path.replace(/([^/]+)$/, "_rels/$1.rels");
      const list = zip.file(relsPath) ? await xml(relsPath).catch(() => null) : null;
      for (const node of kids(list, "Relationship")) {
        const target = attr(node, "TargetMode") === "External" ? null : resolve(path, attr(node, "Target") || "");
        if (!target) continue;
        const rel = { type: (attr(node, "Type") || "").split("/").pop(), target };
        if (rel.type === "image") rel.data = await image(target);
        if (nested && /^(chart|diagramData|diagramDrawing)$/.test(rel.type)) rel.part = await part(target).catch(() => null);
        rels.set(attr(node, "Id"), rel);
      }
      return { root, rels, find: type => [...rels.values()].find(r => r.type === type)?.target };
    })());
    return parts.get(key);
  }
  return { part };
}

// ── 색 ── [r, g, b, a] (0~255, a 는 0~1) 로 다룹니다.
const css = c => `rgba(${c.slice(0, 3).map(v => Math.round(Math.max(0, Math.min(255, v)))).join(",")},${round(c[3])})`;
const hex = v => /^[0-9a-f]{6}$/i.test(v || "") ? [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16)).concat(1) : null;
const toLinear = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const fromLinear = v => 255 * ((v = Math.max(0, Math.min(1, v))) <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const canvas = document.createElement("canvas").getContext("2d");

function named(value) { // prstClr 이름은 CSS 색 이름과 거의 같아 캔버스에 풀게 합니다(dkBlue → darkblue).
  canvas.fillStyle = "#000000";
  canvas.fillStyle = String(value).replace(/^dk/, "dark").replace(/^lt/, "light").replace(/^med(?=[A-Z])/, "medium");
  return hex(String(canvas.fillStyle).slice(1)) || [0, 0, 0, 1];
}
function toHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, d / (1 - Math.abs(2 * l - 1)), l];
}
function fromHsl(h, s, l) {
  s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
  const at = n => { const k = (n + ((h % 1 + 1) % 1) * 12) % 12; return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return [at(0), at(8), at(4)];
}
// holder 안의 첫 색 요소를 풉니다. ph 는 테마 서식의 phClr 자리에 들어갈 색입니다.
function colorOf(holder, ctx, ph) {
  const node = holder && [...holder.children].find(e => /Clr$/.test(e.localName));
  if (!node) return null;
  const val = attr(node, "val"), kind = node.localName;
  let c = kind === "srgbClr" ? hex(val)
    : kind === "schemeClr" ? (val === "phClr" ? ph : ctx.colors[ctx.map[val] ?? val])
    : kind === "sysClr" ? hex(attr(node, "lastClr")) || (/^window$/i.test(val) ? [255, 255, 255, 1] : [0, 0, 0, 1])
    : kind === "prstClr" ? named(val)
    : kind === "scrgbClr" ? ["r", "g", "b"].map(n => fromLinear(num(node, n) / 1e5)).concat(1)
    : kind === "hslClr" ? [...fromHsl(num(node, "hue") / 216e5, num(node, "sat") / 1e5, num(node, "lum") / 1e5), 1] : null;
  if (!c) return null;
  c = [...c];
  for (const mod of node.children) {
    const v = num(mod, "val") / 1e5, name = mod.localName, part = /^(hue|sat|lum)(Mod|Off)$/.exec(name);
    if (name === "alpha") c[3] = v;
    else if (name === "alphaMod") c[3] *= v;
    else if (name === "shade") c = [...c.slice(0, 3).map(x => fromLinear(toLinear(x) * v)), c[3]];
    else if (name === "tint") c = [...c.slice(0, 3).map(x => fromLinear(toLinear(x) * v + 1 - v)), c[3]];
    else if (part) {
      const hsl = toHsl(c), i = ["hue", "sat", "lum"].indexOf(part[1]);
      hsl[i] = part[2] === "Mod" ? hsl[i] * v : hsl[i] + (i ? v : num(mod, "val") / 216e5);
      c = [...fromHsl(...hsl), c[3]];
    }
  }
  return c;
}

// ── 채우기 · 선 ──
const GRAY = { kind: "solid", color: [128, 128, 128, 0.18] };
const rectOf = node => ["l", "t", "r", "b"].map(n => num(node, n) / 1e5);
// parent 의 자식에서 채우기를 찾습니다. 없으면 null(위 단계에서 물려받음)입니다.
function fillOf(parent, ctx, ph) {
  const node = parent && [...parent.children].find(e => /^(noFill|solidFill|gradFill|blipFill|pattFill|grpFill)$/.test(e.localName));
  if (!node) return null;
  switch (node.localName) {
    case "solidFill": { const color = colorOf(node, ctx, ph); return color ? { kind: "solid", color } : null; }
    case "gradFill": {
      const stops = kids(kid(node, "gsLst"), "gs").map(gs => [num(gs, "pos") / 1e5, colorOf(gs, ctx, ph)]).filter(s => s[1]).sort((a, b) => a[0] - b[0]);
      return stops.length ? { kind: "grad", stops, angle: num(kid(node, "lin"), "ang") / 6e4, center: kid(node, "path") && rectOf(kid(node, "path", "fillToRect")) } : null;
    }
    case "blipFill": {
      const blip = kid(node, "blip"), data = ctx.rels.get(relId(blip, "embed"))?.data;
      return data ? { kind: "image", data, crop: rectOf(kid(node, "srcRect")), fit: rectOf(kid(node, "stretch", "fillRect")), alpha: num(kid(blip, "alphaModFix"), "amt", 1e5) / 1e5 } : GRAY;
    }
    case "pattFill": { // 무늬는 두 색을 섞은 한 색으로 대신합니다.
      const fg = colorOf(kid(node, "fgClr"), ctx, ph) || [0, 0, 0, 1], bg = colorOf(kid(node, "bgClr"), ctx, ph) || [255, 255, 255, 1];
      const part = (parseInt((attr(node, "prst") || "").replace(/^pct/, ""), 10) || 40) / 100;
      return { kind: "solid", color: fg.map((v, i) => v * part + bg[i] * (1 - part)) };
    }
    case "grpFill": return ctx.groupFill || { kind: "none" };
    default: return { kind: "none" };
  }
}
// 테마 서식표의 idx 번째 채우기입니다(1001 부터는 배경 채우기).
function themeFill(ref, ctx) {
  const idx = num(ref, "idx");
  if (!ref || !idx) return null;
  const node = kid(ctx.format, idx > 1000 ? "bgFillStyleLst" : "fillStyleLst")?.children[(idx > 1000 ? idx - 1000 : idx) - 1];
  return node ? fillOf({ children: [node] }, { ...ctx, rels: ctx.themeRels }, colorOf(ref, ctx)) : null;
}
// 테마 선 → 물려받은 선 → 도형 자신의 선 순으로 덮습니다. lines 는 앞이 우선입니다.
function lineOf(lines, ref, ctx) {
  const idx = num(ref, "idx"), base = idx ? kid(ctx.format, "lnStyleLst")?.children[idx - 1] : null;
  const all = [...lines.filter(Boolean), base].filter(Boolean);
  const fill = pick(all, ln => fillOf(ln, ctx, ref && colorOf(ref, ctx)));
  if (!fill || fill.kind === "none" || fill.kind === "image") return null;
  const end = name => { const type = pick(all, ln => attr(kid(ln, name), "type")); return type && type !== "none" ? type : null; };
  return { color: fill.color || fill.stops[0][1], width: Math.max(0.5, (pick(all, ln => attr(ln, "w") && num(ln, "w")) ?? EMU) / EMU),
    dash: pick(all, ln => attr(kid(ln, "prstDash"), "val")) || "solid", head: end("headEnd"), tail: end("tailEnd") };
}

// ── 도형 모양 ── { d: SVG path, inset: 글 영역의 안쪽 여백 [왼 · 위 · 오른 · 아래], open: 채우지 않는 선 모양 } 을 돌려줍니다.
const poly = points => points.map((p, i) => (i ? "L" : "M") + round(p[0]) + " " + round(p[1])).join("") + "Z";
const path = (text, ...v) => { let i = 0; return text.replace(/\?/g, () => round(v[i++])); };
const oval = (x, y, rx, ry, sweep = 1) => path(`M? ?A? ? 0 1 ${sweep} ? ?A? ? 0 1 ${sweep} ? ?Z`, x - rx, y, rx, ry, x + rx, y, rx, ry, x - rx, y);
// 60000 분의 1도 각도로 그리는 타원 호입니다. 지금 점에서 이어 그린 조각과 끝점을 돌려줍니다.
function arc(x, y, rx, ry, start, sweep) {
  const rad = a => { const t = a / 6e4 * Math.PI / 180; return Math.atan2(rx * Math.sin(t), ry * Math.cos(t)); };
  const full = Math.abs(sweep) >= 216e5, a = rad(start), b = rad(start + (full ? 108e5 : sweep));
  const cx = x - rx * Math.cos(a), cy = y - ry * Math.sin(a), ex = cx + rx * Math.cos(b), ey = cy + ry * Math.sin(b), dir = sweep > 0 ? 1 : 0;
  const d = path(`A? ? 0 ${!full && Math.abs(sweep) > 108e5 ? 1 : 0} ${dir} ? ?`, rx, ry, ex, ey);
  return full ? { d: d + path(`A? ? 0 0 ${dir} ? ?`, rx, ry, x, y), x, y } : { d, x: ex, y: ey };
}
const rounded = (w, h, r) => ({ d: path("M? 0H?A? ? 0 0 1 ? ?V?A? ? 0 0 1 ? ?H?A? ? 0 0 1 0 ?V?A? ? 0 0 1 ? 0Z", r, w - r, r, r, w, r, h - r, r, r, w - r, h, r, r, r, h - r, r, r, r, r), inset: Array(4).fill(r * 0.29) });
const arrow = (w, h, a) => { // 오른쪽 화살표의 점들입니다. 다른 방향은 이 점을 뒤집거나 돌려 만듭니다.
  const t = h * a("adj1", 0.5) / 2, x = w - Math.min(w, Math.min(w, h) * a("adj2", 0.5)), m = h / 2;
  return [[0, m - t], [x, m - t], [x, 0], [w, m], [x, h], [x, m + t], [0, m + t]];
};
const brace = (w, h, right, curly) => {
  const x = v => right ? w - v : v, r = Math.min(w, h) * 0.08333, m = w / 2;
  return { open: true, d: curly
    ? path("M? ?Q? ? ? ?V?Q? ? ? ?Q? ? ? ?V?Q? 0 ? 0", x(w), h, x(m), h, x(m), h - r, h / 2 + r, x(m), h / 2, x(0), h / 2, x(m), h / 2, x(m), h / 2 - r, r, x(m), x(w))
    : path("M? ?Q? ? ? ?V?Q? 0 ? 0", x(w), h, x(0), h, x(0), h - r, r, x(0), x(w)) };
};
const CLOUD = [[6753, 9190, -11429249, 7426832], [5333, 7265, -8646143, 5396714], [4365, 5945, -8748475, 5983381], [4857, 6595, -7859164, 7034504], [5333, 7273, -4722533, 6541615], [6775, 9220, -2776035, 7816140], [5785, 7867, 37501, 6842000], [6752, 9215, 1347096, 6910353], [7720, 10543, 3974558, 4542661], [4360, 5918, -16496525, 8804134], [4345, 5945, -14809710, 9151131]];

// 모양 함수의 인자: w · h 크기, s 짧은 변, a(이름, 기본값) 조절 값입니다.
const PRESET = {
  rect: (w, h) => ({ d: poly([[0, 0], [w, 0], [w, h], [0, h]]) }),
  roundRect: (w, h, s, a) => rounded(w, h, s * Math.min(0.5, a("adj", 0.16667))),
  flowChartTerminator: (w, h, s) => rounded(w, h, s / 2),
  round2SameRect: (w, h, s, a) => { const r = s * Math.min(0.5, a("adj1", 0.16667)); return { d: path("M0 ?V?A? ? 0 0 1 ? 0H?A? ? 0 0 1 ? ?V?Z", h, r, r, r, r, w - r, r, r, w, r, h) }; },
  ellipse: (w, h) => ({ d: oval(w / 2, h / 2, w / 2, h / 2), inset: [w * 0.146, h * 0.146, w * 0.146, h * 0.146] }),
  donut: (w, h, s, a) => { const r = s * Math.min(0.5, a("adj", 0.25)); return { d: oval(w / 2, h / 2, w / 2, h / 2) + oval(w / 2, h / 2, w / 2 - r, h / 2 - r, 0), inset: [w * 0.146, h * 0.146, w * 0.146, h * 0.146] }; },
  triangle: (w, h, s, a) => ({ d: poly([[w * a("adj", 0.5), 0], [w, h], [0, h]]), inset: [w * a("adj", 0.5) / 2, h / 2, w * (1 - a("adj", 0.5)) / 2, 0] }),
  rtTriangle: (w, h) => ({ d: poly([[0, 0], [w, h], [0, h]]), inset: [w / 12, h * 7 / 12, w * 5 / 12, h / 12] }),
  diamond: (w, h) => ({ d: poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]), inset: [w / 4, h / 4, w / 4, h / 4] }),
  parallelogram: (w, h, s, a) => { const x = Math.min(w, s * a("adj", 0.25)); return { d: poly([[x, 0], [w, 0], [w - x, h], [0, h]]), inset: [x / 2, h * 0.1, x / 2, h * 0.1] }; },
  trapezoid: (w, h, s, a) => { const x = Math.min(w / 2, s * a("adj", 0.25)); return { d: poly([[x, 0], [w - x, 0], [w, h], [0, h]]), inset: [x * 0.6, h * 0.15, x * 0.6, 0] }; },
  hexagon: (w, h, s, a) => { const x = Math.min(w / 2, s * a("adj", 0.25)); return { d: poly([[0, h / 2], [x, 0], [w - x, 0], [w, h / 2], [w - x, h], [x, h]]), inset: [x * 0.7, h * 0.12, x * 0.7, h * 0.12] }; },
  octagon: (w, h, s, a) => { const x = s * a("adj", 0.29289); return { d: poly([[x, 0], [w - x, 0], [w, x], [w, h - x], [w - x, h], [x, h], [0, h - x], [0, x]]), inset: Array(4).fill(x / 2) }; },
  pentagon: (w, h) => ({ d: poly([[w / 2, 0], [w, h * 0.382], [w * 0.809, h], [w * 0.191, h], [0, h * 0.382]]), inset: [w * 0.19, h * 0.22, w * 0.19, 0] }),
  star5: (w, h) => ({ d: poly([...Array(10).keys()].map(k => { const r = k % 2 ? 0.38196 : 1, t = (k * 36 - 90) * Math.PI / 180; return [w / 2 * (1 + 1.05146 * r * Math.cos(t)), h / 2 * 1.10557 * (1 + r * Math.sin(t))]; })), inset: [w * 0.31, h * 0.38, w * 0.31, h * 0.24] }),
  plus: (w, h, s, a) => { const x = s * a("adj", 0.25); return { d: poly([[x, 0], [w - x, 0], [w - x, x], [w, x], [w, h - x], [w - x, h - x], [w - x, h], [x, h], [x, h - x], [0, h - x], [0, x], [x, x]]) }; },
  rightArrow: (w, h, s, a) => ({ d: poly(arrow(w, h, a)), inset: [0, h * (1 - a("adj1", 0.5)) / 2, s * a("adj2", 0.5) / 2, h * (1 - a("adj1", 0.5)) / 2] }),
  leftArrow: (w, h, s, a) => ({ d: poly(arrow(w, h, a).map(p => [w - p[0], p[1]])), inset: [s * a("adj2", 0.5) / 2, h * (1 - a("adj1", 0.5)) / 2, 0, h * (1 - a("adj1", 0.5)) / 2] }),
  downArrow: (w, h, s, a) => ({ d: poly(arrow(h, w, a).map(p => [p[1], p[0]])), inset: [w * (1 - a("adj1", 0.5)) / 2, 0, w * (1 - a("adj1", 0.5)) / 2, s * a("adj2", 0.5) / 2] }),
  upArrow: (w, h, s, a) => ({ d: poly(arrow(h, w, a).map(p => [p[1], h - p[0]])), inset: [w * (1 - a("adj1", 0.5)) / 2, s * a("adj2", 0.5) / 2, w * (1 - a("adj1", 0.5)) / 2, 0] }),
  leftRightArrow: (w, h, s, a) => { const half = arrow(w / 2, h, a).slice(1, -1).map(p => [p[0] + w / 2, p[1]]); return { d: poly([...half, ...half.map(p => [w - p[0], h - p[1]])]) }; },
  chevron: (w, h, s, a) => { const x = Math.min(w, s * a("adj", 0.5)); return { d: poly([[0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h], [x, h / 2]]), inset: [x, 0, x, 0] }; },
  homePlate: (w, h, s, a) => { const x = Math.min(w, s * a("adj", 0.5)); return { d: poly([[0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h]]), inset: [0, 0, x / 2, 0] }; },
  can: (w, h, s, a) => { const y = Math.min(h / 2, s * a("adj", 0.25) / 2); return { d: path("M0 ?A? ? 0 0 1 ? ?V?A? ? 0 0 1 0 ?ZM? ?A? ? 0 0 1 0 ?", y, w / 2, y, w, y, h - y, w / 2, y, h - y, w, y, w / 2, y, y), inset: [0, y * 2, 0, y] }; },
  heart: (w, h) => ({ d: path("M? ?C? ? ? ? ? ?C? ? ? ? ? ?Z", w / 2, h / 4, w * 0.7083, -h / 3, w * 1.5208, h / 4, w / 2, h, -w * 0.5208, h / 4, w * 0.2917, -h / 3, w / 2, h / 4), inset: [w * 0.17, h / 4, w * 0.17, h / 3] }),
  cloud: (w, h) => { let x = 3900 / 43200 * w, y = 14370 / 43200 * h, d = path("M? ?", x, y); for (const [rx, ry, st, sw] of CLOUD) { const next = arc(x, y, rx / 43200 * w, ry / 43200 * h, st, sw); d += next.d; ({ x, y } = next); } return { d: d + "Z", inset: [w * 0.12, h * 0.17, w * 0.16, h * 0.18] }; },
  wedgeRectCallout: (w, h, s, a) => { // 말풍선: 꼬리가 향하는 변에 꼬리 끝점을 끼워 넣습니다.
    const dx = a("adj1", -0.20833), dy = a("adj2", 0.625), tip = [w * (0.5 + dx), h * (0.5 + dy)], p = [[0, 0], [w, 0], [w, h], [0, h]];
    const side = Math.abs(dy) >= Math.abs(dx) ? (dy < 0 ? 0 : 2) : dx > 0 ? 1 : 3, near = (side % 2 ? dy : dx) < 0 ? 0.29 : 0.71, from = p[side], to = p[(side + 1) % 4];
    const at = t => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t], mid = side > 1 ? 1 - near : near;
    return { d: poly([...p.slice(0, side + 1), at(mid - 0.12), tip, at(mid + 0.12), ...p.slice(side + 1)]) };
  },
  arc: (w, h, s, a) => { const [st, en] = [a("adj1", 162) * 1e5, a("adj2", 0) * 1e5], t = st / 6e4 * Math.PI / 180, q = Math.atan2(w * Math.sin(t), h * Math.cos(t)), x = w / 2 * (1 + Math.cos(q)), y = h / 2 * (1 + Math.sin(q)); return { open: true, d: path("M? ?", x, y) + arc(x, y, w / 2, h / 2, st, (en - st + 432e5) % 216e5 || 216e5).d }; },
  pie: (w, h, s, a) => { const piece = PRESET.arc(w, h, s, (name, v) => a(name, name === "adj1" ? 0 : 162)); return { d: piece.d + path("L? ?Z", w / 2, h / 2) }; },
  leftBrace: (w, h) => brace(w, h, false, true), rightBrace: (w, h) => brace(w, h, true, true),
  leftBracket: (w, h) => brace(w, h, false, false), rightBracket: (w, h) => brace(w, h, true, false),
  line: (w, h) => ({ open: true, d: path("M0 0L? ?", w, h) }),
  bentConnector2: (w, h) => ({ open: true, d: path("M0 0H?V?", w, h) }),
  bentConnector3: (w, h, s, a) => ({ open: true, d: path("M0 0H?V?H?", w * a("adj1", 0.5), h, w) }),
  curvedConnector2: (w, h) => ({ open: true, d: path("M0 0Q? 0 ? ?", w, w, h) }),
  curvedConnector3: (w, h, s, a) => { const x = w * a("adj1", 0.5); return { open: true, d: path("M0 0Q? 0 ? ?Q? ? ? ?", x, x, h / 2, x, h, w, h) }; },
};
const SAME = { flowChartDecision: "diamond", flowChartAlternateProcess: "roundRect", flowChartInputOutput: "parallelogram", flowChartMagneticDisk: "can", flowChartPreparation: "hexagon", flowChartConnector: "ellipse", wedgeRoundRectCallout: "wedgeRectCallout", mathPlus: "plus", straightConnector1: "line", lineInv: "line",
  bentConnector4: "bentConnector3", bentConnector5: "bentConnector3", curvedConnector4: "curvedConnector3", curvedConnector5: "curvedConnector3" };

// 도형 식(gd)의 값을 풉니다. names 에 이름마다 값을 쌓습니다.
function guides(list, names) {
  const val = t => names.has(t) ? names.get(t) : parseFloat(t) || 0, rad = a => a / 6e4 * Math.PI / 180;
  for (const gd of list) {
    const [op, ...rest] = (attr(gd, "fmla") || "").trim().split(/\s+/), [x, y, z] = rest.map(val);
    const v = { val: () => x, "*/": () => x * y / z, "+-": () => x + y - z, "+/": () => (x + y) / z, "?:": () => x > 0 ? y : z, abs: () => Math.abs(x), max: () => Math.max(x, y), min: () => Math.min(x, y),
      pin: () => Math.max(x, Math.min(y, z)), mod: () => Math.hypot(x, y, z), sqrt: () => Math.sqrt(x), sin: () => x * Math.sin(rad(y)), cos: () => x * Math.cos(rad(y)), tan: () => x * Math.tan(rad(y)),
      at2: () => Math.atan2(y, x) * 180 / Math.PI * 6e4, cat2: () => x * Math.cos(Math.atan2(z, y)), sat2: () => x * Math.sin(Math.atan2(z, y)) }[op]?.();
    names.set(attr(gd, "name"), Number.isFinite(v) ? v : 0);
  }
  return val;
}
function customGeometry(node, w, h) {
  const W = w * EMU, H = h * EMU, s = Math.min(W, H), names = new Map(Object.entries({ l: 0, t: 0, r: W, b: H, w: W, h: H, hc: W / 2, vc: H / 2, ss: s, wd2: W / 2, hd2: H / 2, cd4: 54e5, cd2: 108e5, "3cd4": 162e5 }));
  const val = guides([...kids(kid(node, "avLst"), "gd"), ...kids(kid(node, "gdLst"), "gd")], names);
  const paths = kids(kid(node, "pathLst"), "path").map(p => {
    const sx = w / (num(p, "w") || W || 1), sy = h / (num(p, "h") || H || 1);
    let x = 0, y = 0, d = "";
    for (const step of p.children) {
      const pts = kids(step, "pt").flatMap(pt => [val(attr(pt, "x")) * sx, val(attr(pt, "y")) * sy]), letter = { moveTo: "M", lnTo: "L", cubicBezTo: "C", quadBezTo: "Q" }[step.localName];
      if (letter && pts.length) { d += letter + pts.map(round).join(" "); [x, y] = pts.slice(-2); }
      else if (step.localName === "arcTo") { const next = arc(x, y, val(attr(step, "wR")) * sx, val(attr(step, "hR")) * sy, val(attr(step, "stAng")), val(attr(step, "swAng"))); d += next.d; ({ x, y } = next); }
      else if (step.localName === "close") d += "Z";
    }
    return { d, open: attr(p, "fill") === "none", bare: !flag(p, "stroke", true) };
  });
  return { paths };
}
function geometryOf(spPrs, w, h) {
  const node = pick(spPrs, e => kid(e, "custGeom") || kid(e, "prstGeom"));
  if (node?.localName === "custGeom") return customGeometry(node, w, h);
  const name = attr(node, "prst") || "rect", adjust = new Map(kids(kid(node, "avLst"), "gd").map(gd => [attr(gd, "name"), parseFloat((attr(gd, "fmla") || "").replace("val", ""))]));
  const a = (key, fallback) => { const v = adjust.get(key) ?? (key === "adj" ? adjust.get("adj1") : undefined); return Number.isFinite(v) ? v / 1e5 : fallback; };
  const make = Object.hasOwn(PRESET, name) ? PRESET[name] : Object.hasOwn(SAME, name) ? PRESET[SAME[name]] : PRESET.rect;
  const shape = make(w, h, Math.min(w, h), a);
  return { paths: [shape], inset: shape.inset };
}

// ── 화면 요소 만들기 ──
let nodes = 0, shapes = 0, serial = 0;
const count = () => { if (++nodes > LIMIT.nodes) throw new Error("요소 한도를 넘었습니다"); };
function el(tag, style, parent) { count(); const node = document.createElement(tag); Object.assign(node.style, style); parent?.append(node); return node; }
function svg(tag, attrs, parent) { count(); const node = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) node.setAttribute(k, v); parent?.append(node); return node; }
const px = v => round(v) + "px";
const boxStyle = f => ({ position: "absolute", left: px(f.x), top: px(f.y), width: px(f.w), height: px(f.h), transform: f.rot ? `rotate(${round(f.rot)}deg)` : "" });

function paint(host, w, h, geometry, fill, line, flip = {}) {
  const canvasBox = svg("svg", { width: Math.max(1, round(w)), height: Math.max(1, round(h)) }, host);
  Object.assign(canvasBox.style, { position: "absolute", left: 0, top: 0, overflow: "visible" });
  const g = svg("g", { transform: flip.flipH || flip.flipV ? `translate(${flip.flipH ? round(w) : 0} ${flip.flipV ? round(h) : 0}) scale(${flip.flipH ? -1 : 1} ${flip.flipV ? -1 : 1})` : null }, canvasBox);
  let color = "none";
  if (fill?.kind === "solid") color = css(fill.color);
  if (fill?.kind === "grad") {
    const id = "pptx-" + ++serial, t = fill.angle * Math.PI / 180, half = Math.abs(w / 2 * Math.cos(t)) + Math.abs(h / 2 * Math.sin(t)), c = fill.center;
    const cx = c && w * (c[0] + 1 - c[2]) / 2, cy = c && h * (c[1] + 1 - c[3]) / 2; // 가운데가 도형 밖일 수도 있어, 가장 먼 모서리까지를 반지름으로 둡니다.
    const node = c ? svg("radialGradient", { id, gradientUnits: "userSpaceOnUse", cx: round(cx), cy: round(cy), r: round(Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy))) }, g)
      : svg("linearGradient", { id, gradientUnits: "userSpaceOnUse", x1: round(w / 2 - half * Math.cos(t)), y1: round(h / 2 - half * Math.sin(t)), x2: round(w / 2 + half * Math.cos(t)), y2: round(h / 2 + half * Math.sin(t)) }, g);
    for (const [at, stop] of fill.stops) svg("stop", { offset: round(at), "stop-color": css([...stop.slice(0, 3), 1]), "stop-opacity": round(stop[3]) }, node);
    color = `url(#${id})`;
  }
  for (const shape of geometry.paths) {
    if (fill?.kind === "image" && !shape.open) {
      const id = "pptx-" + ++serial, [l, t, r, b] = fill.crop, [fl, ft, fr, fb] = fill.fit;
      const iw = w * (1 - fl - fr) / Math.max(0.001, 1 - l - r), ih = h * (1 - ft - fb) / Math.max(0.001, 1 - t - b);
      svg("path", { d: shape.d }, svg("clipPath", { id }, g));
      svg("image", { href: fill.data, x: round(w * fl - l * iw), y: round(h * ft - t * ih), width: round(iw), height: round(ih), preserveAspectRatio: "none", opacity: fill.alpha < 1 ? fill.alpha : null }, svg("g", { "clip-path": `url(#${id})` }, g));
    }
    const stroke = line && !shape.bare ? line : null, node = svg("path", { d: shape.d, fill: shape.open ? "none" : color, stroke: stroke ? css(stroke.color) : "none", "stroke-width": stroke && round(stroke.width), "stroke-linejoin": "round" }, g);
    if (!stroke) continue;
    const u = stroke.width, dash = { dot: [1, 2], sysDot: [1, 1], dash: [4, 3], sysDash: [3, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3], lgDashDotDot: [8, 3, 1, 3, 1, 3], sysDashDot: [3, 1, 1, 1], sysDashDotDot: [3, 1, 1, 1, 1, 1] }[stroke.dash];
    if (dash) node.setAttribute("stroke-dasharray", dash.map(v => round(v * u)).join(" "));
    for (const [type, where] of shape.open || geometry.paths.length === 1 ? [[stroke.head, "marker-start"], [stroke.tail, "marker-end"]] : []) {
      if (!type) continue;
      const id = "pptx-" + ++serial, size = Math.max(3, 6 / u), round0 = type === "oval" || type === "diamond"; // 가는 선에서도 화살촉이 보이게 합니다.
      const marker = svg("marker", { id, viewBox: "0 0 10 10", refX: round0 ? 5 : 8, refY: 5, markerWidth: size, markerHeight: size, orient: "auto-start-reverse" }, g);
      svg("path", { d: { oval: "M0 5A5 5 0 1 1 10 5A5 5 0 1 1 0 5Z", diamond: "M5 0L10 5L5 10L0 5Z", stealth: "M0 0L10 5L0 10L3 5Z", arrow: "M1 1L9 5L1 9" }[type] || "M0 0L10 5L0 10Z", fill: type === "arrow" ? "none" : css(stroke.color), stroke: type === "arrow" ? css(stroke.color) : null, "stroke-width": type === "arrow" ? 2 : null }, marker);
      node.setAttribute(where, `url(#${id})`);
    }
  }
}

// ── 글 서식 ── 문단(p) · 런(r) 속성을 낮은 단계부터 덮어 갑니다.
const spacing = node => kid(node, "spcPct") ? { pct: parseFloat(attr(kid(node, "spcPct"), "val")) / (/%/.test(attr(kid(node, "spcPct"), "val") || "") ? 100 : 1e5) || 0 } : kid(node, "spcPts") ? { px: num(kid(node, "spcPts"), "val") / 75 } : null;
function readPara(p, node, ctx) {
  if (!node) return;
  for (const name of ["marL", "indent"]) if (attr(node, name) !== null) p[name] = num(node, name) / EMU;
  if (attr(node, "algn")) p.algn = attr(node, "algn");
  if (attr(node, "rtl")) p.rtl = flag(node, "rtl");
  if (attr(node, "latinLnBrk")) p.breakWords = flag(node, "latinLnBrk");
  for (const name of ["lnSpc", "spcBef", "spcAft"]) p[name] = spacing(kid(node, name)) ?? p[name];
  for (const child of node.children) switch (child.localName) {
    case "buNone": p.bullet = null; break;
    case "buChar": p.bullet = { char: attr(child, "char") || "•" }; break;
    case "buAutoNum": p.bullet = { auto: attr(child, "type") || "arabicPeriod", start: num(child, "startAt", 1) }; break;
    case "buBlip": p.bullet = { char: "•" }; break;
    case "buClr": p.bulletColor = colorOf(child, ctx); break;
    case "buClrTx": p.bulletColor = null; break;
    case "buSzPct": p.bulletSize = num(child, "val") / 1e5; break;
    case "buFont": p.bulletFont = attr(child, "typeface"); break;
  }
}
function readRun(r, node, ctx) {
  if (!node) return;
  if (attr(node, "sz")) r.size = num(node, "sz", 1800) / 75;
  if (attr(node, "b")) r.bold = flag(node, "b");
  if (attr(node, "i")) r.italic = flag(node, "i");
  if (attr(node, "u")) r.under = attr(node, "u") !== "none";
  if (attr(node, "strike")) r.strike = attr(node, "strike") !== "noStrike";
  if (attr(node, "cap")) r.cap = attr(node, "cap");
  if (attr(node, "spc")) r.spacing = num(node, "spc") / 75;
  if (attr(node, "baseline")) r.baseline = num(node, "baseline") / 1e5;
  const fill = fillOf(node, ctx);
  if (fill) r.color = fill.color || fill.stops?.[0][1] || (fill.kind === "none" ? [0, 0, 0, 0] : r.color);
  if (kid(node, "highlight")) r.mark = colorOf(kid(node, "highlight"), ctx);
  for (const name of ["latin", "ea"]) if (attr(kid(node, name), "typeface")) r[name] = attr(kid(node, name), "typeface");
  if (kid(node, "hlinkClick")) { r.under = true; if (!fill) r.color = ctx.colors[ctx.map.hlink ?? "hlink"] || r.color; } // 링크는 모양만 내고 누를 수 없게 둡니다.
}
// sources: 목록 서식(lstStyle 꼴) 요소이거나 (p, r) 을 고치는 함수입니다. 뒤가 우선입니다.
function levelStyle(sources, level, ctx) {
  const p = { marL: 0, indent: 0, algn: "l", lnSpc: { pct: 1 }, spcBef: { px: 0 }, spcAft: { px: 0 }, bullet: null }, r = { size: 24, color: ctx.colors[ctx.map.tx1 ?? "dk1"] || [0, 0, 0, 1], latin: "+mn-lt", ea: "+mn-ea" };
  for (const source of sources) {
    if (typeof source === "function") source(p, r);
    else for (const node of [kid(source, "defPPr"), kid(source, `lvl${level + 1}pPr`)]) { readPara(p, node, ctx); readRun(r, kid(node, "defRPr"), ctx); }
  }
  return { p, r };
}
function fontName(name, ctx) {
  const theme = /^\+(mj|mn)-(lt|ea|cs)$/.exec(name || "");
  const real = theme ? ctx.fonts[theme[1]]?.[theme[2]] : name;
  return real ? `"${real.replace(/["\\\u0000-\u001f]/g, "")}",` : "";
}
const heights = new Map();
function naturalHeight(family) { // 그 글꼴의 줄 높이 배수입니다. 줄 간격 100% 의 기준이 됩니다.
  if (!heights.has(family)) {
    canvas.font = "100px sans-serif"; canvas.font = "100px " + family;
    const m = canvas.measureText("A"), v = (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) / 100;
    heights.set(family, v > 0.8 && v < 2 ? v : 1.2);
  }
  return heights.get(family);
}
const roman = n => [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]].reduce((out, [v, s]) => { while (n >= v) { out += s; n -= v; } return out; }, "");
function numbering(type, n) {
  n = Math.max(1, Math.min(9999, Math.round(n)));
  if (/^circleNum/.test(type)) return n <= 20 ? String.fromCharCode(0x245f + n) : String(n);
  let t = /^alpha/.test(type) ? String.fromCharCode(97 + (n - 1) % 26).repeat(Math.floor((n - 1) / 26) % 9 + 1) : /^roman/.test(type) ? roman(n) : String(n);
  if (/Uc/.test(type)) t = t.toUpperCase();
  return /ParenBoth$/.test(type) ? `(${t})` : /ParenR$/.test(type) ? t + ")" : /Plain$/.test(type) ? t : t + ".";
}
// 기호 글꼴의 글머리를 유니코드로 바꿉니다. 글꼴이 없는 PC 에서도 네모나 글자로 깨지지 않습니다.
const SYMBOL = { "§": "▪", "ü": "✓", "Ø": "➢", "q": "❑", "v": "❖", "l": "●", "n": "■", "u": "◆", "à": "→", "·": "•", "o": "□", "¡": "○", "¨": "◻" };
function bulletText(p) {
  const char = [...p.bullet.char][0], code = char.codePointAt(0), plain = code >= 0xf000 && code <= 0xf0ff ? String.fromCharCode(code - 0xf000) : char;
  return /wingdings|symbol/i.test(p.bulletFont || "") || plain !== char ? SYMBOL[plain] || "•" : char;
}

// host 에 txBody 의 문단을 차례로 그립니다. fit 은 자동 맞춤의 글자 배율(scale)과 줄 간격 줄임(tighten)입니다.
function drawText(host, body, sources, ctx, fit = { scale: 1, tighten: 0 }) {
  const levels = [], counters = [];
  kids(body, "p").forEach((para, index) => {
    const pPr = kid(para, "pPr"), level = Math.max(0, Math.min(8, Math.round(num(pPr, "lvl"))));
    const base = levels[level] ??= levelStyle(sources, level, ctx), p = { ...base.p };
    readPara(p, pPr, ctx);
    const runs = expand(para).filter(n => /^(r|br|fld)$/.test(n.localName)).map(n => {
      const r = { ...base.r };
      readRun(r, kid(n, "rPr"), ctx);
      const slideNumber = n.localName === "fld" && /^slidenum/i.test(attr(n, "type") || "");
      return { r, br: n.localName === "br", text: slideNumber ? String(ctx.number) : kid(n, "t")?.textContent ?? "" };
    });
    const text = runs.map(run => run.text).join("");
    if (!runs.length || runs.at(-1).br) { const r = { ...(runs.at(-1)?.r ?? base.r) }; readRun(r, kid(para, "endParaRPr"), ctx); runs.push({ r, text: "\u200b" }); }

    const sized = r => r.size * fit.scale, family = r => fontName(r.latin, ctx) + fontName(r.ea, ctx) + FALLBACK_FONTS;
    const first = runs[0].r, size = Math.min(...runs.map(run => sized(run.r)));
    const natural = Math.max(...runs.map(run => Math.max(/[!-~]/.test(run.text) || !CJK.test(run.text) ? naturalHeight(family(run.r)) : 0, CJK.test(run.text) ? naturalHeight(fontName(run.r.ea, ctx) + FALLBACK_FONTS) : 0)));
    const gap = s => px(s.px !== undefined ? s.px * fit.scale : s.pct * sized(first) * natural);
    const line = el("div", {
      textAlign: { ctr: "center", r: "right", just: "justify", dist: "justify" }[p.algn] || "left", textAlignLast: p.algn === "dist" ? "justify" : "",
      direction: p.rtl ? "rtl" : "", paddingLeft: px(p.marL), textIndent: px(p.indent), paddingTop: index ? gap(p.spcBef) : "", paddingBottom: gap(p.spcAft),
      fontSize: px(size), fontFamily: family(first), lineHeight: p.lnSpc.px !== undefined ? px(p.lnSpc.px) : String(round(Math.max(0.5, p.lnSpc.pct - fit.tighten) * natural)),
      wordBreak: HANGUL.test(text) && !p.breakWords ? "keep-all" : "normal",
    }, host);

    counters.length = Math.min(counters.length, level + 1); // 얕은 수준이 나오면 깊은 수준의 번호를 처음부터 셉니다.
    if (p.bullet && text.trim()) {
      let label;
      if (p.bullet.auto) {
        const seen = counters[level], same = seen?.type === p.bullet.auto && seen.start === p.bullet.start;
        counters[level] = { type: p.bullet.auto, start: p.bullet.start, n: same ? seen.n + 1 : p.bullet.start };
        label = numbering(p.bullet.auto, counters[level].n);
      } else { label = bulletText(p); counters[level] = undefined; }
      const mark = el("span", { display: "inline-block", minWidth: px(Math.max(0, -p.indent)), textIndent: 0, textAlign: "left", whiteSpace: "pre", color: css(p.bulletColor || first.color), fontSize: px(sized(first) * Math.max(0.25, Math.min(4, p.bulletSize || 1))), fontWeight: p.bullet.auto && first.bold ? "bold" : "normal" }, line);
      mark.textContent = p.indent < 0 ? label : label + " ";
    } else if (text.trim()) counters[level] = undefined;

    for (const { r, br, text: content } of runs) {
      if (br) { el("br", {}, line); continue; }
      const raised = r.baseline ? 0.66 : 1;
      el("span", { fontSize: px(sized(r) * raised), fontFamily: family(r), color: css(r.color), fontWeight: r.bold ? "bold" : "normal", fontStyle: r.italic ? "italic" : "normal",
        textDecoration: [r.under && "underline", r.strike && "line-through"].filter(Boolean).join(" ") || "none", letterSpacing: r.spacing ? px(r.spacing * fit.scale) : "",
        textTransform: r.cap === "all" ? "uppercase" : "", fontVariantCaps: r.cap === "small" ? "small-caps" : "", backgroundColor: r.mark ? css(r.mark) : "", verticalAlign: r.baseline ? px(sized(r) * r.baseline) : "", lineHeight: r.baseline ? 0 : "" }, line).textContent = content;
    }
  });
}
// 도형 안의 글 영역을 놓습니다. bodies 는 도형 → 레이아웃 → 마스터의 bodyPr 이고 앞이 우선입니다.
function textBox(host, frame, inset, body, bodies, sources, ctx) {
  if (!body || !kids(body, "p").some(p => expand(p).some(n => /^(r|fld)$/.test(n.localName)))) return;
  const get = name => pick(bodies, b => attr(b, name)), side = (name, fallback) => (get(name) === null ? fallback : parseFloat(get(name)) || 0) / EMU;
  const auto = pick(bodies, b => kid(b, "normAutofit") || kid(b, "noAutofit") || kid(b, "spAutoFit")), vertical = get("vert") || "horz";
  const percent = (name, fallback) => { const raw = attr(auto, name) || ""; return raw ? parseFloat(raw) / (raw.endsWith("%") ? 100 : 1e5) || fallback : fallback; };
  const left = inset[0] + side("lIns", 91440), top = inset[1] + side("tIns", 45720), h = frame.h - top - inset[3] - side("bIns", 45720), noWrap = get("wrap") === "none";
  const align = attr(kid(kids(body, "p")[0], "pPr"), "algn") || levelStyle(sources, 0, ctx).p.algn, turn = (frame.flipV ? 180 : 0) + (vertical === "vert270" ? 180 : 0) + (frame.textRot || 0);
  const area = el("div", { ...boxStyle({ x: left, y: h < 0 ? top + h / 2 : top, w: Math.max(1, frame.w - left - inset[2] - side("rIns", 91440)), h: Math.max(0, h), rot: turn }),
    display: "flex", flexDirection: "column", justifyContent: { ctr: "center", b: "flex-end" }[get("anchor")] || "flex-start", alignItems: noWrap ? { ctr: "center", r: "flex-end" }[align] || "flex-start" : "stretch",
    whiteSpace: noWrap ? "pre" : "pre-wrap", overflowWrap: noWrap ? "" : "break-word", tabSize: "96px", writingMode: vertical === "horz" ? "" : "vertical-rl", textOrientation: /^vert/.test(vertical) ? "sideways" : "" }, host);
  const columns = Math.min(16, parseInt(get("numCol"), 10) || 1);
  const inner = el("div", columns > 1 ? { columnCount: columns, columnGap: px(side("spcCol", 0)), columnFill: "auto", height: "100%" } : { flex: "none", minWidth: 0 }, area);
  drawText(inner, body, sources, ctx, { scale: Math.max(0.1, percent("fontScale", 1)), tighten: percent("lnSpcReduction", 0) });
}

// ── 자리 ── 묶음의 자식 좌표를 px 로 바꿉니다. 묶음이 뒤집히면 자식의 자리 · 회전 · 뒤집기를 함께 바꿉니다.
const ROOT = { sx: 1 / EMU, sy: 1 / EMU, ox: 0, oy: 0, w: 0, h: 0, flipH: false, flipV: false };
function place(xfrm, group) {
  const off = kid(xfrm, "off"), ext = kid(xfrm, "ext");
  if (!off || !ext) return null;
  let rot = num(xfrm, "rot") / 6e4 % 360;
  const side = Math.abs(Math.round(rot / 90)) % 2 === 1, cx = num(ext, "cx"), cy = num(ext, "cy");
  let x = (num(off, "x") + cx / 2 - group.ox) * group.sx, y = (num(off, "y") + cy / 2 - group.oy) * group.sy;
  if (group.flipH) x = group.w - x;
  if (group.flipV) y = group.h - y;
  if (group.flipH !== group.flipV) rot = -rot;
  const w = Math.max(0, cx * (side ? group.sy : group.sx)), h = Math.max(0, cy * (side ? group.sx : group.sy));
  return { x: x - w / 2, y: y - h / 2, w, h, rot, flipH: flag(xfrm, "flipH") !== group.flipH, flipV: flag(xfrm, "flipV") !== group.flipV };
}

// ── 도형 나무 ──
const phKind = type => /^(title|ctrTitle)$/.test(type) ? "title" : /^(dt|ftr|sldNum|hdr)$/.test(type) ? type : "body";
const nvOf = node => [...node.children].find(e => /^nv\w*Pr$/.test(e.localName));
const phOf = node => kid(nvOf(node), "nvPr", "ph");
// 자리 표시자의 윗단계입니다. 레이아웃은 idx 로(제목은 종류로), 마스터는 종류로 찾습니다.
function inherited(ph, ctx) {
  if (!ph) return [];
  const type = attr(ph, "type") || "obj", idx = attr(ph, "idx") || "0", kind = phKind(type), at = (list, test) => list.find(s => test(phOf(s)));
  const layout = (kind === "body" ? at(ctx.layoutHolders, p => (attr(p, "idx") || "0") === idx && phKind(attr(p, "type") || "obj") === kind) : null)
    || at(ctx.layoutHolders, p => kind === "body" ? attr(p, "type") === type : phKind(attr(p, "type") || "obj") === kind);
  return [layout, at(ctx.masterHolders, p => phKind(attr(p, "type") || "obj") === kind)].filter(Boolean);
}
function drawTree(tree, host, ctx, group, depth = 0) {
  if (depth > LIMIT.depth) return;
  for (const node of expand(tree)) {
    if (!/^(sp|pic|cxnSp|grpSp|graphicFrame)$/.test(node.localName)) continue;
    if (++shapes > LIMIT.shapes) return;
    const mark = host.lastChild;
    try {
      if (flag(kid(nvOf(node), "cNvPr"), "hidden")) continue;
      if (node.localName === "grpSp") drawGroup(node, host, ctx, group, depth);
      else if (node.localName === "graphicFrame") drawFrame(node, host, ctx, group, depth);
      else drawShape(node, host, ctx, group);
    } catch (error) { // 이 도형만 건너뜁니다. 그리다 만 것도 지웁니다.
      console.warn("도형을 건너뜁니다:", String(error));
      while (host.lastChild && host.lastChild !== mark) host.lastChild.remove();
    }
  }
}
function drawGroup(node, host, ctx, group, depth) {
  const spPr = kid(node, "grpSpPr"), xfrm = kid(spPr, "xfrm"), frame = place(xfrm, group), fill = fillOf(spPr, ctx);
  const inner = fill ? { ...ctx, groupFill: fill } : ctx;
  if (!frame) return drawTree(node, host, inner, group, depth + 1);
  const chOff = kid(xfrm, "chOff"), chExt = kid(xfrm, "chExt"), cw = num(chExt, "cx") || num(kid(xfrm, "ext"), "cx") || 1, ch = num(chExt, "cy") || num(kid(xfrm, "ext"), "cy") || 1;
  drawTree(node, el("div", boxStyle(frame), host), inner, { sx: frame.w / cw || group.sx, sy: frame.h / ch || group.sy, ox: num(chOff, "x"), oy: num(chOff, "y"), w: frame.w, h: frame.h, flipH: frame.flipH, flipV: frame.flipV }, depth + 1);
}
function drawShape(node, host, ctx, group) {
  const ph = phOf(node);
  if (ph && !ctx.isSlide) return; // 레이아웃 · 마스터의 자리 표시자는 안내 글이라 그리지 않습니다.
  const chain = [node, ...inherited(ph, ctx)], spPrs = chain.map(s => kid(s, "spPr")).filter(Boolean), style = kid(node, "style");
  const frame = place(pick(spPrs, e => kid(e, "xfrm")), group);
  if (!frame) return;
  const box = el("div", boxStyle(frame), host), geometry = geometryOf(spPrs, frame.w, frame.h), isPicture = node.localName === "pic";
  const fill = isPicture ? fillOf(node, ctx) : node.localName === "cxnSp" ? null : pick(spPrs, e => fillOf(e, ctx)) || themeFill(kid(style, "fillRef"), ctx);
  const line = lineOf(spPrs.map(e => kid(e, "ln")), kid(style, "lnRef"), ctx);
  if ((fill && fill.kind !== "none") || line) paint(box, frame.w, frame.h, geometry, fill, line, frame);

  const body = kid(node, "txBody"), kind = ph ? phKind(attr(ph, "type") || "obj") : "other", fontRef = kid(style, "fontRef");
  if (!body) return;
  const txXfrm = kid(node, "txXfrm"), own = kid(node, "spPr", "xfrm"); // SmartArt 는 글 자리를 따로 적습니다.
  const area = txXfrm && kid(txXfrm, "off") && own ? { ...frame, x: 0, y: 0, w: num(kid(txXfrm, "ext"), "cx") * group.sx, h: num(kid(txXfrm, "ext"), "cy") * group.sy, textRot: num(txXfrm, "rot") / 6e4 } : frame;
  const target = area === frame ? box : el("div", boxStyle({ ...area, x: (num(kid(txXfrm, "off"), "x") - num(kid(own, "off"), "x")) * group.sx, y: (num(kid(txXfrm, "off"), "y") - num(kid(own, "off"), "y")) * group.sy, rot: 0 }), box);
  textBox(target, area, area === frame && geometry.inset || [0, 0, 0, 0], body, chain.map(s => kid(s, "txBody", "bodyPr")).filter(Boolean), [
    ctx.defaultText, kid(ctx.textStyles, kind === "title" ? "titleStyle" : kind === "body" ? "bodyStyle" : "otherStyle"),
    (p, r) => { if (!fontRef) return; r.color = colorOf(fontRef, ctx) || r.color; const f = attr(fontRef, "idx") === "major" ? "+mj-" : "+mn-"; r.latin = f + "lt"; r.ea = f + "ea"; },
    ...chain.map(s => kid(s, "txBody", "lstStyle")).filter(Boolean).reverse(),
  ], ctx);
}

// ── 표 · 차트 · SmartArt ──
function drawFrame(node, host, ctx, group, depth) {
  const data = kid(node, "graphic", "graphicData"), xfrm = kid(node, "xfrm");
  const frame = place(kid(xfrm, "off") ? xfrm : pick(inherited(phOf(node), ctx), s => kid(s, "spPr", "xfrm")), group);
  if (!frame || !data) return;
  if (kid(data, "tbl")) return drawTable(kid(data, "tbl"), el("div", boxStyle(frame), host), ctx);
  const relIds = kid(data, "relIds"), picture = deep(data, "pic")[0];
  if (relIds) {
    const id = attr(deep(ctx.rels.get(relId(relIds, "dm"))?.part?.root, "dataModelExt")[0], "relId");
    const drawing = (ctx.rels.get(id) ?? [...ctx.rels.values()].find(r => r.type === "diagramDrawing"))?.part, tree = kid(drawing?.root, "spTree");
    if (tree) return drawTree(tree, el("div", boxStyle(frame), host), { ...ctx, rels: drawing.rels }, ROOT, depth + 1);
  }
  if (picture) { // OLE 개체는 같이 저장된 미리보기 그림을 그 자리에 그립니다.
    const box = el("div", boxStyle(frame), host);
    return paint(box, frame.w, frame.h, { paths: [PRESET.rect(frame.w, frame.h)] }, fillOf(picture, ctx), null);
  }
  const chart = ctx.rels.get(relId(kid(data, "chart"), "id"))?.part?.root, plot = kid(chart, "chart");
  const title = deep(kid(plot, "title"), "t").map(t => t.textContent).join("") || (chart ? "차트" : relIds ? "SmartArt" : "개체");
  const series = deep(plot, "ser").slice(0, 12).map(s => deep(kid(s, "tx"), "v")[0]?.textContent).filter(Boolean).join(" · ");
  const box = el("div", { ...boxStyle(frame), boxSizing: "border-box", background: "#f2f2f2", border: "1px solid #d0d0d0", color: "#555", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", overflow: "hidden", fontFamily: fontName("+mn-lt", ctx) + FALLBACK_FONTS }, host);
  el("div", { fontSize: "18px", fontWeight: "bold" }, box).textContent = title.slice(0, 300);
  if (series) el("div", { fontSize: "14px", marginTop: "6px" }, box).textContent = series.slice(0, 600);
}

// 파일에 정의가 없는 표 서식은 파워포인트의 기본 표(보통 스타일 2 - 강조 1)로 그립니다.
const edge = (name, w) => `<${name}><ln w="${w}"><solidFill><schemeClr val="lt1"/></solidFill></ln></${name}>`;
const strong = (name, extra) => `<${name}><tcTxStyle b="on"><schemeClr val="lt1"/></tcTxStyle><tcStyle><tcBdr>${extra}</tcBdr><fill><solidFill><schemeClr val="accent1"/></solidFill></fill></tcStyle></${name}>`;
const band = (name, tint, borders = "") => `<${name}><tcStyle><tcBdr>${borders}</tcBdr><fill><solidFill><schemeClr val="accent1"><tint val="${tint}"/></schemeClr></solidFill></fill></tcStyle></${name}>`;
const DEFAULT_TABLE = new DOMParser().parseFromString(`<tblStyle>${band("wholeTbl", 20000, ["left", "right", "top", "bottom", "insideH", "insideV"].map(n => edge(n, 12700)).join(""))}${band("band1H", 40000)}${band("band1V", 40000)}${strong("firstCol", "")}${strong("lastCol", "")}${strong("lastRow", edge("top", 38100))}${strong("firstRow", edge("bottom", 38100))}</tblStyle>`, "application/xml").documentElement;
const PLAIN_TABLES = /2D5ABB26-0587-4C30-8999-92F81FD0307C|5940675A-B579-460E-94D1-54222C63F5DA/i; // 스타일 없음 · 눈금만

function drawTable(table, host, ctx) {
  const props = kid(table, "tblPr"), id = kid(props, "tableStyleId")?.textContent.trim(), rows = kids(table, "tr"), widths = kids(kid(table, "tblGrid"), "gridCol").map(c => num(c, "w") / EMU);
  const style = !id ? null : kids(ctx.tableStyles, "tblStyle").find(s => attr(s, "styleId") === id) ?? (PLAIN_TABLES.test(id) ? null : DEFAULT_TABLE);
  const on = name => flag(props, name), R = rows.length - 1, C = widths.length - 1, head = on("firstRow") ? 1 : 0, lead = on("firstCol") ? 1 : 0;
  const box = el("table", { position: "absolute", left: 0, top: 0, borderCollapse: "collapse", tableLayout: "fixed", width: px(widths.reduce((a, b) => a + b, 0)), whiteSpace: "pre-wrap", overflowWrap: "break-word" }, host);
  const columns = el("colgroup", {}, box), tbody = el("tbody", {}, box);
  widths.forEach(w => el("col", { width: px(w) }, columns));
  rows.forEach((row, r) => {
    const tr = el("tr", { height: px(num(row, "h") / EMU) }, tbody);
    kids(row, "tc").forEach((cell, c) => {
      if (flag(cell, "hMerge") || flag(cell, "vMerge")) return;
      const tcPr = kid(cell, "tcPr"), cs = Math.max(1, num(cell, "gridSpan", 1)), rs = Math.max(1, num(cell, "rowSpan", 1)), c2 = c + cs - 1, r2 = r + rs - 1;
      // 서식 조각을 약한 것부터 모읍니다: [이름, 해당하는지, 조각이 차지하는 첫 행 · 끝 행 · 첫 열 · 끝 열]
      const parts = [["wholeTbl", true, 0, R, 0, C], [(r - head) % 2 ? "band2H" : "band1H", on("bandRow") && r >= head, r, r, 0, C], [(c - lead) % 2 ? "band2V" : "band1V", on("bandCol") && c >= lead, 0, R, c, c],
        ["lastCol", on("lastCol") && c2 >= C, 0, R, C, C], ["firstCol", lead && !c, 0, R, 0, 0], ["lastRow", on("lastRow") && r2 >= R, R, R, 0, C], ["firstRow", head && !r, 0, 0, 0, C]]
        .filter(p => p[1]).map(p => ({ node: kid(style, p[0]), top: r <= p[2], bottom: r2 >= p[3], left: c <= p[4], right: c2 >= p[5] })).filter(p => p.node).reverse();
      const fill = fillOf(tcPr, ctx) || pick(parts, p => fillOf(kid(p.node, "tcStyle", "fill"), ctx) || themeFill(kid(p.node, "tcStyle", "fillRef"), ctx));
      const border = (own, name, inside) => {
        const mine = kid(tcPr, own), line = mine && fillOf(mine, ctx) ? lineOf([mine], null, ctx) : pick(parts, p => { const at = kid(p.node, "tcStyle", "tcBdr", p[name] ? name : inside); return at && lineOf([kid(at, "ln")], kid(at, "lnRef"), ctx); });
        return line ? `${px(Math.max(1, line.width))} ${line.dash === "solid" ? "solid" : /dot$/i.test(line.dash) ? "dotted" : "dashed"} ${css(line.color)}` : "none";
      };
      const margin = (name, fallback) => px(num(tcPr, name, fallback) / EMU), vertical = attr(tcPr, "vert") || "horz";
      const td = el("td", { boxSizing: "border-box", padding: [margin("marT", 45720), margin("marR", 91440), margin("marB", 45720), margin("marL", 91440)].join(" "), verticalAlign: { ctr: "middle", b: "bottom" }[attr(tcPr, "anchor")] || "top",
        background: fill?.kind === "solid" ? css(fill.color) : fill?.kind === "grad" ? css(fill.stops[0][1]) : "", writingMode: vertical === "horz" ? "" : "vertical-rl",
        borderLeft: border("lnL", "left", "insideV"), borderRight: border("lnR", "right", "insideV"), borderTop: border("lnT", "top", "insideH"), borderBottom: border("lnB", "bottom", "insideH") }, tr);
      td.colSpan = cs; td.rowSpan = rs;
      const look = (p, run) => { for (const part of [...parts].reverse()) { const t = kid(part.node, "tcTxStyle"); if (!t) continue; run.color = colorOf(t, ctx) || colorOf(kid(t, "fontRef"), ctx) || run.color; if (attr(t, "b")) run.bold = flag(t, "b"); if (attr(t, "i")) run.italic = flag(t, "i"); } };
      drawText(td, kid(cell, "txBody"), [ctx.defaultText, kid(ctx.textStyles, "otherStyle"), look, kid(cell, "txBody", "lstStyle")].filter(Boolean), ctx);
    });
  });
}

// ── 슬라이드 ──
const DEFAULT_MAP = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };
function themeOf(theme) {
  const elements = kid(theme?.root, "themeElements"), colors = { dk1: [0, 0, 0, 1], lt1: [255, 255, 255, 1] }, fonts = {};
  for (const node of kid(elements, "clrScheme")?.children ?? []) colors[node.localName] = colorOf(node, { colors: {}, map: {} }) || [0, 0, 0, 1];
  for (const [key, name] of [["mj", "majorFont"], ["mn", "minorFont"]]) {
    const node = kid(elements, "fontScheme", name), korean = kids(node, "font").find(f => attr(f, "script") === "Hang");
    fonts[key] = { lt: attr(kid(node, "latin"), "typeface"), ea: attr(kid(node, "ea"), "typeface") || attr(korean, "typeface"), cs: attr(kid(node, "cs"), "typeface") };
  }
  return { colors, fonts, format: kid(elements, "fmtScheme"), themeRels: theme?.rels ?? new Map() };
}
const treeOf = part => kid(part?.root, "cSld", "spTree");
const holdersOf = part => deep(treeOf(part), "sp").concat(deep(treeOf(part), "pic")).filter(phOf);

async function drawSlide(pack, path, section, shared, number, size) {
  const slide = await pack.part(path, true), load = async (from, type) => { const target = from?.find(type); return target ? pack.part(target, true).catch(() => null) : null; };
  const layout = await load(slide, "slideLayout"), master = await load(layout, "slideMaster"), theme = await load(master, "theme");
  const map = Object.assign({ ...DEFAULT_MAP }, ...[kid(master?.root, "clrMap"), kid(layout?.root, "clrMapOvr", "overrideClrMapping"), kid(slide.root, "clrMapOvr", "overrideClrMapping")].filter(Boolean).map(n => Object.fromEntries([...n.attributes].map(a => [a.localName, a.value]))));
  const ctx = { ...themeOf(theme), ...shared, map, number, textStyles: kid(master?.root, "txStyles"), layoutHolders: holdersOf(layout), masterHolders: holdersOf(master) };

  try {
    const source = [slide, layout, master].find(p => kid(p?.root, "cSld", "bg")), bg = kid(source?.root, "cSld", "bg");
    const fill = bg && (fillOf(kid(bg, "bgPr"), { ...ctx, rels: source.rels }) || themeFill(kid(bg, "bgRef"), ctx));
    if (fill && fill.kind !== "none") paint(section, size.width, size.height, { paths: [PRESET.rect(size.width, size.height)] }, fill, null);
  } catch (error) { console.warn("배경을 건너뜁니다:", String(error)); }
  const withLayout = flag(slide.root, "showMasterSp", true), withMaster = withLayout && flag(layout?.root, "showMasterSp", true);
  for (const [part, show] of [[master, withMaster], [layout, withLayout], [slide, true]]) if (part && show) drawTree(treeOf(part), section, { ...ctx, rels: part.rels, isSlide: part === slide }, ROOT);
}

globalThis.renderPptx = async function renderPptx(bytes, root) {
  nodes = shapes = serial = 0;
  const zip = await JSZip.loadAsync(bytes);
  if (Object.keys(zip.files).length > LIMIT.entries) throw new Error("파일이 너무 많이 들어 있습니다");
  const pack = openPackage(zip), deck = await pack.part("ppt/presentation.xml"), sldSz = kid(deck.root, "sldSz");
  const length = (name, fallback) => Math.max(96, Math.min(5400, Math.round(num(sldSz, name, fallback) / EMU))); // 정수 px 로 맞춰 쪽이 넘치지 않게 합니다.
  const size = { width: length("cx", 9144000), height: length("cy", 6858000) }, stylesPath = deck.find("tableStyles");
  const shared = { defaultText: kid(deck.root, "defaultTextStyle"), tableStyles: stylesPath ? (await pack.part(stylesPath).catch(() => null))?.root : null };
  const paths = kids(kid(deck.root, "sldIdLst"), "sldId").map(n => deck.rels.get(relId(n, "id"))).filter(r => r?.type === "slide").map(r => r.target).slice(0, LIMIT.slides);
  const start = num(deck.root, "firstSlideNum", 1);
  let drawn = 0, last = null;
  for (const [i, path] of paths.entries()) {
    const section = el("section", { position: "relative", display: "block", boxSizing: "border-box", margin: 0, padding: 0, width: px(size.width), height: px(size.height), overflow: "hidden", background: "#fff", color: "#000",
      breakAfter: i < paths.length - 1 ? "page" : "auto", contain: "size layout paint", printColorAdjust: "exact", webkitPrintColorAdjust: "exact" }, root);
    section.className = "slide";
    try { await drawSlide(pack, path, section, shared, start + i, size); drawn++; } catch (error) { last = error; section.style.background = "#f2f2f2"; console.warn("슬라이드를 건너뜁니다:", path, String(error)); } // 회색 빈 쪽으로 남겨 쪽 번호를 지킵니다.
  }
  if (!drawn) { root.replaceChildren(); throw new Error("슬라이드를 읽지 못했습니다" + (last ? ": " + last.message : "")); }
  return { ...size, slides: paths.length };
};
})();
