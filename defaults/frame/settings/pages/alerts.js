import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { MONO } from "../ui.js";
import { playSound, run, window } from "herdr";

export const alertsPage = {
  alerts(t) {
    const sounds = this.person.sounds ?? {};
    const on = sounds.enabled !== false;
    const file = (f) => (f ? div().font_family(MONO).child(f.split(/[\\/]/).pop()) : "Herdr's sound");
    return v_flex().w_full().gap(26)
      .child(this.group(t, "Sounds", [
        this.row(
          t,
          "Play sounds",
          "When an agent needs you, and when one finishes while you're not looking.",
          this.toggle(t, "st-sounds", on, (_e, cx) => this.change((p) => (p.sounds = { ...(p.sounds ?? {}), enabled: !on }), cx, "sounds")),
          "sounds",
        ),
        this.row(t, "An agent needs you", file(sounds.blocked), this.button(t, "st-play-blocked", "Play", () => playSound("blocked"))),
        this.row(t, "An agent finished", file(sounds.done), this.button(t, "st-play-done", "Play", () => playSound("done"))),
      ], "Want your own sounds? Ask your agent to set sounds.done and sounds.blocked in settings.json to an MP3."))
      .child(this.group(t, "Notifications", [
        // HERDR 한국어 판: 에이전트 알림을 종류마다 켜고 끕니다(settings.json 의 alerts). 스페이스마다 끄려면 스페이스 메뉴의 알림 끄기를 씁니다.
        this.row(
          t,
          "When an agent needs you",
          "A sound and a notification when it asks for input or approval.",
          this.toggle(t, "st-alert-blocked", this.person.alerts?.blocked !== false, (_e, cx) => this.change((p) => {
            p.alerts = { ...(p.alerts ?? {}), blocked: p.alerts?.blocked === false };
          }, cx, "alerts")),
          "alerts",
        ),
        this.row(
          t,
          "When an agent finishes",
          "A sound and a notification when it finishes while you're not looking.",
          this.toggle(t, "st-alert-done", this.person.alerts?.done !== false, (_e, cx) => this.change((p) => {
            p.alerts = { ...(p.alerts ?? {}), done: p.alerts?.done === false };
          }, cx, "alerts")),
          "alerts",
        ),
        this.row(
          t,
          "Show notifications",
          "Choose where Herdr shows app and agent alerts.",
          this.segmented(t, "st-notifications", [
            ["in_app", "In-app"], ["system", "System"],
          ], this.person.notifications ?? "in_app", (value, cx) => this.change((p) => {
            if (value === "in_app") delete p.notifications;
            else p.notifications = value;
          }, cx, "notifications")),
          "notifications",
        ),
        // HERDR 한국어 판: macOS 가 Herdr 의 알림을 막았으면 알리고 시스템 설정을 여는 단추를 둡니다. 그동안 알림은 앱 안에 보입니다.
        ...(this.person.notifications === "system" && window()?.notifications_blocked ? [this.row(
          t,
          "macOS is blocking Herdr's notifications",
          "Alerts show inside Herdr until you allow them in System Settings > Notifications.",
          this.button(t, "st-notification-settings", "Open System Settings", () => run("app.notification_settings")),
        )] : []),
        this.row(
          t,
          "Send a test notification",
          window()?.platform === "macos"
            ? "macOS may ask for permission the first time."
            : "See how a notification shows outside Herdr.",
          this.button(t, "st-test-notification", "Send", () => run("app.test_notification")),
        ),
      ]));
  },
};
