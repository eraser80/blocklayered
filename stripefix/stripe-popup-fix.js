(function () {
  'use strict';

  /* ------------------------------------------------------------------
   * Selectors
   * ------------------------------------------------------------------ */

  var POPUP_SELECTORS = [
    '.tc-modal',
    '#tc-order-popup',
    '.checkout-popup-overlay',
    '.fancybox-overlay',
    '.remodal-overlay',
    '.mfp-wrap',
    '[id*="popup"]',
    '[class*="popup"]',
    '[class*="modal"]',
    '[class*="overlay"]'
  ];

  var STRIPE_CONTAINER_SELECTORS = [
    '#payment-element',
    '.stripe-payment-element',
    '#stripe-form',
    '.stripe-form',
    '[id*="stripe"]',
    '[class*="stripe"]'
  ];

  /* ------------------------------------------------------------------
   * Helpers
   * ------------------------------------------------------------------ */

  function findFirst(selectors) {
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el) return el;
    }
    return null;
  }

  function findProcessingPopup() {
    var candidates = document.querySelectorAll(POPUP_SELECTORS.join(', '));
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.offsetParent !== null && /processing/i.test(el.textContent)) {
        return el;
      }
    }
    return null;
  }

  function closePopup(popup) {
    if (!popup) return;

    var closeBtn = popup.querySelector(
      '.close, .popup-close, .modal-close, [data-dismiss="modal"], ' +
      '[data-remodal-action="close"], .mfp-close, .tc-close, ' +
      '[aria-label*="close" i], [title*="close" i], .fancybox-close'
    );
    if (closeBtn) { closeBtn.click(); return; }

    if (typeof jQuery !== 'undefined') {
      var $popup = jQuery(popup);
      if (typeof $popup.modal === 'function') { $popup.modal('hide'); return; }
      try { if (typeof $popup.remodal === 'function') { $popup.remodal().close(); return; } } catch (e) {}
      if (jQuery.magnificPopup && jQuery.magnificPopup.instance) { jQuery.magnificPopup.close(); return; }
      if (typeof jQuery.fancybox === 'object' && typeof jQuery.fancybox.close === 'function') { jQuery.fancybox.close(); return; }
    }

    popup.style.display = 'none';
    popup.style.visibility = 'hidden';
    popup.setAttribute('aria-hidden', 'true');

    var overlay = document.querySelector(
      '.modal-backdrop, .mfp-bg, .fancybox-bg, .remodal-bg, ' +
      '[class*="overlay"]:not([class*="stripe"])'
    );
    if (overlay) { overlay.style.display = 'none'; }

    document.body.style.overflow = '';
    document.body.classList.remove('modal-open', 'remodal-is-opened', 'compensate-for-scrollbar');
  }

  /* Safari-safe scroll to element */
  function scrollToElement(el) {
    if (!el) return;
    var top = el.getBoundingClientRect().top + window.pageYOffset - 80;
    try {
      window.scrollTo({ top: top, behavior: 'smooth' });
    } catch (e) {
      window.scrollTo(0, top);
    }
  }

  /* ------------------------------------------------------------------
   * Detect Stripe elements — iframes OR named containers
   * Safari sometimes loads Stripe differently, so we check both
   * ------------------------------------------------------------------ */

  function stripeIsVisible() {
    /* 1. Stripe iframes already in the DOM */
    var iframes = document.querySelectorAll('iframe');
    for (var i = 0; i < iframes.length; i++) {
      if (/stripe\.com/i.test(iframes[i].src || '')) return true;
    }

    /* 2. Stripe container with actual content (not empty) */
    var container = findFirst(STRIPE_CONTAINER_SELECTORS);
    if (container && container.children.length > 0) return true;

    /* 3. Stripe-injected elements by class */
    if (document.querySelector('.__PrivateStripeElement, .StripeElement')) return true;

    return false;
  }

  /* ------------------------------------------------------------------
   * Core: watch DOM for Stripe + close popup when ready
   * ------------------------------------------------------------------ */

  var alreadyHandled = false;

  function onStripeElementReady() {
    if (alreadyHandled) return;
    alreadyHandled = true;

    setTimeout(function () {
      var popup = findProcessingPopup();
      closePopup(popup);

      /* On Safari scrollIntoView with smooth is unreliable — use scrollTo */
      var stripeContainer = findFirst(STRIPE_CONTAINER_SELECTORS);
      if (!stripeContainer) {
        stripeContainer = document.querySelector('.__PrivateStripeElement, .StripeElement');
        if (stripeContainer) stripeContainer = stripeContainer.closest('form, section, div') || stripeContainer;
      }
      scrollToElement(stripeContainer);
    }, 400);
  }

  function watchForStripeElement() {
    alreadyHandled = false;

    /* Already present? (Safari may render synchronously) */
    if (stripeIsVisible()) {
      onStripeElementReady();
      return;
    }

    var observer = new MutationObserver(function (mutations) {
      if (stripeIsVisible()) {
        observer.disconnect();
        onStripeElementReady();
      }
    });

    observer.observe(document.body, { childList: true, subtree: true, attributes: true });

    /* Fallback polling — Safari sometimes misses MutationObserver events
       for cross-origin iframes. Check every 300 ms for up to 15 seconds. */
    var attempts = 0;
    var poll = setInterval(function () {
      attempts++;
      if (stripeIsVisible()) {
        clearInterval(poll);
        observer.disconnect();
        onStripeElementReady();
        return;
      }
      if (attempts >= 50) clearInterval(poll); /* stop after 15 s */
    }, 300);

    /* Hard stop */
    setTimeout(function () {
      observer.disconnect();
      clearInterval(poll);
    }, 30000);
  }

  /* ------------------------------------------------------------------
   * Hook into the PAGARE button
   * ------------------------------------------------------------------ */

  function hookPayButton() {
    var observer = new MutationObserver(function () {
      var payBtn = document.querySelector(
        '.tc-pay-button, .checkout-pay-btn, ' +
        '[class*="pay-button"], [class*="pagare"], ' +
        'button[class*="popup"], a[class*="popup"]'
      );

      if (!payBtn) {
        var allButtons = document.querySelectorAll('button, a[href="#"], a[href="javascript:void(0)"]');
        for (var i = 0; i < allButtons.length; i++) {
          var btn = allButtons[i];
          if (/\d+[,.]?\d*\s*€/.test(btn.textContent) && btn.offsetParent !== null) {
            payBtn = btn;
            break;
          }
        }
      }

      if (payBtn && !payBtn._stripeFixHooked) {
        payBtn._stripeFixHooked = true;
        /* Use both click and touchend for Safari on iOS */
        ['click', 'touchend'].forEach(function (evt) {
          payBtn.addEventListener(evt, function () {
            watchForStripeElement();
          }, { passive: true });
        });
        observer.disconnect();
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
  }

  /* ------------------------------------------------------------------
   * Bootstrap
   * ------------------------------------------------------------------ */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', hookPayButton);
  } else {
    hookPayButton();
  }

}());
