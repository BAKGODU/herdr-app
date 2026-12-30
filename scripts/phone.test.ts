// HERDR 한국어 판: 폰에서 보기의 폰 화면(src/phone/page.html)과 그 암호 라이브러리(src/phone/nacl-fast.min.js)를 봅니다.
// 앱(src/phone.rs, crypto_box)과 폰(tweetnacl)이 같은 상자를 만드는지 고정 값으로 맞추고(Rust 쪽은 the_box_matches_tweetnacl),
// 폰 화면이 바깥 스크립트를 부르지 않고 받은 글을 HTML 로 넣지 않는지 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const naclSource = await readFile(new URL("../src/phone/nacl-fast.min.js", import.meta.url), "utf8");
const page = await readFile(new URL("../src/phone/page.html", import.meta.url), "utf8");
const nacl = (() => {
  const module = { exports: {} as any };
  new Function("module", "require", naclSource)(module, (name: string) => (name === "crypto" ? require("node:crypto") : undefined));
  return module.exports;
})();
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

test("tweetnacl seals the same box as the app", () => {
  const server = nacl.box.keyPair.fromSecretKey(new Uint8Array(32).fill(1));
  const phone = nacl.box.keyPair.fromSecretKey(new Uint8Array(32).fill(2));
  const sealed = nacl.box(new TextEncoder().encode("herdr"), new Uint8Array(24).fill(3), phone.publicKey, server.secretKey);
  expect(hex(sealed)).toBe("93b4e7d2a5ef1b86d58d00059a9ea4eb8b4e0d6b59");
  expect(hex(phone.publicKey)).toBe("ce8d3ad1ccb633ec7b70c17814a5c76ecd029685050d344745ba05870e587d59");
  // 폰은 미리 나눈 키(before · after)로 엽니다.
  const shared = nacl.box.before(server.publicKey, phone.secretKey);
  expect(new TextDecoder().decode(nacl.box.open.after(sealed, new Uint8Array(24).fill(3), shared))).toBe("herdr");
});

test("the phone page loads only its own scripts and never parses received text as HTML", () => {
  const sources = [...page.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(m => m[1]);
  expect(sources).toEqual(["/nacl.js"]);
  expect(page).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
  // 주소는 이 페이지가 열린 컴퓨터(location.host)나 그 컴퓨터가 알려 준 .local 이름(httpsHost 의 host)만 씁니다(http → https 로 옮길 때).
  expect(page).not.toMatch(/https?:\/\/(?!www\.w3\.org|\$\{location\.host\}|\$\{host\})/);
  expect(page).toContain("const httpsHosts = () => [httpsInfo?.local, location.host]");
  // QR 찍기의 jsQR 도 이 컴퓨터(/jsqr.js)에서만 불러옵니다.
  expect([...page.matchAll(/src: "([^"]+)"/g)].map(m => m[1])).toEqual(["/jsqr.js"]);
});

// 이름이 겹친 선언 하나로도 화면 전체가 열리지 않습니다. 앱을 빌드하지 않아도 알 수 있게 스크립트를 풀어 봅니다.
test("the phone page's own scripts have no syntax errors", () => {
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1].replace("/*TR*/{}", "{}"));
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) expect(() => new Function(script)).not.toThrow();
});

test("a failed read of the saved pairing is retried and never shown as not paired", () => {
  const at = page.indexOf("let saved = null, unread = false;");
  const block = page.slice(at, page.indexOf("// NaCl box.before", at));
  expect(block).toMatch(/for \(let i = 0; secure && i < 4; i\+\+\)/);
  expect(block).toContain("catch { unread = true; }");
  expect(page).toContain('textContent: unread\n        ? T("Could not read the pairing saved on this device.');
});

class TestNode {
  children: (TestNode | string)[] = [];
  textContent = "";
  href?: string;
  target?: string;
  rel?: string;
  className?: string;
  start?: number;

  constructor(readonly tag: string) {}

