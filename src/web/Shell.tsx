import type { MouseEvent, ReactNode } from "react";
import { Icon, type IconName } from "@/components/teddyui/icon";
import { TabBar, TabBarItem } from "@/components/teddyui/tab-bar";
import { TopBar, TopBarActions, TopBarBrand, TopBarLink, TopBarNav } from "@/components/teddyui/top-bar";
import type { useAppearance } from "./appearance.js";
import tomato from "./favicon.svg?no-inline";
import { usePhone } from "./hooks.js";
import { IconButton } from "./ui.js";

export const views = { journal: "Journal", history: "History", friends: "Friends", agents: "Agents", settings: "Settings" };
export type View = keyof typeof views;
export type Appearance = ReturnType<typeof useAppearance>;

const icons: Record<View, IconName> = {
  journal: "list",
  history: "bar-chart",
  friends: "user",
  agents: "link",
  settings: "settings",
};

type ShellProps = {
  appearance: Appearance;
  view?: View;
  friends?: boolean;
  go?: (view: View) => void;
  children: ReactNode;
};

export function Shell({ appearance: { dark, setTheme }, view, go, friends, children }: ShellProps) {
  const phone = usePhone();
  const link = (v: View) => ({
    id: "nav-" + v,
    href: "#" + v,
    active: view === v,
    onClick(event: MouseEvent) {
      event.preventDefault();
      go?.(v);
    },
  });
  const all = (Object.keys(views) as View[]).filter((v) => v !== "friends" || friends);
  return (
    <>
      <a
        href="#app"
        className="skip"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("app")?.focus();
        }}
      >
        Skip to content
      </a>
      <TopBar sticky>
        <TopBarBrand render={<span />}>
          <img src={tomato} width="22" height="22" alt="" />
          Calorie Tracker
        </TopBarBrand>
        {go && !phone && (
          <TopBarNav>
            {all.map((v) => (
              <TopBarLink key={v} {...link(v)}>
                <Icon name={icons[v]} />
                {views[v]}
              </TopBarLink>
            ))}
          </TopBarNav>
        )}
        <TopBarActions>
          <IconButton
            id="theme"
            icon={dark ? "sun" : "moon"}
            label={dark ? "Switch to light theme" : "Switch to dark theme"}
            onClick={() => setTheme(dark ? "light" : "dark")}
          />
        </TopBarActions>
      </TopBar>
      <main id="app" tabIndex={-1}>
        {children}
      </main>
      {go && phone && (
        <TabBar position="fixed">
          {all.map((v) => (
            <TabBarItem key={v} {...link(v)} icon={icons[v]} label={views[v]} />
          ))}
        </TabBar>
      )}
    </>
  );
}
