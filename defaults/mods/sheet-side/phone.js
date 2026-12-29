// HERDR 한국어 판: 사이드바 아래 바의 폰(Phone) 팝업입니다. 머신 메뉴처럼 작은 창에서 폰에서 보기(src/phone.rs)를 바로 다룹니다.
// 켜기 · 끄기, 연결된 기기, 퍼블릭 접근(네트워크 밖에서 붙는 임시 주소), 네트워크 고르기(가상 어댑터는 접어 둠), 짝 맺기 QR · 새 코드, 폰 설정 열기입니다.
// 폰 함수(phoneStatus · phoneSet · phonePair · phonePublic)는 설정 화면과 이 사이드바 mod 에만 열려 있습니다(src/mods.rs). 다른 곳의 시험 대역(mock)에 없어도
// 이 파일을 읽을 수 있게 이름 하나하나가 아니라 묶음(herdr.*)으로 가져옵니다.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import * as herdr from "herdr";

// QR 둘레 여백 칸 수(QR 규격 4칸)와, 칸 크기를 정할 때 쓰는 QR 전체 폭(px)입니다.
// 칸이 작으면(큰 모니터에서 4px 은 약 1mm) 폰 카메라가 칸을 가르지 못해, 폭 안에서 가장 크게 그립니다.
const QUIET = 4;
const QR_WIDTH = 300;
const cellOf = size => Math.max(4, Math.min(8, Math.floor(QR_WIDTH / (size + QUIET * 2))));
const hm = ms => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

export class PhonePopup {
  constructor(_options, cx) {
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.others = false;
    this.load(cx);
    // 2초마다 상태(연결된 기기 · 코드를 썼는지)를 다시 읽습니다.
    cx.timer.every(2000, cx => { this.load(cx, true); cx.notify(); });
  }

  load(cx, quiet) {
    try {
      this.state = herdr.phoneStatus();
      this.error = null;
    } catch (e) {
      this.state = null;
      this.error = String(e?.message ?? e);
    }
    // 코드를 쓰고 나면(기기가 하나 늘면) 새 코드로 바꿉니다. 켜져 있고 살아 있는 코드가 없으면 첫 주소의 코드를 만듭니다.
    const count = this.state?.devices?.length ?? 0;
    if (this.code && count > (this.devices ?? count)) this.code = null;
    this.devices = count;
    // 퍼블릭 접근의 주소가 나오거나 닫히면 그 주소의 코드(닫혔으면 네트워크 주소의 코드)로 바꿉니다.
    const host = this.state?.public?.host ?? null;
    if (host !== (this.publicHost ?? null)) { this.publicHost = host; this.chosen = null; this.code = null; }
    if (this.state?.running && !(this.code?.expires > Date.now())) this.pair(this.ip(), quiet ? null : cx);
  }

  ip() {
    const list = this.state?.addresses ?? [];
    return list.some(a => a.ip === this.chosen) ? this.chosen : list[0]?.ip ?? null;
  }

  pair(ip, cx) {
    if (!ip) return;
    try {
      this.code = herdr.phonePair(ip);
      this.codeError = null;
    } catch (e) {
      this.code = null;
      this.codeError = String(e?.message ?? e);
    }
    cx?.notify();
  }

  toggle(cx) {
    try {
      this.state = herdr.phoneSet(!this.state?.enabled);
    } catch (e) {
      this.error = String(e?.message ?? e);
    }
    this.code = null;
    if (this.state?.running) this.pair(this.ip(), cx);
    cx.notify();
  }

  // 퍼블릭 접근 바꾸기입니다({ on } · { extend }). 주소는 몇 초 뒤에 나와 load 가 받습니다.
  public(change, cx) {
    try {
      this.state = herdr.phonePublic(change);
    } catch (e) {
      this.error = String(e?.message ?? e);
    }
    this.load(cx);
    cx.notify();
  }