  append(...children: (TestNode | string)[]) {
    for (const child of children) {
      if (child instanceof TestNode && child.tag === "#fragment") this.children.push(...child.children);
      else if (child !== "") this.children.push(child);
    }
  }

  get text(): string {
    return this.textContent + this.children.map(child => typeof child === "string" ? child : child.text).join("");
  }

  elements(tag: string): TestNode[] {
    return this.children.flatMap(child => child instanceof TestNode
      ? [...(child.tag === tag ? [child] : []), ...child.elements(tag)]
      : []);
  }
}

const markdown: (text: string) => TestNode = new Function("document", "T", "copy", `
  ${page.match(/^  const el = .*$/m)![0]}
  ${page.match(/^  const button = .*$/m)![0]}
  ${page.slice(page.indexOf("  function inline("), page.indexOf("  // ---- 화면 오가기 ----"))}
  return markdown;
`)({ createElement: (tag: string) => new TestNode(tag), createDocumentFragment: () => new TestNode("#fragment") },
  (text: string) => text, () => {});

test("markdown links use only HTTP or HTTPS and preserve rejected text", () => {
  const input = "[문서](https://example.com/a_(b)) (http://[::1]). " +
    "[실행](javascript:alert(1)) [파일](file:///tmp/x) [상대](/local) <img src=x> `https://example.com/code`";
  const rendered = markdown(input);
  expect(rendered.elements("a").map(({ text, href, target, rel }) => [text, href, target, rel])).toEqual([
    ["문서", "https://example.com/a_(b)", "_blank", "noopener noreferrer"],
    ["http://[::1]", "http://[::1]", "_blank", "noopener noreferrer"],
  ]);
  expect(rendered.text).toBe("문서 (http://[::1]). [실행](javascript:alert(1)) [파일](file:///tmp/x) [상대](/local) <img src=x> https://example.com/code");
  expect(rendered.elements("img")).toHaveLength(0);
});

test("markdown renders rows with a matching divider as a scrollable table", () => {
  const rendered = markdown([
    "| **이름** | 값 |", "| :--- | ---: |", "| [문서](https://example.com) | `a\\|b` |", "| 비어 있음 |", "",
    "| 일반 문단 |", "| --- | --- |", "| 구분 줄 없음 |",
  ].join("\n"));
  expect(rendered.elements("div")[0].className).toBe("table-scroll");
  expect(rendered.elements("table")).toHaveLength(1);
  expect(rendered.elements("thead")[0].elements("th").map(cell => cell.text)).toEqual(["이름", "값"]);
  const rows = rendered.elements("tbody")[0].elements("tr");
  expect(rows.map(row => row.elements("td").map(cell => cell.text))).toEqual([["문서", "a|b"], ["비어 있음", ""]]);
  expect(rendered.elements("strong")[0].text).toBe("이름");
  expect(rows[0].elements("a")[0].href).toBe("https://example.com");
  expect(rows[0].elements("code")[0].text).toBe("a|b");
  expect(rendered.elements("p")[0].text).toContain("| 일반 문단 |");
});

test("markdown nests mixed lists and attaches indented continuation lines", () => {
  const rendered = markdown([
    "- 부모", "  이어지는 **줄**", "  2. 번호", "    - 네 칸", "      세부", "    - 둘째", "  3. 번호 둘째",
    "- 다음 부모", "\t- 탭", "- 마지막", "일반 문단", "```", "- 코드 안 목록", "```",
  ].join("\n"));
  const [list, para, code] = rendered.children as TestNode[];
  expect(list.tag).toBe("ul");
  const [parent, next, last] = list.children as TestNode[];
  expect(parent.elements("strong")[0].text).toBe("줄");
  const numbered = parent.elements("ol")[0];
  expect(numbered.start).toBe(2);
  expect((numbered.children as TestNode[]).map(item => item.text)).toEqual(["번호네 칸 세부둘째", "번호 둘째"]);
  expect(numbered.elements("ul")[0].elements("li").map(item => item.text)).toEqual(["네 칸 세부", "둘째"]);
  expect(next.elements("ul")[0].text).toBe("탭");
  expect(last.text).toBe("마지막");
  expect(para.text).toBe("일반 문단");
  expect(code.elements("pre")[0].text).toBe("- 코드 안 목록");
});

