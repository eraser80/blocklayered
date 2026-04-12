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

  /** Find any currently visible popup (even without "Processing" text) */
  function findVisiblePopup() {
    var candidates = document.querySelectorAll(POPUP_SELECTORS.join(', '));
    for (var i = 0; i < candidates.length; i++) {
      if (candidates[i].offsetParent !== null) return candidates[i];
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
      '.modal-backdrop, .mfp-bg, .fancybox-bg, .remodal-bg'
    );
    if (overlay) { overlay.style.display = 'none'; }

    document.body.style.overflow = '';
    document.body.classList.remove('modal-open', 'remodal-is-opened', 'compensate-for-scrollbar');
  }

  /* Safari-safe scroll */
  function scrollToElement(el) {
    if (!el) return;
    var top = el.getBoundingClientRect().top + window.pageYOffset - 80;
    try { window.scrollTo({ top: top, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, top); }
  }

  /* ------------------------------------------------------------------
   * Detect Stripe elements and whether they are inside or outside popup
   *
   * KEY FIX: on Safari, Stripe renders INSIDE the popup.
   * In that case we must NOT close the popup — the customer needs
   * to interact with the form inside it.
   *
   * On Chrome, Stripe renders OUTSIDE the popup (below it in the page).
   * In that case we close the popup so the form becomes accessible.
   * ------------------------------------------------------------------ */

  function findStripeElement() {
    /* 1. Stripe iframes */
    var iframes = document.querySelectorAll('iframe');
    for (var i = 0; i < iframes.length; i++) {
      if (/stripe\.com/i.test(iframes[i].src || '')) return iframes[i];
    }
    /* 2. Named Stripe containers with children */
    var container = findFirst(STRIPE_CONTAINER_SELECTORS);
    if (container && container.children.length > 0) return container;
    /* 3. Stripe-injected class names */
    var el = document.querySelector('.__PrivateStripeElement, .StripeElement');
    if (el) return el;
    return null;
  }

  /**
   * Returns:
   *   'outside' — Stripe element exists and is NOT inside the popup
   *   'inside'  — Stripe element exists and IS inside the popup
   *   null      — Stripe element not found yet
   */
  function stripePosition() {
    var stripeEl = findStripeElement();
    if (!stripeEl) return null;

    var popup = findVisiblePopup();
    if (popup && popup.contains(stripeEl)) return 'inside';
    return 'outside';
  }

  /* ------------------------------------------------------------------
   * Core handlers
   * ------------------------------------------------------------------ */

  var alreadyHandled = false;

  function onStripeOutsidePopup() {
    /* Chrome flow: Stripe rendered outside → close the blocking popup
       and scroll to the payment form */
    if (alreadyHandled) return;
    alreadyHandled = true;

    setTimeout(function () {
      var popup = findProcessingPopup() || findVisiblePopup();
      closePopup(popup);

      var stripeEl = findStripeElement();
      if (stripeEl) {
        var target = stripeEl.closest('form, section, #payment-element, [id*="stripe"]') || stripeEl;
        scrollToElement(target);
      }
    }, 400);
  }

  function onStripeInsidePopup() {
    /* Safari flow: Stripe rendered inside popup → do nothing.
       The popup is already showing the form correctly.
       The customer fills in the card details and clicks PAGARE. */
    if (alreadyHandled) return;
    alreadyHandled = true;
    /* Nothing to do — form is already visible inside the popup */
  }

  /* ------------------------------------------------------------------
   * Watch DOM for Stripe elements after PAGARE is clicked
   * ------------------------------------------------------------------ */

  function watchForStripeElement() {
    alreadyHandled = false;

    /* Check immediately (Safari may render synchronously) */
    var pos = stripePosition();
    if (pos === 'outside') { onStripeOutsidePopup(); return; }
    if (pos === 'inside')  { onStripeInsidePopup();  return; }

    /* MutationObserver */
    var observer = new MutationObserver(function () {
      var p = stripePosition();
      if (p === 'outside') { observer.disconnect(); clearInterval(poll); onStripeOutsidePopup(); }
      if (p === 'inside')  { observer.disconnect(); clearInterval(poll); onStripeInsidePopup(); }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });

    /* Polling fallback (Safari cross-origin iframe MutationObserver gaps) */
    var attempts = 0;
    var poll = setInterval(function () {
      attempts++;
      var p = stripePosition();
      if (p === 'outside') { clearInterval(poll); observer.disconnect(); onStripeOutsidePopup(); return; }
      if (p === 'inside')  { clearInterval(poll); observer.disconnect(); onStripeInsidePopup(); return; }
      if (attempts >= 50)  { clearInterval(poll); observer.disconnect(); }
    }, 300);

    setTimeout(function () { observer.disconnect(); clearInterval(poll); }, 30000);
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
        var all = document.querySelectorAll('button, a[href="#"], a[href="javascript:void(0)"]');
        for (var i = 0; i < all.length; i++) {
          if (/\d+[,.]?\d*\s*€/.test(all[i].textContent) && all[i].offsetParent !== null) {
            payBtn = all[i]; break;
          }
        }
      }

      if (payBtn && !payBtn._stripeFixHooked) {
        payBtn._stripeFixHooked = true;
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
