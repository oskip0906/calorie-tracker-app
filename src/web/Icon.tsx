const icons = {
  journal: "M4 6h16M4 12h16M4 18h10",
  history: "M4 19h16M7 15v-4m5 4V6m5 9v-6",
  agents: "M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 4a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  settings:
    "M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm9 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z",
  night: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z",
  noon: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4m11.4-11.4 1.4-1.4",
  monitor: "M3 5h18v12H3V5Zm5 16h8m-4-4v4",
  prev: "m15 6-6 6 6 6",
  next: "m9 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  close: "M6 6l12 12M6 18 18 6",
  refresh: "M20 10a8 8 0 1 0-1 7m1-13v6h-6",
  add: "M12 5v14M5 12h14",
  delete: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  edit: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z",
  more: "M6 12a1 1 0 1 0 0-0.01M12 12a1 1 0 1 0 0-0.01M18 12a1 1 0 1 0 0-0.01",
  calendar: "M4 6h16v14H4V6Zm4-3v3m8-3v3M4 10h16",
  check: "m5 13 4 4L19 7",
  copy: "M8 8h11v11H8V8ZM5 15H4V4h11v1",
  shield: "M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6l-7-3Z",
  arrowRight: "M5 12h14m-6-6 6 6-6 6",
  arrowLeft: "M19 12H5m6 6-6-6 6-6",
  notes: "M4 6h16M4 11h16M4 16h10",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-5a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0-3.5a.5.5 0 1 0 0-1 .5.5 0 0 0 0 1Z",
};

export type IconName = keyof typeof icons;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d={icons[name]} />
    </svg>
  );
}
