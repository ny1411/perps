// Intelligence Designed To Evolve - main.js

document.addEventListener('DOMContentLoaded', () => {
  // 1. Mobile Menu Elements
  const burgerBtn = document.querySelector('.burger-btn');
  const mobileMenu = document.querySelector('.mobile-menu');
  const mobileOverlay = document.querySelector('.mobile-overlay');
  const mobileLinks = document.querySelectorAll('.mobile-link, .mobile-sign-in');

  function openMenu() {
    if (!burgerBtn || !mobileMenu || !mobileOverlay) return;
    burgerBtn.setAttribute('aria-expanded', 'true');
    mobileMenu.classList.add('open');
    mobileMenu.removeAttribute('hidden');
    mobileOverlay.classList.add('open');
    mobileOverlay.removeAttribute('hidden');
    document.body.classList.add('menu-open');
  }

  function closeMenu() {
    if (!burgerBtn || !mobileMenu || !mobileOverlay) return;
    burgerBtn.setAttribute('aria-expanded', 'false');
    mobileMenu.classList.remove('open');
    mobileMenu.setAttribute('hidden', '');
    mobileOverlay.classList.remove('open');
    mobileOverlay.setAttribute('hidden', '');
    document.body.classList.remove('menu-open');
  }

  function toggleMenu() {
    const isExpanded = burgerBtn?.getAttribute('aria-expanded') === 'true';
    if (isExpanded) {
      closeMenu();
    } else {
      openMenu();
    }
  }

  if (burgerBtn) {
    burgerBtn.addEventListener('click', toggleMenu);
  }

  if (mobileOverlay) {
    mobileOverlay.addEventListener('click', closeMenu);
  }

  mobileLinks.forEach((link) => {
    link.addEventListener('click', closeMenu);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeMenu();
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 720) {
      closeMenu();
    }
  });

  // 2. Stats Count-up Implementation
  const statElements = document.querySelectorAll('.stat-item');
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function animateStat(element, index) {
    const valueEl = element.querySelector('.stat-value');
    if (!valueEl) return;

    const prefix = element.dataset.prefix || '';
    const target = parseFloat(element.dataset.target || '0');
    const decimals = parseInt(element.dataset.decimals || '0', 10);
    const suffix = element.dataset.suffix || '';

    if (prefersReducedMotion) {
      valueEl.textContent = prefix + target.toFixed(decimals) + suffix;
      return;
    }

    const duration = 1500 + index * 80;
    const startOffset = 480 + index * 90;

    setTimeout(() => {
      let startTime = null;

      function step(currentTime) {
        if (!startTime) startTime = currentTime;
        const elapsed = currentTime - startTime;
        const progress = Math.min(elapsed / duration, 1);
        const easedProgress = easeOutCubic(progress);
        const currentVal = target * easedProgress;

        valueEl.textContent = prefix + currentVal.toFixed(decimals) + suffix;

        if (progress < 1) {
          requestAnimationFrame(step);
        } else {
          valueEl.textContent = prefix + target.toFixed(decimals) + suffix;
        }
      }

      requestAnimationFrame(step);
    }, startOffset);
  }

  let animated = false;
  const statsContainer = document.querySelector('.stats');

  if (statsContainer && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && !animated) {
            animated = true;
            statElements.forEach((el, index) => {
              animateStat(el, index);
            });
            observer.unobserve(statsContainer);
          }
        });
      },
      { threshold: 0.25 }
    );
    observer.observe(statsContainer);
  } else {
    statElements.forEach((el, index) => {
      animateStat(el, index);
    });
  }
});
