// Pinned "Get in touch" button on phones. Hides itself while the hero buttons or the enquiry form are on screen.
(function () {
  const cta = document.querySelector("[data-mobile-cta]");
  const contact = document.getElementById("contact");
  if (!cta || !contact) return;
  document.body.classList.add("has-mobile-cta");
  if (!("IntersectionObserver" in window)) return;
  const hero = document.querySelector(".hero-reel .rd-actions");
  const targets = [contact].concat(hero ? [hero] : []);
  const onScreen = new Map();
  const update = function () {
    cta.classList.toggle("is-hidden", [...onScreen.values()].some(Boolean));
  };
  // Set the state now, before the first observer callback, so the button never shows over the hero at load.
  targets.forEach(function (t) {
    const r = t.getBoundingClientRect();
    onScreen.set(t, r.bottom > 0 && r.top < innerHeight);
  });
  update();
  const io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { onScreen.set(e.target, e.isIntersecting); });
    update();
  });
  targets.forEach(function (t) { io.observe(t); });
})();
