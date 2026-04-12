(function () {
  'use strict';

  /* ------------------------------------------------------------------
   * Selectors
   * ------------------------------------------------------------------ */

  var POPUP_SELECTORS = [
    '.tc-modal', '#tc-order-popup', '.checkout-popup-overlay',
    '.fancybox-overlay', '.remodal-overlay', '.mfp-wrap',
    '[id*="popup"]', '[class*="popup"]', '[class*="modal"]', '[class*="overlay"]'
  ];

  var STRIPE_CONTAINER_SELECTORS = [
    '#payment-element', '.stripe-payment-element', '#stripe-form', '.stripe-form',
    '[id*="stripe"]', '[class*="stripe"]'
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

  function findVisiblePopup() {
    var candidates = document.querySelectorAll(POPUP_SELECTORS.join(', '));
    for (var i = 0; i < candidates.length; i++) {
      if (candidates[i].offsetParent !== null) return candidates[i];
    }
    return null;
  }

  function findProcessingPopup() {
    var candidates = document.querySelectorAll(POPUP_SELECTORS.join(', '));
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.offsetParent !== null && /processing/i.test(el.textContent)) return el;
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
      var $p = jQuery(popup);
      if (typeof $p.modal === 'function') { $p.modal('hide'); return; }
      try { if (typeof $p.remodal === 'function') { $p.remodal().close(); return; } } catch (e) {}
      if (jQuery.magnificPopup && jQuery.magnificPopup.instance) { jQuery.magnificPopup.close(); return; }
      if (typeof jQuery.fancybox === 'object' && jQuery.fancybox.close) { jQuery.fancybox.close(); return; }
    }
    popup.style.display = 'none';
    popup.style.visibility = 'hidden';
    popup.setAttribute('aria-hidden', 'true');
    var overlay = document.querySelector('.modal-backdrop, .mfp-bg, .fancybox-bg, .remodal-bg');
    if (overlay) overlay.style.display = 'none';
    document.body.style.overflow = '';
    document.body.classList.remove('modal-open', 'remodal-is-opened', 'compensate-for-scrollbar');
  }

  function scrollToElement(el) {
    if (!el) return;
    var top = el.getBoundingClientRect().top + window.pageYOffset - 80;
    try { window.scrollTo({ top: top, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, top); }
  }

  /* ------------------------------------------------------------------
   * Extract redirect URL from any object/response (recursive)
   * Looks for Stripe redirect patterns and generic redirect keys
   * ------------------------------------------------------------------ */

  var REDIRECT_KEYS = [
    'redirect', 'redirectUrl', 'redirect_url', 'url', 'location',
    'next_action', 'returnUrl', 'return_url', 'action', 'payment_url',
    'hosted_url', 'checkout_url'
  ];

  function extractRedirectUrl(obj, depth) {
    if (!obj || typeof obj !== 'object' || depth > 5) return null;
    depth = depth || 0;

    /* next_action.redirect_to_url.url — Stripe standard pattern */
    if (obj.next_action && obj.next_action.redirect_to_url && obj.next_action.redirect_to_url.url) {
      return obj.next_action.redirect_to_url.url;
    }

    for (var i = 0; i < REDIRECT_KEYS.length; i++) {
      var key = REDIRECT_KEYS[i];
      var val = obj[key];
      if (typeof val === 'string' && /^https?:\/\//.test(val)) return val;
      if (val && typeof val === 'object') {
        var found = extractRedirectUrl(val, depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  function isExternalRedirect(url) {
    if (!url) return false;
    /* Blank page guard */
    if (url === 'about:blank' || url.trim() === '') return false;
    /* Must be http/https */
    if (!/^https?:\/\//.test(url)) return false;
    /* Allow all URLs — including same-domain return pages and
       external payment providers (Satispay, PayPal, etc.) */
    return true;
  }

  /* ------------------------------------------------------------------
   * XHR / fetch interceptor
   * Started when PAGARE is clicked. Looks for redirect URLs in
   * responses from The Checkout module's AJAX order confirmation.
   * When found, navigates the main window to the redirect URL.
   * ------------------------------------------------------------------ */

  var interceptActive = false;
  var interceptTimeout = null;

  function stopIntercept() {
    interceptActive = false;
    if (interceptTimeout) { clearTimeout(interceptTimeout); interceptTimeout = null; }
  }

  function handlePotentialRedirect(responseText, status) {
    if (!interceptActive) return;
    /* Ignore server errors */
    if (status && status >= 500) return;

    var data;
    try { data = JSON.parse(responseText); } catch (e) { return; }

    var url = extractRedirectUrl(data);
    if (url && isExternalRedirect(url)) {
      stopIntercept();
      /* Navigate the main window — works even if called from inside a
         popup/iframe AJAX callback */
      window.top.location.href = url;
    }
  }

  function startNetworkIntercept() {
    interceptActive = true;

    /* ---- XMLHttpRequest intercept ---- */
    var OrigXHR = window.XMLHttpRequest;
    var PatchedXHR = function () {
      var xhr = new OrigXHR();
      xhr.addEventListener('load', function () {
        if (interceptActive) handlePotentialRedirect(xhr.responseText, xhr.status);
      });
      return xhr;
    };
    /* Copy static properties */
    for (var k in OrigXHR) { try { PatchedXHR[k] = OrigXHR[k]; } catch (e) {} }
    PatchedXHR.prototype = OrigXHR.prototype;
    window.XMLHttpRequest = PatchedXHR;

    /* Restore original XHR after 30 s to avoid side effects */
    interceptTimeout = setTimeout(function () {
      window.XMLHttpRequest = OrigXHR;
      stopIntercept();
    }, 30000);

    /* ---- fetch intercept (if supported) ---- */
    if (typeof window.fetch === 'function') {
      var origFetch = window.fetch;
      window.fetch = function () {
        var args = arguments;
        return origFetch.apply(this, args).then(function (response) {
          if (interceptActive) {
            response.clone().text().then(function (text) {
              handlePotentialRedirect(text, response.status);
            });
          }
          return response;
        });
      };
    }
  }

  /* ------------------------------------------------------------------
   * Stripe inline-element detection (card payments)
   * ------------------------------------------------------------------ */

  function findStripeElement() {
    var iframes = document.querySelectorAll('iframe');
    for (var i = 0; i < iframes.length; i++) {
      if (/stripe\.com/i.test(iframes[i].src || '')) return iframes[i];
    }
    var container = findFirst(STRIPE_CONTAINER_SELECTORS);
    if (container && container.children.length > 0) return container;
    return document.querySelector('.__PrivateStripeElement, .StripeElement') || null;
  }

  function stripePosition() {
    var el = findStripeElement();
    if (!el) return null;
    var popup = findVisiblePopup();
    if (popup && popup.contains(el)) return 'inside';
    return 'outside';
  }

  /* ------------------------------------------------------------------
   * Handlers
   * ------------------------------------------------------------------ */

  var alreadyHandled = false;

  /* ------------------------------------------------------------------
   * Inject a "Paga ora" submit button below the Stripe form.
   * Called when Stripe renders OUTSIDE the popup (Chrome flow).
   * The Stripe module's own form submit handler calls confirmPayment().
   * ------------------------------------------------------------------ */
  function injectPayButton(stripeForm) {
    if (!stripeForm) return;
    /* Don't inject twice */
    if (stripeForm.querySelector('.stripefix-pay-btn')) return;
    /* Don't inject if a submit button already exists and is visible */
    var existing = stripeForm.querySelector('button[type="submit"], input[type="submit"], [id*="submit"], [class*="submit"]');
    if (existing && existing.offsetParent !== null) return;

    var btn = document.createElement('button');
    btn.type = 'submit';
    btn.className = 'stripefix-pay-btn';
    btn.textContent = 'Paga ora';

    /* Style to match the site's green button */
    btn.style.cssText = [
      'display:block',
      'width:100%',
      'margin-top:16px',
      'padding:14px 24px',
      'background:#6b8c3e',   /* green matching site */
      'color:#fff',
      'font-size:14px',
      'font-weight:700',
      'letter-spacing:.1em',
      'text-transform:uppercase',
      'border:none',
      'border-radius:4px',
      'cursor:pointer'
    ].join(';');

    btn.addEventListener('mouseover', function () { btn.style.opacity = '0.85'; });
    btn.addEventListener('mouseout',  function () { btn.style.opacity = '1'; });

    stripeForm.appendChild(btn);
  }

  function onStripeOutsidePopup() {
    if (alreadyHandled) return;
    alreadyHandled = true;
    stopIntercept();
    setTimeout(function () {
      var popup = findProcessingPopup() || findVisiblePopup();
      closePopup(popup);

      var stripeEl = findStripeElement();
      if (!stripeEl) return;

      /* Find the parent form that Stripe's module uses for confirmPayment() */
      var stripeForm = stripeEl.closest('form')
        || document.querySelector('form[id*="stripe"], form[id*="payment"], #stripe-payment-form, #payment-form');

      /* Inject pay button if missing */
      injectPayButton(stripeForm || stripeEl.parentElement);

      /* Scroll to payment section */
      scrollToElement(stripeEl.closest('form, section, [id*="stripe"], [class*="stripe"]') || stripeEl);
    }, 400);
  }

  function onStripeInsidePopup() {
    /* Stripe is inside the popup — leave it open, user fills the form */
    if (alreadyHandled) return;
    alreadyHandled = true;
    stopIntercept();
  }

  function watchForStripeElement() {
    alreadyHandled = false;

    var pos = stripePosition();
    if (pos === 'outside') { onStripeOutsidePopup(); return; }
    if (pos === 'inside')  { onStripeInsidePopup();  return; }

    var observer = new MutationObserver(function () {
      var p = stripePosition();
      if (p === 'outside') { observer.disconnect(); clearInterval(poll); onStripeOutsidePopup(); }
      if (p === 'inside')  { observer.disconnect(); clearInterval(poll); onStripeInsidePopup(); }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });

    /* Polling fallback for Safari cross-origin iframes */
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

  function onPayButtonClick() {
    /* Start network interception immediately — catches redirect-based
       payment methods (Satispay, PayPal, etc.) before Stripe iframes appear */
    startNetworkIntercept();
    /* Also watch for Stripe inline elements (card payments) */
    watchForStripeElement();

    /* Safety net: if after 5 seconds the popup is still showing
       "Processing your order..." and nothing else happened,
       force-close it and scroll to wherever Stripe rendered */
    setTimeout(function () {
      if (alreadyHandled) return; /* already resolved */
      var popup = findProcessingPopup();
      if (!popup) return; /* popup already gone */
      alreadyHandled = true;
      stopIntercept();
      closePopup(popup);
      /* Scroll to Stripe form if present, otherwise top of payment section */
      var target = findStripeElement()
        || document.querySelector('#payment-element, [id*="stripe"], .payment-options, #js-checkout-payment');
      if (target) scrollToElement(target);
    }, 5000);
  }

  function hookPayButton() {
    var observer = new MutationObserver(function () {
      var payBtn = document.querySelector(
        '.tc-pay-button, .checkout-pay-btn, [class*="pay-button"], [class*="pagare"], ' +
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
          payBtn.addEventListener(evt, onPayButtonClick, { passive: true });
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
