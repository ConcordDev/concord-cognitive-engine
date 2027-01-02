"use strict";

const menu = document.querySelector(".menu-toggle");
const navigation = document.querySelector("#site-nav");
menu?.addEventListener("click", () => {
  const open = menu.getAttribute("aria-expanded") !== "true";
  menu.setAttribute("aria-expanded", String(open));
  navigation?.classList.toggle("is-open", open);
});

document.querySelectorAll("[data-chat-open]").forEach((button) => {
  button.addEventListener("click", () => {
    const chat = document.querySelector("#concord-chat");
    const start = chat?.shadowRoot?.querySelector(".start");
    if (start) start.click();
    else window.location.assign(button.dataset.bookingFallback);
  });
});

document.querySelectorAll("[data-year]").forEach((year) => {
  year.textContent = String(new Date().getFullYear());
});

const viewer = document.querySelector("[data-viewer]");
if (viewer) {
  let turn = 0;
  let pointer = null;
  const draw = () => viewer.style.setProperty("--turn", `${turn}deg`);
  viewer.addEventListener("pointerdown", (event) => {
    pointer = event.clientX;
    viewer.setPointerCapture(event.pointerId);
  });
  viewer.addEventListener("pointermove", (event) => {
    if (pointer === null) return;
    turn += (event.clientX - pointer) * 0.45;
    pointer = event.clientX;
    draw();
  });
  viewer.addEventListener("pointerup", () => { pointer = null; });
  viewer.addEventListener("pointercancel", () => { pointer = null; });
  viewer.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    turn += event.key === "ArrowLeft" ? -15 : 15;
    draw();
  });
}
