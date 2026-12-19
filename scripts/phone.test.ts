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

// HERDR 한국어 판: https · 알림입니다. 서비스 워커도 바깥 주소를 부르지 않고, https 로 넘긴 짝 맺은 값(#m=)은 바로 주소창에서 지웁니다.
test("the service worker stays on this computer and the moved pairing leaves the address bar", async () => {
  const sw = await readFile(new URL("../src/phone/sw.js", import.meta.url), "utf8");
  expect(sw).not.toMatch(/https?:\/\/|importScripts|fetch\(/);
  expect(sw).toContain("showNotification");
  const moved = page.indexOf("const movedCred");
  expect(moved).toBeGreaterThan(0);
  expect(page.slice(moved, moved + 600)).toContain("history.replaceState(history.state, \"\", location.pathname)");
  // https 로 옮길 때는 짝이 된 뒤 맺은 값(#m=)만 들고 갑니다(QR 의 일회용 코드는 http 에서 이미 씀).
  expect(page).toContain("location.replace(`https://${host}/#m=` + b64url(");
});
