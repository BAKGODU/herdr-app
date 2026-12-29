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
    { models: { accounts: [{ kind: "antigravity", usage }] } }, el, T, {}, () => ({}), () => {}, { getElementById: () => list }, () => list);
  try { draw(); } catch { /* 사용량 다음 칸(순위)은 여기서 보지 않습니다. */ }
  expect(texts.filter(t => /%/.test(t))).toEqual(["9%", "59%", "100%", "0%", "50%"]);
  // Antigravity 는 네 색 그라데이션을 쓴 만큼만 보이고, 그 안의 Claude 한도는 Claude 색이며, 90% 부터는 빨강입니다.
  expect(bars[1]).toMatch(/^width:59\.3%;background:linear-gradient\(90deg,#4285f4,#34a853,#fbbc04,#ea4335\) 0 0\/168\.\d+% 100% no-repeat$/);
  expect(bars[2]).toBe("width:100%;background:var(--err)");
  expect(bars[4]).toBe("width:50%;background:#d97757");
});

test("the service worker stays on this computer and the device key can't leave the browser", async () => {
  const sw = await readFile(new URL("../src/phone/sw.js", import.meta.url), "utf8");
  expect(sw).not.toMatch(/https?:\/\/|importScripts|fetch\(/);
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
