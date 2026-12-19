// HERDR 한국어 판: 설정 › 폰입니다. 같은 와이파이 · 테더링의 폰 브라우저로 에이전트를 보고 시키는 서버(src/phone.rs)를 켜고 끄고,
// 일회용 QR 로 짝을 맺고, 짝 맺은 폰을 지웁니다. 상태는 phoneStatus() 로 읽고, 이 화면을 보는 동안 3초마다 다시 읽습니다(main.js).
// 켜져 있으면 화면을 열 때 첫 주소의 코드를 바로 보입니다. 주소를 바꾸면 그 주소의 코드를 새로 만듭니다.
// https · 알림(고르면 켬)은 이 컴퓨터가 만든 인증 기관을 기기에 설치해 https 로 열고 웹 푸시를 받게 합니다(src/phone/tls.rs · push.rs).
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { phoneStatus, phoneSet, phonePair, phoneForget, phoneHttps, window } from "herdr";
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
    cx.notify();
  },

  phone(t) {
    if (!this.phoneState) this.loadPhone();
    const s = this.phoneState;
    const addresses = s.addresses ?? [];
    const ip = this.phoneAddress();
    const code = this.phoneQr && this.phoneQr.expires > Date.now() ? this.phoneQr : null;
    const platform = window()?.platform;
    const access = this.group(t, "Browser access", [
      this.row(t, "Open from another device",
        "A phone, tablet or another computer on the same Wi-Fi or hotspot opens your agents in its browser: read the screen, send messages, stop, allow or deny. No app or keys to install.",
        this.toggle(t, "st-phone-on", Boolean(s.enabled), (_e, cx) => {
          this.phoneState = phoneSet(!s.enabled);
          this.phoneQr = null;
          if (this.phoneState.running) this.openPhone(cx);
          cx.notify();
        }), null),
      s.enabled ? this.row(t, "HTTPS and notifications",
        "Serve the page over HTTPS with this computer's own certificate authority. Install it once on each device; then the page opens over HTTPS and notifications arrive even when the screen is closed. On an iPhone, add the page to the Home Screen and open it like an app to get notifications.",
        this.toggle(t, "st-phone-https", Boolean(s.https), (_e, cx) => {
          this.phoneState = phoneHttps(!s.https);
          this.phoneQr = null;
          if (this.phoneState.running) this.openPhone(cx);
          cx.notify();
        }), null) : null,
      s.enabled && s.https && s.ca ? this.row(t, "Certificate", `Devices install it from the page that opens after scanning the code. SHA-256: ${s.ca.fingerprint}`, null) : null,
      s.error ? this.row(t, "Could not start", s.error, null) : null,
      s.running && addresses.length > 1 ? this.row(t, "This computer's address (in the code)",
        "Pick the address on the device's network. On an iPhone hotspot pick the long (IPv6) address or the .local name. The .local name stays the same when the address changes. Virtual adapters (VMs, VPN) are listed last.", null) : null,
      s.running && addresses.length > 1 ? this.phoneAddresses(t, addresses, ip) : null,
      s.running ? this.row(t, "Pair a device",
        addresses.length ? "Put the device on the same Wi-Fi as this computer, or connect this computer to the device's hotspot, then scan the code with its camera. A code works once, for 5 minutes." : "This computer has no Wi-Fi or wired address. Join the device's network first.",
        addresses.length ? this.button(t, "st-phone-pair", code ? "New code" : "Show code", (_e, cx) => this.showPhoneCode(ip, cx)) : null) : null,
      this.phoneError ? this.row(t, "Could not make a code", this.phoneError, null) : null,
      code ? this.phoneCode(t, code) : null,
      s.running ? this.row(t, "What the encryption covers", s.https
        ? "Messages are encrypted, so others on the network can't read them. Devices with the certificate get the page over HTTPS too; others get it over plain HTTP, which someone who takes over the network could swap."
        : "Messages are encrypted, so others on the network can't read them. The page itself comes over plain HTTP, so someone who takes over the network could swap it. Use it on your own hotspot or a network you trust.", null) : null,
    ]);
    const devices = s.devices ?? [];
    const paired = this.group(t, "Paired devices", devices.length
      ? devices.map((d, i) => this.row(t, d.name, d.push ? `Paired ${when(d.paired)} · Last seen ${when(d.seen)} · Notifications on` : `Paired ${when(d.paired)} · Last seen ${when(d.seen)}`,
        this.button(t, `st-phone-forget-${i}`, "Remove", (_e, cx) => { this.phoneState = phoneForget(d.key); cx.notify(); }, "danger")))
      : [this.row(t, "No devices yet", "Paired devices open without a code from then on.", null)]);
    const help = this.group(t, "If the device can't connect", [
      this.row(t, "Same network", "The device and this computer must be on the same Wi-Fi, or this computer on the device's hotspot. Guest and some office Wi-Fi keep devices apart.", null),
      platform === "macos" ? this.row(t, "macOS firewall", "If macOS asks whether Herdr may accept incoming connections, choose Allow. To change it later, see System Settings › Network › Firewall.", null) : null,
      platform === "windows" ? this.row(t, "Windows Firewall", "When Windows asks, allow Herdr on private networks. If this Wi-Fi is set to Public, change it to Private in Settings › Network & internet.", null) : null,
      this.row(t, "Keep this computer awake", "Sleep ends the connection. Set the cup at the bottom of the sidebar to keep awake always.", null),
    ]);
    return v_flex().w_full().gap(26).child(access).child(paired).child(help);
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
        .child(div().flex_none().text_size(11).text_color(t.dim).child(a.name === "bonjour" ? "This Mac's name (Bonjour)" : a.name));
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
