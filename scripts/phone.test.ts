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
  expect(page).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
});
