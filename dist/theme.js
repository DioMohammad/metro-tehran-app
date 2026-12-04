(() => {
  const root = document.documentElement;
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const storageKey = "tehran-metro-theme";
  const meta = document.querySelector('meta[name="theme-color"]');
  let preference;
  let button;

  try {
    preference = localStorage.getItem(storageKey);
  } catch {
    // The theme can still be changed for the current page.
  }

  function applyTheme() {
    const theme = preference === "light" || preference === "dark"
      ? preference : system.matches ? "dark" : "light";
    root.dataset.theme = theme;
    meta.content = theme === "dark" ? "#101b22" : "#eef3f6";
    button?.setAttribute("aria-pressed", String(theme === "dark"));
    document.dispatchEvent(new Event("metro-themechange"));
  }

  applyTheme();
  system.addEventListener("change", applyTheme);
  document.addEventListener("DOMContentLoaded", () => {
    button = document.querySelector("#theme-toggle");
    button.hidden = false;
    button.setAttribute("aria-pressed", String(root.dataset.theme === "dark"));
    button.addEventListener("click", () => {
      preference = root.dataset.theme === "dark" ? "light" : "dark";
      try {
        localStorage.setItem(storageKey, preference);
      } catch {
        // Keep the selected theme in memory when storage is unavailable.
      }
      applyTheme();
    });
  });
})();
