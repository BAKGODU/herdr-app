// HERDR 한국어 판: 설정 › 폰입니다. 같은 와이파이 · 테더링의 폰 브라우저로 에이전트를 보고 시키는 서버(src/phone.rs)를 켜고 끄고,
// 일회용 QR 로 짝을 맺고, 짝 맺은 폰을 지웁니다. 상태는 phoneStatus() 로 읽고, 이 화면을 보는 동안 3초마다 다시 읽습니다(main.js).
// 켜져 있으면 화면을 열 때 첫 주소의 코드를 바로 보입니다. 주소를 바꾸면 그 주소의 코드를 새로 만듭니다.
// 퍼블릭 접근은 네트워크 밖의 기기가 붙는 임시 주소를 정한 시간 동안 엽니다(src/phone/public.rs). 주소가 나오면 그 주소의 코드로 바꿉니다.
// https 는 늘 켭니다. 이 컴퓨터가 만든 인증 기관을 기기마다 한 번 설치해 https 로 열고 웹 푸시를 받습니다(src/phone/tls.rs · push.rs).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { phoneStatus, phoneSet, phonePair, phoneForget, phonePublic, window } from "herdr";
import { MONO } from "../ui.js";

// QR 둘레 여백 칸 수(QR 규격 4칸)와, 칸 크기를 정할 때 쓰는 QR 전체 폭(px)입니다. 폭 안에서 칸을 가장 크게(6~10px) 그립니다.
const QUIET = 4;
const QR_WIDTH = 360;
const cellOf = size => Math.max(6, Math.min(10, Math.floor(QR_WIDTH / (size + QUIET * 2))));
const when = ms => {
  const d = new Date(ms);
  const p = n => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export const phonePage = {
  loadPhone() {
    try {
      this.phoneState = phoneStatus();
    } catch (e) {
      this.phoneState = { enabled: false, running: false, port: 0, error: String(e?.message ?? e), addresses: [], devices: [] };
    }
    // 코드를 쓰고 나면(폰이 하나 늘면) 코드를 닫습니다.
    const count = this.phoneState.devices?.length ?? 0;
    if (this.phoneQr && count > (this.phoneDevices ?? count)) this.phoneQr = null;
    this.phoneDevices = count;
    // 퍼블릭 접근의 주소가 나오거나 닫히면 앞 주소의 코드를 버리고 새 주소의 코드를 만듭니다.
    const host = this.phoneState.public?.host ?? null;
    if (host !== (this.phonePublicHost ?? null)) {
      this.phonePublicHost = host;
      this.phoneIp = null;
      const ip = this.phoneAddress();
      this.phoneQr = null;
      if (this.phoneState.running && ip) this.showPhoneCode(ip);
    }
  },

  // 화면을 열거나 켤 때 코드를 바로 만듭니다(이미 살아 있는 코드가 있으면 그대로).
  openPhone(cx) {
    this.loadPhone();
    const ip = this.phoneAddress();
    if (this.phoneState.running && ip && !(this.phoneQr?.expires > Date.now())) this.showPhoneCode(ip, cx);
  },

  phoneAddress() {
    const addresses = this.phoneState?.addresses ?? [];
    return addresses.some(a => a.ip === this.phoneIp) ? this.phoneIp : addresses[0]?.ip ?? null;
  },

  showPhoneCode(ip, cx) {
    try {
      this.phoneQr = phonePair(ip);
      this.phoneError = null;
    } catch (e) {
      this.phoneQr = null;
      this.phoneError = String(e?.message ?? e);
    }
    cx?.notify();
  },

  // 퍼블릭 접근 바꾸기입니다: { on } · { minutes } · { extend }.
  changePublic(change, cx) {
    try {
      phonePublic(change);
      this.phoneError = null;
    } catch (e) {
      this.phoneError = String(e?.message ?? e);
    }
    this.loadPhone();
    cx.notify();
  },

  // 퍼블릭 접근 묶음: 스위치 · 열어 두는 시간 · 지금 상태 · cloudflared 설치 안내입니다.
  publicAccess(t, p, platform) {
    const on = p.state !== "off";
    const install = platform === "windows" ? "winget install --id Cloudflare.cloudflared" : "brew install cloudflared";
    const hours = m => m === 0 ? "Until turned off" : m === 60 ? "1 hour" : `${m / 60} hours`;
    return this.group(t, "Public access", [
      this.row(t, "Connect from outside this network",
        "Opens a temporary Cloudflare address, so devices on mobile data or another Wi-Fi can connect. Paired devices connect without scanning; a new device scans the code.",
        this.toggle(t, "st-phone-public", on, p.installed || on ? (_e, cx) => this.changePublic({ on: !on }, cx) : null)),
      !p.installed ? this.row(t, "Install cloudflared", `Public access runs Cloudflare's cloudflared program. Install it with: ${install}`,
        this.button(t, "st-phone-public-install", this.phoneCopied === install ? "Copied" : "Copy command", (_e, cx) => { cx.write_to_clipboard(install); this.phoneCopied = install; cx.notify(); })) : null,
      p.error && p.installed && !on ? this.row(t, "Public access is off", p.error, null) : null,
      this.row(t, "Keep it on", "Stays on when Herdr restarts, until this time is up or you turn it off. The address changes each time it opens again.",
        this.segmented(t, "st-phone-public-for", (p.choices ?? []).map(m => [m, hours(m)]), p.minutes, (m, cx) => this.changePublic({ minutes: m }, cx))),
      p.state === "starting" && p.error ? this.row(t, "Trying again by itself", p.error, null) : p.state === "starting" ? this.row(t, "Opening a temporary address", "This usually takes 10 seconds, sometimes up to two minutes. The code changes when the address is ready.", null) : null,
      p.state === "on" && !p.until ? this.row(t, "On until you turn it off", p.host, null) : p.state === "on" ? this.row(t, `Turns off at ${when(p.until ?? 0).slice(6)}`, p.host, this.button(t, "st-phone-public-extend", "Extend", (_e, cx) => this.changePublic({ extend: true }, cx))) : null,
      this.row(t, "For paired devices", "With notifications on, a device gets the new address in a notification and opens with one tap. Without them, open Herdr on it once on this network while public access is on.", null),
      this.row(t, "What Cloudflare can see", "Messages are encrypted between this computer and the device, and Cloudflare only passes them on. A device you pair on the temporary address also loads the page itself through Cloudflare, so pair on this network when you can. Whoever scans a code can direct your agents, so show it only to your own devices.", null),
      this.row(t, "Cloudflare's service", "The temporary address is a Cloudflare Quick Tunnel. It is free and needs no account, but Cloudflare offers it for testing with no uptime guarantee, and Cloudflare's terms apply.", null),
    ]);
  },

  phone(t) {
    if (!this.phoneState) this.loadPhone();
    const s = this.phoneState;
    const addresses = s.addresses ?? [];
    const ip = this.phoneAddress();
    const code = this.phoneQr && this.phoneQr.expires > Date.now() ? this.phoneQr : null;
    const platform = window()?.platform;
    const outside = Boolean(ip) && ip === (s.public?.host ?? null);
    const access = this.group(t, "Browser access", [
      this.row(t, "Open from another device",
        "A phone, tablet or another computer on the same Wi-Fi, hotspot or office network opens your agents in its browser: read the screen, send messages, stop, allow or deny. No app to install; each device installs this computer's certificate once.",
        this.toggle(t, "st-phone-on", Boolean(s.enabled), (_e, cx) => {
          this.phoneState = phoneSet(!s.enabled);
          this.phoneQr = null;
          if (this.phoneState.running) this.openPhone(cx);
          cx.notify();
        }), null),
      // HERDR 한국어 판: https 는 늘 켭니다(기기 키를 WebCrypto 로 두려면 https 가 필요). 켜기 단추는 없습니다.
      s.enabled && s.ca ? this.row(t, "Certificate", `Devices install it from the page that opens after scanning the code. SHA-256: ${s.ca.fingerprint}`, null) : null,
      s.error ? this.row(t, "Could not start", s.error, null) : null,
      s.running && addresses.length > 1 ? this.row(t, "This computer's address (in the code)",
        "Pick the address on the device's network. On an iPhone hotspot pick the long (IPv6) address or the .local name. The .local name stays the same when the address changes. Virtual adapters (VMs, VPN) are listed last.", null) : null,
      s.running && addresses.length > 1 ? this.phoneAddresses(t, addresses, ip) : null,
      s.running ? this.row(t, "Pair a device",
        outside ? "Scan the code with the device's camera from any network. A code works once, for 5 minutes."
          : addresses.length ? "Put the device on the same Wi-Fi as this computer, or connect this computer to the device's hotspot, then scan the code with its camera. A code works once, for 5 minutes." : "This computer has no Wi-Fi or wired address. Join the device's network first.",
        addresses.length ? this.button(t, "st-phone-pair", code ? "New code" : "Show code", (_e, cx) => this.showPhoneCode(ip, cx)) : null) : null,
      this.phoneError ? this.row(t, "Could not make a code", this.phoneError, null) : null,
      code ? this.phoneCode(t, code) : null,
      s.running ? this.row(t, "What the encryption covers",
        "Messages are encrypted, so others on the network can't read them. The page opens only over HTTPS with this computer's certificate, and each device keeps its key where the page's scripts can't read it.", null) : null,
    ]);
    const devices = s.devices ?? [];
    const paired = this.group(t, "Paired devices", devices.length
      // HERDR 한국어 판: 이름 옆에 짝을 맺은 주소를 둡니다. IP 로 맺은 기기는 네트워크가 바뀌면 다시 짝을 맺어야 해서 원인을 바로 보게 합니다.
      ? devices.map((d, i) => this.row(t, d.host ? `${d.name} · ${d.host}` : d.name, d.push ? `Paired ${when(d.paired)} · Last seen ${when(d.seen)} · Notifications on` : `Paired ${when(d.paired)} · Last seen ${when(d.seen)}`,
        // HERDR 한국어 판: 지우면 그 기기에서 다시 짝을 맺어야 하므로 한 번 더 눌러야 지웁니다.
        this.button(t, `st-phone-forget-${i}`, this.confirmForget === d.key ? "Click again to remove" : "Remove", (_e, cx) => {
          if (this.confirmForget !== d.key) { this.confirmForget = d.key; cx.notify(); return; }
          this.confirmForget = null;
          this.phoneState = phoneForget(d.key);
          cx.notify();
        }, "danger")))
      : [this.row(t, "No devices yet", "Paired devices open without a code from then on.", null)]);
    const help = this.group(t, "If the device can't connect", [
      this.row(t, "Same network", "The device and this computer must be on the same Wi-Fi, or this computer on the device's hotspot. Connections through a Tailscale address aren't accepted. Guest and some office Wi-Fi keep devices apart.", null),
      platform === "macos" ? this.row(t, "macOS firewall", "If macOS asks whether Herdr may accept incoming connections, choose Allow. To change it later, see System Settings › Network › Firewall.", null) : null,
      platform === "windows" ? this.row(t, "Windows Firewall", "When Windows asks, allow Herdr on private networks. If this Wi-Fi is set to Public, change it to Private in Settings › Network & internet.", null) : null,
      this.row(t, "Keep this computer awake", "Sleep ends the connection. Set the cup at the bottom of the sidebar to keep awake always.", null),
    ]);
    return v_flex().w_full().gap(26).child(access).when(Boolean(s.running && s.public), el => el.child(this.publicAccess(t, s.public, platform))).child(paired).child(help);
  },

  // 주소 고르기입니다. IPv6 주소는 길어 한 줄에 하나씩 둡니다. 이름 옆에 인터페이스(en0 등)를 적습니다.
  // 가상 어댑터(VM · VPN · 도커)는 접어 두고, 누르면 폅니다(고른 주소가 가상이면 늘 보임).
  phoneAddresses(t, addresses, ip) {
    const others = addresses.filter(a => a.virtual);
    const shown = this.phoneOthers ? addresses : addresses.filter(a => !a.virtual || a.ip === ip);
    const toggle = others.length ? [h_flex().id("st-phone-others").w_full().px(10).py(4).cursor_pointer().text_size(11.5).text_color(t.dim)
      .hover(s => s.text_color(t.foreground)).on_click((_e, cx) => { this.phoneOthers = !this.phoneOthers; cx.notify(); })
      .child(this.phoneOthers ? "Hide virtual adapters" : `Virtual adapters (${others.length})`)] : [];
    return v_flex().w_full().px(14).py(8).gap(4).children([...shown.map((a, i) => {
      const selected = a.ip === ip;
      return h_flex().id(`st-phone-ip-${i}`).w_full().px(10).py(6).gap(10).items_center().rounded(6).cursor_pointer()
        .border_1().border_color(selected ? t.accent : t.subtleBorder).bg(selected ? t.control : t.card)
        .hover(s => s.bg(t.controlHover))
        .on_click((_e, cx) => { this.phoneIp = a.ip; this.showPhoneCode(a.ip, cx); })
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_family(MONO).text_color(selected ? t.foreground : t.muted).child(a.ip))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(a.name === "bonjour" ? "This Mac's name (Bonjour)" : a.name === "public" ? "Public access" : a.name));
    }), ...toggle]);
  },

  // 짝 맺기 QR 입니다. 줄마다 이어진 검은 칸을 한 막대로 그려 그릴 칸 수를 줄입니다. 아래에 같은 주소를 글로 둡니다.
  // 화면의 주소는 일회용 값(#p=)을 뺀 것이고, 링크 복사는 그 값까지 담아 다른 컴퓨터(카메라 없음)에 보내 짝을 맺게 합니다.
  phoneCode(t, code) {
    const { size, rows } = code.qr;
    const CELL = cellOf(size);
    const line = row => {
      const runs = [];
      for (let i = 0; i < size;) {
        let j = i;
        while (j < size && row[j] === row[i]) j++;
        runs.push(div().w((j - i) * CELL).h(CELL).flex_none().when(row[i] === "1", el => el.bg("#000000")));
        i = j;
      }
      return h_flex().children(runs);
    };
    return v_flex().id("st-phone-code").w_full().px(14).py(14).gap(10).items_center()
      .child(v_flex().p(QUIET * CELL).bg("#ffffff").rounded(6).children(rows.map(line)))
      .child(div().max_w_full().text_size(11).font_family(MONO).text_color(t.dim).child(code.url.replace(/#.*/, "")))
      .child(div().text_size(11.5).text_color(t.muted).child(`Valid until ${when(code.expires).slice(6)}`))
      .child(this.button(t, "st-phone-copy", this.phoneCopied === code.url ? "Copied" : "Copy link", (_e, cx) => {
        cx.write_to_clipboard(code.url);
        this.phoneCopied = code.url;
        cx.notify();
      }))
      .child(div().text_size(11).text_color(t.dim).child("To open on another computer, send it this link. It works once, like the code."));
  },
};
