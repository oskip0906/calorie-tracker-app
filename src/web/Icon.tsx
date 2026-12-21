const paths = {
  Today: "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h3v3H8z",
  History: "M4 20V10m8 10V4m8 16v-7",
  Connections: "M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  refresh: "M20 10a8 8 0 1 0-1 7m1-13v6h-6",
  prev: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  down: "M5 9l7 7 7-7",
  time: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2",
  calendar: "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16",
  check: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0m-13 0 3 3 5-6",
  warn: "M12 3 2 21h20zM12 10v4m0 3v.25",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 11v5m0-8v.1",
  edit: "M4 16 16 4l4 4L8 20l-5 1zM14 6l4 4",
  zone: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18",
  offline: "M3 3l18 18M4 10a12 12 0 0 1 3-2m5-2q5 0 9 4M7 14q5-4 10 0m-6 4 1 1 1-1",
  note: "M4 4h16v13H9l-5 4zM8 9h8m-8 4h5",
  delete: "M4 6h16M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7",
  book: "M5 3h14v18H5zM9 3v18m3-13h4m-4 4h4",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