// HERDR 한국어 판: https · 알림입니다. 서비스 워커도 바깥 주소를 부르지 않고, https 로 넘긴 짝 맺은 값(#m=)은 바로 주소창에서 지웁니다.
test("account usage is shown in whole percents, like the app's own menu", () => {
  const from = page.indexOf("  function drawModels() {"), source = page.slice(from, page.indexOf("\n  }\n", from) + 4);
  // 막대 색(BRAND · meterStyle)도 같이 돌립니다.
  const paint = page.slice(page.indexOf("  const BRAND = "), page.indexOf("  const kindOf = "));
  const texts: string[] = [], bars: string[] = [];
  const el = (_tag: string, props: { textContent?: string; style?: string } = {}) => {
    if (props.textContent) texts.push(props.textContent);
    if (props.style?.startsWith("width:")) bars.push(props.style);
    return { append() {} };
  };
  const T = (text: string, ...values: unknown[]) => values.reduce<string>((out, v) => out.replace("{}", String(v)), text);
  const usage = [{ label: "Weekly Gemini", percent: 8.970636129379272, resets: null }, { label: "Weekly", percent: 59.3, resets: null }, { label: "5-hour", percent: 100, resets: null }, { label: "5-hour Gemini", percent: 0, resets: null }, { label: "Weekly Claude", percent: 50, resets: null }];
  const list = { replaceChildren() {}, append() {} };
  const draw = new Function("tabData", "el", "T", "KINDS", "avatar", "note", "document", "$", `${paint}\n${source}; return drawModels;`)(
    { models: { accounts: [{ kind: "antigravity", email: "me@example.com", plan: "Pro", usage }] } }, el, T, {}, () => ({}), () => {}, { getElementById: () => list }, () => list);
  try { draw(); } catch { /* 사용량 다음 칸(순위)은 여기서 보지 않습니다. */ }
  expect(texts.filter(t => /%/.test(t))).toEqual(["9%", "59%", "100%", "0%", "50%"]);
  // 좁은 화면에서는 뒤가 잘리므로 요금제를 이메일 앞에 둡니다(PC 대화 패널의 whoText 와 같음).
  expect(texts).toContain("Pro · me@example.com");
  // Antigravity 는 네 색 그라데이션을 쓴 만큼만 보이고, 그 안의 Claude 한도는 Claude 색이며, 90% 부터는 빨강입니다.
  expect(bars[1]).toMatch(/^width:59\.3%;background:linear-gradient\(90deg,#4285f4,#34a853,#fbbc04,#ea4335\) 0 0\/168\.\d+% 100% no-repeat$/);
  expect(bars[2]).toBe("width:100%;background:var(--err)");
  expect(bars[4]).toBe("width:50%;background:#d97757");
});

test("the service worker stays on this computer and the device key can't leave the browser", async () => {
  const sw = await readFile(new URL("../src/phone/sw.js", import.meta.url), "utf8");
  expect(sw).not.toMatch(/https?:\/\/|importScripts/);
  // 받아 두는 것은 이 컴퓨터의 화면 파일(FILES)뿐이고, 다른 주소나 대화 내용은 부르지 않습니다.
  expect(sw.match(/fetch\([^)]*\)/g)).toEqual(['fetch(path, { cache: "no-store" })']);
  expect(sw).toContain("url.origin === self.location.origin && !url.search && FILES.includes(path)");
  expect(sw).toContain("showNotification");
  // 기기 키의 비밀키 원문은 저장하지 않습니다. pkcs8 은 내보낼 수 없는 AES-GCM 키로 암호화해서만 IndexedDB 에 두고(WebKit 은 X25519 CryptoKey 를 저장하지 못함),
  // 다시 들일 때는 내보낼 수 없는 키로 들입니다. 비밀키를 localStorage · 주소에 싣지 않습니다.
  expect(page).toContain('crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])');
  expect(page).toContain('crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, await crypto.subtle.exportKey("pkcs8", keys.privateKey))');
  expect(page.split('exportKey("pkcs8"').length - 1).toBe(1);
  expect(page).toContain('crypto.subtle.importKey("pkcs8", p8, { name: "X25519" }, false, ["deriveBits"])');
  expect(page).not.toMatch(/localStorage\.setItem\(KEY,/);
  expect(page).not.toContain("#m=");
  // http 화면은 짝을 맺지 않고, 일회용 코드(#p=) · 알림 대화(#t=)만 들고 https 로 옮깁니다.
  expect(page).toContain("const carry = httpOnly && /^#[pt]=/.test(location.hash) ? location.hash : \"\";");
  expect(page).toContain("location.replace(`https://${host}/${carry}`)");
  expect(page).toContain("if (httpOnly) startHttp(); else connect();");
});

// ---- 퍼블릭 접근 ----

// 화면의 한 덩어리를 떼어 와 가짜 자리(scope)로 돌립니다.
function piece(from: string, to: string, scope: Record<string, unknown>, out: string) {
  const at = page.indexOf(from), end = page.indexOf(to, at);
  expect(at).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(at);
  // 덩어리가 고치는 바깥 변수들은 앞에 선언해 둡니다.
  const outer = "let route = location.host, dials = new Map(), closed = false, timer = 0, probeTimer = 0, sent = 0, received = 0, ready = false, session = null, retry = 0;";
  return new Function(...Object.keys(scope), `${outer}\n${page.slice(at, end)}\nreturn ${out};`)(...Object.values(scope));
}

test("branching a chat from an answer needs a second tap", () => {
  const at = page.indexOf('    if (e.k === "answer") {'), end = page.indexOf('    if (e.k === "error") return el(', at);
  expect(at).toBeGreaterThan(0);
  const asked: any[] = [], timers = new Map<number, () => void>();
  let chat: any = { chat: "claude", session: "11112222-aaaa", folder: "/w" };
  const el = (_tag: string, _props: unknown, ...kids: any[]) => ({ kids: kids.filter(Boolean), append(...more: any[]) { this.kids.push(...more.filter(Boolean)); } });
  const button = (textContent: string, onclick: () => void) => ({ textContent, onclick });
  const draw = new Function("e", "el", "markdown", "current", "button", "T", "ask", "titleOf", "copy", "setTimeout", "clearTimeout", page.slice(at, end));
  const buttons = (e: any) => draw({ k: "answer", t: "글", ...e }, el, () => ({}), () => chat, button, (x: string) => x, (x: any) => { asked.push(x); return true; }, () => "제목", () => {},
    (f: () => void) => { timers.set(timers.size + 1, f); return timers.size; }, (id: number) => { timers.delete(id); }).kids.at(-1).kids;
  const [, fork] = buttons({ id: "abcd-1234" });
  fork.onclick();
  expect(asked).toEqual([]);
  expect(fork.textContent).toBe("Tap again to open a copy on the computer");
  // 화면이 꺼져 타이머가 밀렸어도, 5초가 지난 뒤의 한 번은 첫 번째로 셉니다.
  const real = Date.now;
  try { Date.now = () => real() + 6000; fork.onclick(); } finally { Date.now = real; }
  expect(asked).toEqual([]);
  expect(fork.textContent).toBe("Tap again to open a copy on the computer");
  // 5초가 지나면 처음으로 돌아가, 그 뒤 한 번 누른 것으로는 열지 않습니다.
  [...timers.values()].at(-1)!();
  expect(fork.textContent).toBe("Fork from here");
  fork.onclick();
  expect(asked).toEqual([]);
  fork.onclick();
  expect(asked).toEqual([{ op: "fork", agent: "claude", id: "11112222-aaaa", at: "abcd-1234", title: "제목", folder: "/w" }]);
  expect(fork.textContent).toBe("Fork from here");
  // Codex 답과 기록 줄 id 가 없는 답에는 복사만 있습니다.
  expect(buttons({})).toHaveLength(1);
  chat = { chat: "codex", session: "x" };
  expect(buttons({ id: "abcd-1234" })).toHaveLength(1);
});

test("a paired device keeps the public address it was told, and only a Cloudflare one", async () => {
  const kept = new Map<string, any>();
  const open = (host: string) => piece('  const PUBLIC = "public:"', "  if (secure && saved) await readPublic();", {
    location: { host }, secure: true,
    pairStore: async (_mode: string, use: (st: any) => unknown) => use({ get: (k: string) => kept.get(k), put: (v: unknown, k: string) => kept.set(k, v), delete: (k: string) => kept.delete(k) }),
  }, "{ setPublic, readPublic, away: () => away, onPublic }");
  const home = open("herdr.local:8789");
  const until = Date.now() + 3600000;
  home.setPublic({ host: "quiet-river-moon.trycloudflare.com", until });
  expect(kept.get("public:herdr.local:8789")).toEqual({ host: "quiet-river-moon.trycloudflare.com", until });
  // 다시 열어도 QR 없이 그 주소를 압니다.
  const again = open("herdr.local:8789");
  await again.readPublic();
  expect(again.away().host).toBe("quiet-river-moon.trycloudflare.com");
  for (const host of ["evil.example.com", "a.trycloudflare.com.evil.com", "a.b.trycloudflare.com", "x.trycloudflare.com/ws?", "", null]) {
    again.setPublic({ host, until });
    expect(again.away()).toBeNull();
  }
  again.setPublic({ host: "kept-name.trycloudflare.com", until: 0 });
  expect(again.away()).toEqual({ host: "kept-name.trycloudflare.com", until: 0 });
  again.setPublic({ host: "old-name.trycloudflare.com", until: Date.now() - 2 * 86400000 });
  expect(again.away()).toBeNull();
  again.setPublic(null);
  expect(kept.size).toBe(0);
  // 임시 주소에서 연 화면은 그 주소를 기억하지 않습니다(닫히면 끝나는 짝).
  const temporary = open("quiet-river-moon.trycloudflare.com");
  expect(temporary.onPublic).toBe(true);
  temporary.setPublic({ host: "quiet-river-moon.trycloudflare.com", until });
  expect(kept.size).toBe(0);
});

function dialer(away: { host: string } | null, hostname = "herdr.local:8789") {
  const sockets: any[] = [], timers: { at: number; run: () => void; on: boolean }[] = [], used: string[] = [], waits: number[] = [];
  class Socket {
    onopen: any; onclose: any; closed = false;
    constructor(readonly url: string) { sockets.push(this); }
    close() { this.closed = true; }
  }
  const api = piece("  const routes = () => {", "  const unreachable = () => onPublic", {
    location: { host: hostname, protocol: "https:" }, away, WebSocket: Socket,
    setTimeout: (run: () => void, at: number) => timers.push({ at, run, on: true }), clearTimeout: (id: number) => { if (timers[id - 1]) timers[id - 1].on = false; },
    use: (_s: unknown, host: string) => used.push(host), later: () => waits.push(1), ws: null, cleanUp: () => {},
  }, "{ connect: r => { if (r) route = r; connect(); } }");
  return { sockets, timers, used, waits, connect: api.connect };
}

test("a paired device tries its own address first and the public one next, and takes the first to answer", () => {
  // 같은 네트워크: 이 화면의 주소만 열립니다.
  let d = dialer({ host: "a-b.trycloudflare.com" });
  d.connect();
  expect(d.sockets.map(s => s.url)).toEqual(["wss://herdr.local:8789/ws"]);
  d.sockets[0].onopen();
  expect(d.used).toEqual(["herdr.local:8789"]);
  d.timers.find(t => t.at === 1200)!.run();
  expect(d.sockets.length).toBe(1);
  // 다른 네트워크: 답이 없으면 1.2초 뒤 임시 주소도 열고, 열린 쪽만 남깁니다.
  d = dialer({ host: "a-b.trycloudflare.com" });
  d.connect();
  d.timers.find(t => t.at === 1200)!.run();
  expect(d.sockets.map(s => s.url)).toEqual(["wss://herdr.local:8789/ws", "wss://a-b.trycloudflare.com/ws"]);
  d.sockets[1].onopen();
  expect(d.used).toEqual(["a-b.trycloudflare.com"]);
  expect(d.sockets[0].closed).toBe(true);
  // 바로 실패하면 기다리지 않고 다음 주소로, 둘 다 실패하면 잠시 뒤 다시 봅니다.
  d = dialer({ host: "a-b.trycloudflare.com" });
  d.connect();
  d.sockets[0].onclose();
  expect(d.sockets.length).toBe(2);
  d.sockets[1].onclose();
  expect(d.waits.length).toBe(1);
  // 지난번에 임시 주소로 붙었으면 그쪽부터 봅니다.
  d = dialer({ host: "a-b.trycloudflare.com" });
  d.connect("a-b.trycloudflare.com");
  expect(d.sockets[0].url).toBe("wss://a-b.trycloudflare.com/ws");
  // 알려 준 주소가 없으면 이 화면의 주소만 씁니다.
  d = dialer(null);
  d.connect();
  d.sockets[0].onclose();
  expect(d.sockets.length).toBe(1);
  expect(d.waits.length).toBe(1);
});

test("a connection that opens but never signs in doesn't end the reconnecting", () => {
  const HOME = "herdr.local:8789", AWAY = "a-b.trycloudflare.com";
  const start = (cred = {}) => {
    const sockets: any[] = [], timers: { at: number; run: () => void; on: boolean }[] = [], notes: string[] = [], hooks: Record<string, () => void> = {};
    class Socket {
      onopen: any; onclose: any; onmessage: any; closed = false;
      constructor(readonly url: string) { sockets.push(this); }
      close() { this.closed = true; }
    }
    const api = piece("  const routes = () => {", "  // 퍼블릭 접근의 주소가 바뀌거나 꺼졌다고", {
      location: { host: HOME, protocol: "https:" }, onPublic: false, WebSocket: Socket, T: (s: string) => s, cred, items: [], heardAt: 0,
      setTimeout: (run: () => void, at: number) => timers.push({ at, run, on: true }), clearTimeout: (id: number) => { if (timers[id - 1]) timers[id - 1].on = false; },
      note: (_w: string, text: string) => notes.push(text), dropHash: () => {}, cleanUp: () => {}, ws: null, away: { host: AWAY },
      setPublic: () => hooks.forget(), lost: () => hooks.again(), hooks,
    }, "(hooks.forget = () => { away = null; }, hooks.again = () => { ws = null; connect(); }, { connect })");
    api.connect();
    timers.find(t => t.at === 1200)!.run();
    sockets[1].onopen();
    return { sockets, timers, notes, api };
  };
  // 임시 주소가 거절하면 그 주소만 버리고, 이 화면의 주소로 다시 봅니다.
  let d = start();
  expect(d.sockets[1].url).toBe(`wss://${AWAY}/ws`);
  d.sockets[1].onmessage({ data: JSON.stringify({ t: "denied" }) });
  d.timers.filter(t => t.on).at(-1)!.run();
  expect(d.sockets.at(-1).url).toBe(`wss://${HOME}/ws`);
  d.sockets.at(-1).onopen();
  d.sockets.at(-1).onmessage({ data: JSON.stringify({ t: "denied" }) });
  expect(d.notes.at(-1)).toContain("removed from paired devices");
  // 답이 없으면 12초 뒤 버리고 이 화면의 주소부터 다시 봅니다.
  d = start();
  d.timers.filter(t => t.on && t.at === 12000).at(-1)!.run();
  expect(d.sockets.length).toBe(3);
  expect(d.sockets[2].url).toBe(`wss://${HOME}/ws`);
  // 기다리는 동안 새 주소를 받아 다시 붙으면, 앞 연결이 늦게 닫혀도 새 연결을 지우지 않습니다.
  d = start();
  const old = d.sockets[1];
  d.api.connect();
  expect(old.closed && old.onclose === null).toBe(true);
});

test("a public code is paired at its own address, and a network code right here", () => {
  const run = (host: string, text: string) => {
    const location: any = { host, pathname: "/", reloads: 0, reload() { this.reloads++; } }, history = { state: null, at: "", replaceState(_s: unknown, _t: string, url: string) { this.at = url; } };
    const ok = piece("  function pairFrom(text) {", "  const note = (where, text)", {
      location, history, publicName: (h: string) => /^[a-z0-9-]+\.trycloudflare\.com$/.test(h), onPublic: host.endsWith(".trycloudflare.com"),
    }, "pairFrom")(text);
    return { ok, href: location.href, at: history.at, reloads: location.reloads };
  };
  expect(run("herdr.local:6790", "https://a-b.trycloudflare.com/#p=1.k.t")).toMatchObject({ ok: true, href: "https://a-b.trycloudflare.com/#p=1.k.t", reloads: 0 });
  expect(run("herdr.local:6790", "http://192.168.0.5:6790/#p=1.k.t")).toMatchObject({ ok: true, href: undefined, at: "/#p=1.k.t", reloads: 1 });
  expect(run("a-b.trycloudflare.com", "http://192.168.0.5:6790/#p=1.k.t")).toMatchObject({ ok: true, href: "http://192.168.0.5:6790/#p=1.k.t" });
  expect(run("herdr.local:6790", "#p=1.k.t")).toMatchObject({ ok: true, at: "/#p=1.k.t" });
  expect(run("herdr.local:6790", "javascript:alert(1)//https://a-b.trycloudflare.com/").ok).toBe(false);
  expect(run("herdr.local:6790", "https://example.com/").ok).toBe(false);
});

test("closing public access asks for a new QR code only on a device that paired through it", () => {
  const run = (host: string, route: string) => {
    const notes: string[] = [], why = { textContent: "" };
    const got = piece("  function publicChanged(v) {", "  function receive(body) {", {
      location: { host }, onPublic: host.endsWith("trycloudflare.com"), items: [], T: (s: string) => s,
      $: () => why, note: (_w: string, text: string) => notes.push(text), toast: (text: string) => notes.push(text), setPublic: () => {},
      box: { route, closed: false },
    }, "(v => { route = box.route; closed = false; publicChanged(v); return { route, closed }; })");
    return { ...got(null), notes };
  };
  const paired = run("herdr.local:8789", "a-b.trycloudflare.com");
  expect(paired).toMatchObject({ route: "herdr.local:8789", closed: false });
  expect(paired.notes.join()).toContain("This device reconnects by itself");
  const temporary = run("a-b.trycloudflare.com", "a-b.trycloudflare.com");
  expect(temporary.closed).toBe(true);
  expect(temporary.notes.join()).toContain("scan the new QR code");
  expect(run("herdr.local:8789", "herdr.local:8789").notes).toEqual([]);
});

test("the service worker opens the kept page when the computer can't be reached", async () => {
  const source = await readFile(new URL("../src/phone/sw.js", import.meta.url), "utf8");
  const listeners: Record<string, (e: any) => void> = {}, store = new Map<string, any>();
  const net = { up: true, calls: [] as string[] };
  const answer = (body: string) => ({ ok: true, body, clone() { return this; } });
  const self = { location: { origin: "https://herdr.local:8789", host: "herdr.local:8789" }, addEventListener: (n: string, f: any) => { listeners[n] = f; }, skipWaiting() {}, clients: { claim() {} } };
  const timers = new Set<unknown>();
  const later = (f: () => void, ms: number) => { const id = setTimeout(() => { timers.delete(id); f(); }, ms); timers.add(id); return id; };
  new Function("self", "caches", "fetch", "setTimeout", "clearTimeout", source)(self, {
    open: async () => ({ addAll: async (all: string[]) => { for (const p of all) store.set(p, answer(`kept ${p}`)); }, match: async (p: string) => store.get(p), put: async (p: string, r: any) => store.set(p, r) }),
  }, async (p: string) => { net.calls.push(p); if (!net.up) throw new Error("offline"); return answer(`new ${p}`); }, later, (id: any) => { timers.delete(id); clearTimeout(id); });
  let done: Promise<unknown> = Promise.resolve();
  listeners.install({ waitUntil: (p: Promise<unknown>) => { done = p; } });
  await done;
  const get = async (url: string, method = "GET") => {
    let reply: any = null;
    listeners.fetch({ request: { url, method }, waitUntil() {}, respondWith: (p: Promise<any>) => { reply = p; } });
    return reply && (await reply).body;
  };
  expect(await get("https://herdr.local:8789/")).toBe("new /");
  // 답이 왔으면 기다리던 타이머를 거둬, 뒤늦게 "닿지 않음" 으로 적지 않습니다.
  expect(timers.size).toBe(0);
  net.up = false;
  // 떠 있을 때 받은 화면이 나오고, 이어지는 파일은 기다리지 않습니다.
  expect(await get("https://herdr.local:8789/#t=1")).toBe("new /");
  expect(await get("https://herdr.local:8789/nacl.js")).toBe("kept /nacl.js");
  // 대화 · 정보 · 인증서 주소와 다른 곳은 건드리지 않습니다.
  for (const url of ["https://herdr.local:8789/info", "https://herdr.local:8789/ca.cer", "https://herdr.local:8789/ws", "https://herdr.local:8789/?v=1", "https://a-b.trycloudflare.com/"]) expect(await get(url)).toBeNull();
  expect(await get("https://herdr.local:8789/", "POST")).toBeNull();
});

// 폰에서 보낸 글이 들어간 뒤에도 "보내는 중" 으로 남았습니다(12-29). 다시 연 대화는 기록의 끝부분만 받아, 그 앞에 들어간 글을 몰랐습니다.
test("a sent message stops showing as sending once the computer says it entered the chat", () => {
  const at = page.indexOf("  let skew = 0;\n"), end = page.indexOf("\n  }\n", page.indexOf("function dropPending(", at)) + 4;
  expect(at).toBeGreaterThan(0);
  const now = Date.now();
  const run = (pending: any[], calls: [string, boolean, number?][], offset = 0) => {
    new Function("pendingSent", "calls", "offset", `${page.slice(at, end)}; skew = offset; for (const c of calls) dropPending(...c);`)(pending, calls, offset);
    return pending.map(p => p.text);
  };
  const sent = (text: string, ago = 300_000, more = {}) => ({ t: "t7", text, at: now - ago, ...more });
  expect(run([sent("그림을 갱신해 줘")], [["그림을 갱신해 줘", false, now - 240_000]])).toEqual([]);
  // 보내기 전에 들어간 같은 글로는 빼지 않습니다. 끊긴 동안 쌓인 글도 남깁니다.
  expect(run([sent("ㅇㅇ")], [["ㅇㅇ", false, now - 900_000]])).toEqual(["ㅇㅇ"]);
  expect(run([sent("ㅇㅇ", 1000, { offline: true })], [["ㅇㅇ", false, now]])).toEqual(["ㅇㅇ"]);
  // 폰 시계가 컴퓨터보다 10분 빨라도 맞습니다(skew 는 폰 시각 - 컴퓨터 시각).
  expect(run([sent("이어서 해", 0)], [["이어서 해", false, now - 590_000]], 600_000)).toEqual([]);
  // 바로 이어 온 사건(시각을 주지 않음)은 전과 같습니다.
  expect(run([sent("이어서 해")], [["이어서 해", false]])).toEqual([]);
  expect(page).toContain("for (const e of body.entered || []) dropPending(e.t, false, e.at);");
});
