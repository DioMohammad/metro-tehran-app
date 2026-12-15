(() => {
  const toggle = document.querySelector(".menu-toggle");
  const menu = document.getElementById(toggle.getAttribute("aria-controls"));

  function setOpen(open) {
    toggle.setAttribute("aria-expanded", String(open));
  }

  toggle.addEventListener("click", () => {
    setOpen(toggle.getAttribute("aria-expanded") !== "true");
  });

  document.addEventListener("pointerdown", event => {
    if (!toggle.contains(event.target) && !menu.contains(event.target)) setOpen(false);
  });

  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || toggle.getAttribute("aria-expanded") !== "true") return;
    setOpen(false);
    if (toggle.getClientRects().length) toggle.focus();
  });

  window.addEventListener("pageshow", () => setOpen(false));
  toggle.hidden = false;
})();
