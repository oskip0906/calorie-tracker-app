// Apply the palette before the stylesheet and app bundle can paint.
{
  let theme;
  try {
    theme = localStorage.getItem("calorie-theme");
  } catch {
    // Storage may be unavailable. Use the system setting.
  }
  if (theme !== "light" && theme !== "dark") {
    theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.documentElement.classList.toggle("dark", theme === "dark");
}