  // 퍼블릭 접근 칸: 스위치와 지금 상태 한두 줄입니다.
  publicPart(t, p) {
    const on = p.state !== "off";
    const line = (text, color) => div().px(4).text_size(11.5).line_height("16px").text_color(color ?? t.dim).child(text);
    const small = (id, label, onClick) => div().id(id).flex_none().px(8).h(24).flex().items_center().rounded(6).border_1().border_color(t.border).cursor_pointer()
      .text_size(11.5).text_color(t.foreground).hover(st => st.bg(t.hover)).on_click(onClick).child(label);
    const install = herdr.window()?.platform === "windows" ? "winget install --id Cloudflare.cloudflared" : "brew install cloudflared";
    return v_flex().gap(4).pt(2)
      .child(h_flex().px(4).gap(8).items_center()
        .child(div().flex_1().text_size(12).font_medium().text_color(t.foreground).child("Public access"))
        .child(div().id("phone-public").w(32).h(18).rounded_full().p(2).flex().bg(on ? t.accent : t.border).when(on, el => el.justify_end())
          .when(p.installed || on, el => el.cursor_pointer().on_click((_e, cx) => this.public({ on: !on }, cx))).when(!p.installed && !on, el => el.opacity(0.5))
          .child(div().size(14).rounded_full().bg(on ? t.accent_foreground : "#ffffff"))))
      .when(!on && p.installed && !p.error, el => el.child(line("Connect from outside this network.")))
      .when(!on && !p.installed, el => el.child(line("Needs cloudflared. Install it with this command."))
        .child(h_flex().px(4).gap(6).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(install))
          .child(small("phone-public-install", this.copied === install ? "Copied" : "Copy", (_e, cx) => { cx.write_to_clipboard(install); this.copied = install; cx.notify(); }))))
      .when(!on && p.installed && Boolean(p.error), el => el.child(line(p.error ?? "", t.blocked)))
      .when(p.state === "starting" && !p.error, el => el.child(line("Opening a temporary address. This usually takes 10 seconds, sometimes up to two minutes.")))
      .when(p.state === "starting" && Boolean(p.error), el => el.child(line(p.error ?? "", t.blocked)).child(line("Trying again by itself")))
      .when(p.state === "on" && !p.until, el => el.child(line("On until you turn it off", t.accent)))
      .when(p.state === "on" && Boolean(p.until), el => el
        .child(h_flex().px(4).gap(6).items_center()
          .child(div().flex_1().text_size(11.5).text_color(t.accent).child(`Turns off at ${hm(p.until ?? 0)}`))
          .child(small("phone-public-extend", "Extend", (_e, cx) => this.public({ extend: true }, cx)))))
      .when(p.state === "on", el => el.child(line("Paired devices connect without scanning.")));
  }

  render(t) {
    const s = this.state;
    const close = () => herdr.closeOverlay(herdr.props().overlay);
    const on = Boolean(s?.enabled);
    const ip = this.ip();
    const addresses = s?.addresses ?? [];
    // 퍼블릭 접근의 주소가 있으면 그것만 펼쳐 두고, 네트워크 주소는 접습니다(QR 과 단추가 팝업 안에 다 보이게).
    const open = Boolean(s?.public?.host);
    const folded = a => a.virtual || (open && a.name !== "public" && a.ip !== ip);
    const main = addresses.filter(a => !folded(a));
    const others = addresses.filter(folded);
    const online = (s?.devices ?? []).filter(d => d.online);
    const row = (id, label, hint, selected, onClick) => h_flex().id(id).h(28).px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .when(selected, el => el.bg(t.selected)).hover(st => st.bg(t.hover)).on_click(onClick)
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(selected ? t.foreground : t.muted).child(label))
      .when(Boolean(hint), el => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(hint)));
    const outside = Boolean(ip) && ip === (s?.public?.host ?? null);
    const address = (a, i) => row(`phone-ip-${i}`, a.ip, a.name === "bonjour" ? "This Mac's name (Bonjour)" : a.name === "public" ? "Public access" : a.name, a.ip === ip, (_e, cx) => { this.chosen = a.ip; this.pair(a.ip, cx); });
    return v_flex().id("sheet-phone-popup").track_focus(this.focus).w_full().min_h(0).overflow_y_scroll().p(8).gap(6).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => { if (e.key === "escape") { close(); cx.stop_propagation(); } })
      // 머리: 이름 · 켜기 스위치
      .child(h_flex().px(4).gap(8).items_center()
        .child(svg("frame/settings/smartphone.svg").size(15).flex_none().text_color(t.muted))
        .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("Browser"))
        .child(div().id("phone-on").w(32).h(18).rounded_full().p(2).flex().cursor_pointer().bg(on ? t.accent : t.border).when(on, el => el.justify_end())
          .on_click((_e, cx) => this.toggle(cx)).child(div().size(14).rounded_full().bg(on ? t.accent_foreground : "#ffffff"))))
      .when(Boolean(this.error ?? s?.error), el => el.child(div().px(4).text_size(11.5).text_color(t.blocked).child(this.error ?? s.error)))
      .when(!on, el => el.child(div().px(4).text_size(11.5).text_color(t.dim)
        .child("Turn it on to open your agents in the browser of a phone, tablet or another computer on the same Wi-Fi or hotspot.")))
      // 연결된 기기
      .when(on, el => el.child(div().px(4).text_size(11.5).text_color(online.length ? t.accent : t.dim)
        .child(online.length ? `Connected: ${online.map(d => d.name).join(", ")}` : `${(s?.devices ?? []).length} paired · none connected`)))
      // 퍼블릭 접근
      .when(on && Boolean(s?.running && s?.public), el => el.child(this.publicPart(t, s.public)))
      // 네트워크
      .when(on && addresses.length > 0, el => el
        .child(div().px(4).pt(2).text_size(11).font_medium().text_color(t.dim).child("This computer's address (in the code)"))
        .child(v_flex().gap(1).children(main.map(address)))
        .when(others.length > 0, el => el.child(row("phone-others", open ? (this.others ? "Hide other addresses" : `Other addresses (${others.length})`) : this.others ? "Hide virtual adapters" : `Virtual adapters (${others.length})`, null, false,
          (_e, cx) => { this.others = !this.others; cx.notify(); })))
        .when(this.others, el => el.child(v_flex().gap(1).children(others.map((a, i) => address(a, main.length + i))))))
      // QR
      .when(on && Boolean(this.code), el => el.child(this.qr(t, this.code))
        // 다른 네트워크에서 찍으면 기기 화면 자체가 열리지 않아, 같은 네트워크 안내를 QR 바로 아래에 둡니다.
        // 퍼블릭 접근의 주소는 켤 때마다 바뀌어, 새 기기는 그때마다 찍습니다.
        .child(div().px(4).text_size(11.5).line_height("16px").text_color(t.muted).child(outside
          ? "A new device scans this code from any network. The address changes each time it opens again, so the code has to be scanned again."
          : "Put the device on the same Wi-Fi as this computer, or this computer on the device's hotspot, then scan.")))
      .when(on && Boolean(this.codeError), el => el.child(div().px(4).text_size(11.5).text_color(t.blocked).child(this.codeError)))
      .when(on && Boolean(ip), el => el.child(h_flex().px(4).gap(6).items_center()
        .child(div().flex_1().text_size(11).text_color(t.dim).child(this.code ? `Valid until ${hm(this.code.expires)}` : ""))
        // 링크 복사: 일회용 값까지 담은 링크라, 카메라가 없는 다른 컴퓨터에 보내 브라우저로 열어 짝을 맺습니다.
        .when(Boolean(this.code), el => el.child(div().id("phone-copy-link").px(8).h(24).flex().items_center().rounded(6).border_1().border_color(t.border).cursor_pointer()
          .text_size(11.5).text_color(t.foreground).hover(st => st.bg(t.hover))
          .on_click((_e, cx) => { cx.write_to_clipboard(this.code.url); this.copied = this.code.url; cx.notify(); })
          .child(this.copied === this.code?.url ? "Copied" : "Copy link")))
        .child(div().id("phone-new-code").px(8).h(24).flex().items_center().rounded(6).border_1().border_color(t.border).cursor_pointer()
          .text_size(11.5).text_color(t.foreground).hover(st => st.bg(t.hover)).on_click((_e, cx) => this.pair(ip, cx)).child("New code"))))
      // 설정
      .child(div().mx(2).my(2).h(1).bg(t.border))
      .child(row("phone-settings", "Browser settings", null, false, () => { close(); herdr.run("app.settings", { section: "phone" }); }));
  }

  // 짝 맺기 QR 입니다(설정 › 폰과 같은 그리기: 줄마다 이어진 검은 칸을 한 막대로).
  qr(t, code) {
    const { size, rows } = code.qr;
    const CELL = cellOf(size);
    const line = r => {
      const runs = [];
      for (let i = 0; i < size;) {
        let j = i;
        while (j < size && r[j] === r[i]) j++;
        runs.push(div().w((j - i) * CELL).h(CELL).flex_none().when(r[i] === "1", el => el.bg("#000000")));
        i = j;
      }
      return h_flex().children(runs);
    };
    return h_flex().justify_center().child(v_flex().p(QUIET * CELL).bg("#ffffff").rounded(6).children(rows.map(line)));
  }
}
