const icons = {
  journal: "M12 6C10 4 6 4 2 5v14c4-1 8-1 10 1 2-2 6-2 10-1V5c-4-1-8-1-10 1Zm0 0v14",
  history: "M4 4v16h17M9 15v-4m5 4V5m5 10V8",
  friends: "M15 21v-2a6 6 0 0 0-12 0v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm3-3a3.5 3.5 0 0 1 0 7m1 3a5.5 5.5 0 0 1 4 5v2",
  agents: "M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2m3 4a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  settings:
    "M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm9 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z",
  night: "M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11ZM17 3v5m-2.5-2.5h5",
  noon: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  morning: "M3 17h18M6 21h12M7 17a5 5 0 0 1 10 0M12 2v6m-3-3 3-3 3 3M3 9l2 2m16-2-2 2",
  date: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2Zm2-3v5m10-5v5M3 10h18",
  prev: "m15 6-6 6 6 6",
  next: "m9 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  close: "M6 6l12 12M6 18 18 6",
  refresh: "M20 10a8 8 0 1 0-1 7m1-13v6h-6",
  add: "M12 4v16M4 12h16",
  edit: "m4 16 12-12q2-2 4 0t0 4L8 20l-5 1ZM14 6l4 4",
  delete: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2",
  check: "m4 12 5 5L20 6",
  bowl: "M2 11h20a10 10 0 0 1-20 0ZM7 21h10M8 7l7-5m-2 5 8-4",
  system: "M3 4h18v13H3zM12 17v4m-4 0h8",
};

export function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d={icons[name]} />
    </svg>
  );
}
