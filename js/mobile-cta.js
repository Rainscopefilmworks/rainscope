// Pinned "Get in touch" button on phones. Hides itself while the enquiry form is on screen.
(function () {
  const cta = document.querySelector("[data-mobile-cta]");
  const target = document.getElementById("contact");
  if (!cta || !target) return;
  document.body.classList.add("has-mobile-cta");
  if (!("IntersectionObserver" in window)) return;
  new IntersectionObserver(function (entries) {
    cta.classList.toggle("is-hidden", entries[0].isIntersecting);
  }).observe(target);
})();
