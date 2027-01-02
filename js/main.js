document.addEventListener('DOMContentLoaded', () => {

  /* ==========================================================================
     1. Scroll Reveal Animations (IntersectionObserver)
     ========================================================================== */
  const revealElements = document.querySelectorAll('.reveal');
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (prefersReducedMotion) {
    revealElements.forEach(el => el.classList.add('active'));
    document.querySelectorAll('.hero-reel-video').forEach((video) => {
      video.pause();
      video.removeAttribute('autoplay');
    });
  } else if ('IntersectionObserver' in window) {
    const revealObserver = new IntersectionObserver((entries, observer) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('active');
          observer.unobserve(entry.target); // Animates once
        }
      });
    }, {
      threshold: 0.1,
      rootMargin: '0px 0px -50px 0px'
    });

    revealElements.forEach(el => revealObserver.observe(el));
  } else {
    // Fallback if IntersectionObserver is unsupported
    revealElements.forEach(el => el.classList.add('active'));
  }

  /* ==========================================================================
     2. Native <dialog> Modals & Light-Dismiss Fallbacks
     ========================================================================== */
  const dialogs = document.querySelectorAll('dialog');

  dialogs.forEach(dialog => {
    // Fallback for light-dismiss (clicking outside the dialog content box)
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;

        const rect = dialog.getBoundingClientRect();
        const isDialogContent = (
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width
        );

        if (!isDialogContent) {
          dialog.close();
        }
      });
    }
  });

  /* ==========================================================================
     3. Filmworks Page: Dynamic Film Modal Populator
     ========================================================================== */
  const filmCards = document.querySelectorAll('.film-card');
  const filmModal = document.getElementById('film-modal');
  
  if (filmCards.length && filmModal) {
    const modalMediaBox = document.getElementById('modal-media-box');
    const modalPosterImg = document.getElementById('modal-poster-img');
    const modalYear = document.getElementById('modal-film-year');
    const modalTitle = document.getElementById('modal-film-title');
    const modalLogline = document.getElementById('modal-film-logline');
    
    const creditsMap = {
      cast: document.getElementById('modal-cast'),
      director: document.getElementById('modal-director'),
      writer: document.getElementById('modal-writer'),
      dop: document.getElementById('modal-dop'),
      designer: document.getElementById('modal-designer'),
      producer: document.getElementById('modal-producer')
    };

    filmCards.forEach(card => {
      card.addEventListener('click', () => {
        const title = card.getAttribute('data-title');
        const year = card.getAttribute('data-year');
        const logline = card.getAttribute('data-logline');
        const youtubeId = card.getAttribute('data-youtube');
        const poster = card.getAttribute('data-poster');

        // Populate text details
        modalTitle.textContent = title;
        modalYear.textContent = year;
        modalLogline.textContent = logline;

        // Populate credits
        for (const [key, element] of Object.entries(creditsMap)) {
          if (element) {
            element.textContent = card.getAttribute(`data-${key}`) || 'N/A';
          }
        }

        // Set up media (Video embed or static poster image)
        modalMediaBox.innerHTML = ''; // Clear previous media
        
        if (youtubeId) {
          modalMediaBox.classList.add('has-video');
          const iframe = document.createElement('iframe');
          iframe.src = `https://www.youtube.com/embed/${youtubeId}?autoplay=1&rel=0`;
          iframe.title = `${title} video player`;
          iframe.allow = 'autoplay; encrypted-media';
          iframe.allowFullscreen = true;
          modalMediaBox.appendChild(iframe);
        } else {
          modalMediaBox.classList.remove('has-video');
          const img = document.createElement('img');
          img.src = poster;
          img.alt = `${title} Poster`;
          img.style.width = '100%';
          img.style.height = '100%';
          img.style.objectFit = 'cover';
          modalMediaBox.appendChild(img);
        }

        filmModal.showModal();
      });
    });

    // Clean up when modal closes (e.g. stop playing video audio)
    filmModal.addEventListener('close', () => {
      modalMediaBox.innerHTML = '';
    });
  }

  /* ==========================================================================
     4. Testimonials Carousel
     ========================================================================== */
  const testimonialSlides = document.querySelectorAll('.testimonial-slide');
  const testimonialIndicators = document.querySelectorAll('.testimonial-indicator');

  if (testimonialSlides.length > 0) {
    let currentSlide = 0;
    let slideInterval;

    const showTestimonialSlide = (index) => {
      testimonialSlides.forEach((slide) => slide.classList.remove('active'));
      testimonialIndicators.forEach((indicator) => {
        indicator.classList.remove('active');
        indicator.setAttribute('aria-selected', 'false');
      });

      if (testimonialSlides[index]) {
        testimonialSlides[index].classList.add('active');
      }
      if (testimonialIndicators[index]) {
        testimonialIndicators[index].classList.add('active');
        testimonialIndicators[index].setAttribute('aria-selected', 'true');
      }
    };

    const nextTestimonialSlide = () => {
      currentSlide = (currentSlide + 1) % testimonialSlides.length;
      showTestimonialSlide(currentSlide);
    };

    const startTestimonialSlider = () => {
      slideInterval = setInterval(nextTestimonialSlide, 5000);
    };

    const stopTestimonialSlider = () => {
      if (slideInterval) {
        clearInterval(slideInterval);
      }
    };

    testimonialIndicators.forEach((indicator, index) => {
      indicator.addEventListener('click', () => {
        currentSlide = index;
        showTestimonialSlide(currentSlide);
        stopTestimonialSlider();
        startTestimonialSlider();
      });
    });

    const testimonialsSection = document.querySelector('.testimonials');
    if (testimonialsSection) {
      testimonialsSection.addEventListener('mouseenter', stopTestimonialSlider);
      testimonialsSection.addEventListener('mouseleave', startTestimonialSlider);
    }

    startTestimonialSlider();
  }

  /* ==========================================================================
     5. Accessibility & Native Form Validation
     ========================================================================== */
  
  // Sync visually user-invalid states with standard accessibility aria-invalid
  const syncAria = (el) => {
    if (el.hasAttribute && (el.classList.contains('form-input') || el.classList.contains('form-textarea') || el.classList.contains('form-select'))) {
      const isInvalid = el.matches(':user-invalid') || el.classList.contains('user-invalid-fallback');
      el.setAttribute('aria-invalid', isInvalid ? 'true' : 'false');
    }
  };

  document.addEventListener('blur', (e) => syncAria(e.target), true);
  document.addEventListener('input', (e) => {
    if (e.target.hasAttribute('aria-invalid')) {
      syncAria(e.target);
    }
  });

  // Polyfill fallback for browsers lacking :user-invalid (WeakMap tracking interaction dirty flags)
  const UserInvalidFallback = (() => {
    const dirtyState = new WeakMap();

    const updateState = (input) => {
      const isValid = input.checkValidity();
      input.classList.toggle('user-invalid-fallback', !isValid);
      input.classList.toggle('user-valid-fallback', isValid);
      
      if (!isValid) {
        input.setAttribute('aria-invalid', 'true');
      } else {
        input.removeAttribute('aria-invalid');
      }
    };

    const handleEvent = (event) => {
      const input = event.target;

      if (event.type === 'reset') {
        const controls = input.elements || [];
        for (const control of controls) {
          dirtyState.delete(control);
          control.classList.remove('user-invalid-fallback');
          control.classList.remove('user-valid-fallback');
          control.removeAttribute('aria-invalid');
        }
        return;
      }

      if (!input.checkValidity) return;

      if (event.type === 'input' || event.type === 'change') {
        const state = dirtyState.get(input) || { hasInteracted: false, hasBlurred: false };
        state.hasInteracted = true;
        dirtyState.set(input, state);
        if (state.hasBlurred) {
          updateState(input);
        }
      } else if (event.type === 'blur') {
        const state = dirtyState.get(input) || { hasInteracted: false, hasBlurred: false };
        state.hasBlurred = true;
        dirtyState.set(input, state);
        if (state.hasInteracted) {
          updateState(input);
        }
      }
    };

    const init = (root = document) => {
      if (CSS.supports('selector(:user-invalid)')) return;

      root.addEventListener('blur', handleEvent, true); // Capture phase
      root.addEventListener('input', handleEvent);
      root.addEventListener('change', handleEvent);
      root.addEventListener('reset', handleEvent, true); // Capture resets
    };

    return { init };
  })();

  // Date fields open the calendar on click or focus, so nobody has to type a date.
  document.querySelectorAll('input[type="date"]').forEach((input) => {
    if (!input.min) {
      const now = new Date();
      input.min = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    }
    if (typeof input.showPicker !== 'function') return;
    const open = () => {
      try { input.showPicker(); } catch (error) { /* needs a user gesture; ignore */ }
    };
    input.addEventListener('click', open);
    input.addEventListener('keydown', (event) => {
      // Keep typing out of the field; Tab, Enter, Space and Escape still work.
      if (event.key.length === 1 && event.key !== ' ') {
        event.preventDefault();
        open();
      }
    });
  });

  // Initialize form validation fallbacks
  const allForms = document.querySelectorAll('form');
  // The two enquiry forms (Filmworks project, Live event). They are sent by js/google-forms.js.
  const googleFormIds = new Set(['project-planner-form', 'live-consultation-form']);

  // Scroll only when the top of the element sits under the fixed header (its height is measured here).
  const scrollBelowHeader = (el) => {
    const header = document.querySelector('header.site-header');
    const bottom = header ? header.getBoundingClientRect().bottom : 0;
    const top = el.getBoundingClientRect().top;
    if (top >= bottom + 16) return;
    window.scrollTo({ top: window.scrollY + top - bottom - 16, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  };

  // While an enquiry is sent: Send shows a spinner and "Sending", and the fields and Back are locked.
  // Failing to send calls this with busy false, which unlocks everything and keeps the values.
  const setEnquirySending = (form, busy) => {
    const send = form.querySelector('[type="submit"]');
    const back = form.querySelector('[data-enquiry-back]');
    const status = form.querySelector('[data-enquiry-status]');
    form.querySelectorAll('fieldset').forEach((set) => { set.disabled = busy; });
    if (back) back.disabled = busy;
    if (send) {
      if (busy) {
        send.dataset.idleLabel = send.textContent;
        const spinner = document.createElement('span');
        spinner.className = 'rd-enquiry-spinner';
        spinner.setAttribute('aria-hidden', 'true');
        send.replaceChildren(spinner, document.createTextNode('Sending'));
      } else if (send.dataset.idleLabel) {
        send.textContent = send.dataset.idleLabel;
        delete send.dataset.idleLabel;
      }
      send.disabled = busy;
    }
    if (status) status.textContent = busy ? 'Sending' : '';
  };

  allForms.forEach(form => {
    if (form.id === 'quote-submission-form') return;

    UserInvalidFallback.init(form);

    form.addEventListener('submit', async (event) => {
      const isEnquiry = googleFormIds.has(form.id);
      // Without js/google-forms.js an enquiry form posts to /api/contact as a plain form. Only when it is valid.
      if (isEnquiry && !window.GoogleForms && form.checkValidity()) return;
      event.preventDefault();
      
      const formFields = form.querySelectorAll('input, textarea, select');
      let isFormValid = true;
      let firstInvalidField = null;
      const submitButton = form.querySelector('[type="submit"]');

      // Scan validity and flag fallbacks
      formFields.forEach(field => {
        if (field.checkValidity) {
          const isValid = field.checkValidity();
          if (!isValid) {
            isFormValid = false;
            field.classList.add('user-invalid-fallback');
            field.setAttribute('aria-invalid', 'true');
            if (!firstInvalidField) firstInvalidField = field;
          } else {
            field.classList.remove('user-invalid-fallback');
            field.classList.add('user-valid-fallback');
            field.removeAttribute('aria-invalid');
          }
        }
      });

      if (!isFormValid) {
        if (firstInvalidField) {
          firstInvalidField.focus();
        }
        return;
      }

      const container = form.parentElement;
      const originalTitle = container.querySelector('.section-title');
      const originalEyebrow = container.querySelector('.section-eyebrow');
      const usesGoogleForms = googleFormIds.has(form.id) && window.GoogleForms;

      if (usesGoogleForms) {
        if (isEnquiry) setEnquirySending(form, true);
        else if (submitButton) submitButton.disabled = true;
        const prevNote = form.querySelector('.form-send-error');
        if (prevNote) prevNote.remove();

        try {
          await window.GoogleForms.submitToGoogleForm(form);
        } catch (error) {
          if (isEnquiry) setEnquirySending(form, false);
          else if (submitButton) submitButton.disabled = false;
          let note = form.querySelector('.form-send-error');
          if (!note) {
            note = document.createElement('p');
            note.className = 'form-send-error';
            note.setAttribute('role', 'alert');
            note.style.cssText = 'margin-top:1rem;color:#ff8a80;line-height:1.5;';
            form.appendChild(note);
          }
          note.textContent = 'Sorry, your message did not go through. Please try again, or email info@rainscope.ca or call (604) 566-8855.';
          return;
        }

        if (!isEnquiry && submitButton) submitButton.disabled = false;
      }

      // Success visuals
      container.style.opacity = '0';
      container.style.transform = 'translateY(10px)';
      container.style.transition = 'opacity 0.4s ease, transform 0.4s ease';

      setTimeout(() => {
        if (originalTitle) originalTitle.style.display = 'none';
        if (originalEyebrow) originalEyebrow.style.display = 'none';
        
        // ph-no-capture keeps the visitor's details out of PostHog replays and click events.
        // The name and email are set with textContent below, never written into the markup.
        const plannerDone = `
            <div class="rd-enquiry-done" style="text-align: center; padding: 2rem 0; animation: fadeIn 0.6s ease forwards;">
              <div class="rd-enquiry-done__tick" style="font-size: 3rem; margin-bottom: 1rem; color: var(--color-accent);">✓</div>
              <h3 class="font-display rd-enquiry-done__headline" tabindex="-1" style="font-size: 1.75rem; text-transform: uppercase; margin-bottom: 1rem;">Proposal Received</h3>
              <p style="color: var(--color-text-secondary); line-height: 1.6; max-width: 500px; margin: 0 auto;">
                Thank you, <span class="ph-no-capture" data-visitor-name></span>. Our creative production team will review your proposal and contact you at <strong class="ph-no-capture" data-visitor-email></strong> within 24 hours.
              </p>
            </div>
          `;
        const bookingDone = `
            <div class="rd-enquiry-done" style="text-align: center; padding: 2rem 0; animation: fadeIn 0.6s ease forwards;">
              <div class="rd-enquiry-done__tick" style="font-size: 3rem; margin-bottom: 1rem; color: var(--color-accent);">✓</div>
              <h3 class="font-display rd-enquiry-done__headline" tabindex="-1" style="font-size: 1.5rem; text-transform: uppercase; margin-bottom: 1rem;">Booking Request Submitted</h3>
              <p style="color: var(--color-text-secondary); line-height: 1.6; max-width: 500px; margin: 0 auto;">
                Thank you! We have logged your request. Our broadcast coordinator will contact you at <strong class="ph-no-capture" data-visitor-email></strong>.
              </p>
            </div>
          `;
        const successMessage = form.id === 'project-planner-form' ? plannerDone : bookingDone;
        container.innerHTML = successMessage;
        const field = (name) => (form.elements[name] ? form.elements[name].value : '');
        const nameOut = container.querySelector('[data-visitor-name]');
        if (nameOut) nameOut.textContent = field('name');
        const emailOut = container.querySelector('[data-visitor-email]');
        if (emailOut) emailOut.textContent = field('email');
        container.style.opacity = '1';
        container.style.transform = 'translateY(0)';

        // Focus the headline without a jump, then bring the tick and headline below the header.
        const headline = container.querySelector('.rd-enquiry-done__headline, h3');
        if (headline) {
          headline.tabIndex = -1;
          headline.focus({ preventScroll: true });
        }
        const done = container.querySelector('.rd-enquiry-done__tick') || container;
        scrollBelowHeader(done);
      }, usesGoogleForms ? 0 : 400);

    });
  });

});

// Extra animation keyframes added dynamically
const styleSheet = document.createElement('style');
styleSheet.textContent = `
  @keyframes fadeIn {
    from { opacity: 0; transform: translateY(10px); }
    to { opacity: 1; transform: translateY(0); }
  }
`;
document.head.appendChild(styleSheet);
