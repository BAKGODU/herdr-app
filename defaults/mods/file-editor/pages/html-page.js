// HERDR ko: Python 이 없는 윈도우에서 HTML 파일의 미리보기를 그립니다(맥은 html-preview.py 가 맡음).
// preview.js 가 창 없는 Edge 의 빈 페이지에서 띄웁니다. 받은 HTML 은 실행하지 않고 읽기만 해(DOMParser),
// 프로젝트 폴더 안의 그림 · 스타일시트 · 글꼴을 data: 로 바꿔 넣은 뒤 페이지를 갈아 끼웁니다.
// 페이지의 CSP 가 이 스크립트(nonce) 밖의 스크립트와 data: 밖의 주소를 모두 막아, 바꾸지 못한 주소는 불리지 않습니다.
(() => {
  const TYPES = {
    png: "image/png", apng: "image/apng", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    svg: "image/svg+xml", avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon",
    woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", css: "text/css",
  };
  const MAX_ASSET = 8 * 1024 * 1024, MAX_TOTAL = 48 * 1024 * 1024, MAX_ASSETS = 400;
  // 스타일시트가 같은 그림을 여러 번 쓰면 쓴 자리마다 통째로 들어갑니다. 넣은 글자가 이만큼을 넘으면 그다음 그림은 빼고 그립니다.
  const MAX_CHARS = 200 * 1024 * 1024;

  // options: { text, page, root } (page · root 는 file: 주소, root 는 / 로 끝남)
  // 다 그리지 못하면 빈 화면 대신 그림 · 스타일시트 파일을 뺀 페이지를 그립니다(root 가 없는 폴더라 아무 파일도 읽지 않음).
  globalThis.showHtml = options => draw(options).catch(() => draw({ ...options, root: "file:///none/" }));
  async function draw({ text, page, root }) {
    const parsed = new DOMParser().parseFromString(text, "text/html"), folder = new URL(".", page).href, host = new URL(root).host;
    let total = 0, count = 0, chars = 0;
    const loaded = new Map();

    // 프로젝트 폴더 밖 · 숨긴 폴더 · 모르는 형식 · 다른 컴퓨터의 주소는 읽지 않습니다.
    function locate(address, base) {
      address = String(address ?? "").trim();
      if (!address || address.startsWith("#") || /^\s*(?:\/\/|\\)/.test(address) || (/^[a-z][a-z\d+.-]*:/i.test(address) && !/^file:/i.test(address))) return null;
      let url;
      try { url = address.startsWith("/") ? new URL(address.slice(1), root) : new URL(address, base); } catch { return null; }
      url.hash = url.search = "";
      if (url.protocol !== "file:" || url.host !== host || !url.href.toLowerCase().startsWith(root.toLowerCase()) || /%(?:2f|5c|00)/i.test(url.href)) return null;
      const inside = url.href.toLowerCase().startsWith(folder.toLowerCase()) ? url.href.slice(folder.length) : url.href.slice(root.length);
      if (inside.split("/").some(part => part.startsWith("."))) return null;
      const type = TYPES[/\.([a-z\d]+)$/i.exec(url.pathname)?.[1]?.toLowerCase()];
      return type ? { href: url.href, type } : null;
    }

    // 창 없이 돌릴 때의 가상 시간은 Blob · FileReader 를 기다려 주지 않아 바이트를 직접 다룹니다.
    async function bytes(found) {
      if (++count > MAX_ASSETS) return null;
      try {
        // 다 받기 전에 크기를 세어, 한도를 넘는 파일은 그 자리에서 그만 읽습니다.
        const reader = (await fetch(found.href)).body.getReader(), pieces = [];
        let size = 0;
        for (let part; !(part = await reader.read()).done;) {
          size += part.value.length; total += part.value.length;
          if (size > MAX_ASSET || total > MAX_TOTAL) { reader.cancel().catch(() => {}); return null; }
          pieces.push(part.value);
        }
        const data = new Uint8Array(size);
        let at = 0;
        for (const piece of pieces) { data.set(piece, at); at += piece.length; }
        return data;
      } catch { return null; }
    }
    function base64(data) {
      const pieces = [];
      for (let i = 0; i < data.length; i += 24576) pieces.push(btoa(String.fromCharCode(...data.subarray(i, i + 24576)))); // 3 의 배수라 조각을 그대로 잇습니다.
      return pieces.join("");
    }

    function asData(address, base) {
      const found = locate(address, base);
      if (!found || found.type === "text/css") return null;
      if (!loaded.has(found.href)) loaded.set(found.href, (async () => {
        const data = await bytes(found);
        return data && `data:${found.type};base64,${base64(data)}`;
      })());
      return loaded.get(found.href);
    }

    async function replaceAll(source, pattern, make) {
      const pieces = [];
      let from = 0;
      for (const match of source.matchAll(pattern)) {
        pieces.push(source.slice(from, match.index), await make(match));
        from = match.index + match[0].length;
      }
      return pieces.join("") + source.slice(from);
    }

    async function css(source, base, depth = 0) {
      source = await replaceAll(source, /@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?([^;]*);/gi, async match => {
        const inner = depth < 4 ? await sheet(match[2], base, depth + 1) : "", media = match[3].trim();
        return media ? `@media ${media}{${inner}}` : inner;
      });
      return replaceAll(source, /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]*))\s*\)/gi, async match => {
        const address = match[1] ?? match[2] ?? match[3];
        if (/^\s*(?:data:|#)/i.test(address)) return match[0];
        const data = await asData(address, base) ?? "data:,";
        return (chars += data.length) > MAX_CHARS ? 'url("data:,")' : `url("${data}")`;
      });
    }

    async function sheet(address, base, depth = 0) {
      const found = locate(address, base);
      if (found?.type !== "text/css") return "";
      const data = await bytes(found);
      return data ? css(new TextDecoder().decode(data), found.href, depth) : "";
    }

    const base = (() => {
      const own = parsed.querySelector("base[href]")?.getAttribute("href");
      try { return own && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(own) ? new URL(own.replace(/^\//, ""), own.startsWith("/") ? root : page).href : page; } catch { return page; }
    })();
    parsed.querySelectorAll("script, base, iframe, frame, object, embed, portal, meta[http-equiv]").forEach(node => node.remove());

    const jobs = [];
    for (const link of parsed.querySelectorAll("link")) {
      if (!/(?:^|\s)stylesheet(?:\s|$)/i.test(link.rel) || /(?:^|\s)alternate(?:\s|$)/i.test(link.rel)) { link.remove(); continue; }
      jobs.push(sheet(link.getAttribute("href"), base).then(text => {
        const style = parsed.createElement("style");
        if (link.media) style.media = link.media;
        style.textContent = text;
        link.replaceWith(style);
      }));
    }
    for (const style of parsed.querySelectorAll("style")) jobs.push(css(style.textContent, base).then(text => { style.textContent = text; }));
    for (const node of parsed.querySelectorAll("[style*='url' i]")) jobs.push(css(node.getAttribute("style"), base).then(text => node.setAttribute("style", text)));
    // 여러 크기로 적은 그림(srcset)은 맨 앞 주소만 씁니다.
    const first = set => String(set ?? "").trim().split(/[\s,]/)[0];
    for (const node of parsed.querySelectorAll("img, source, input[type=image], video[poster], image")) {
      const name = ["src", "href", "xlink:href", "poster"].find(key => node.hasAttribute(key));
      const address = name ? node.getAttribute(name) : first(node.getAttribute("srcset"));
      if (!address || /^\s*data:/i.test(address)) continue;
      jobs.push(Promise.resolve(asData(address, base)).then(data => put(node, name, data)));
    }
    function put(node, name, data) {
      if (node.hasAttribute("srcset")) { node.removeAttribute("srcset"); if (!name || node.localName === "source") name = node.localName === "source" ? "srcset" : "src"; }
      if (name) node.setAttribute(name, data ?? "data:,");
      node.removeAttribute("loading");
    }
    await Promise.all(jobs);
    document.replaceChild(document.adoptNode(parsed.documentElement), document.documentElement);
    await Promise.all([...document.images].map(image => image.decode().catch(() => {})));
    await document.fonts.ready;
  }
})();
