/**
 * Stripe Popup Fix for PrestaShop + The Checkout module
 *
 * Problem:
 *   When "Paga con carta di credito" (Stripe) is selected as payment method,
 *   clicking "Conferma Ordine" triggers The Checkout module's confirmation
 *   popup (showing the shop logo + "PAGARE X €" button).
 *
 *   After clicking "PAGARE", the order is created and Stripe renders its
 *   Payment Element **inline on the page** — but the popup stays open
 *   showing "Processing your order...", completely blocking the payment form.
 *   The customer sees a spinner, gets confused, and abandons the cart.
 *
 * Root cause:
 *   The Checkout module's popup flow and Stripe's inline Payment Element
 *   rendering are incompatible:
 *   - The popup expects payment to happen inside itself (redirect or iframe).
 *   - Stripe's Payment Element renders in the page DOM, outside the popup.
 *
 * Fix:
 *   After the PAGARE button is clicked, watch the DOM for Stripe's payment
 *   element (iframes injected by Stripe.js). As soon as they appear, close
 *   the popup and scroll smoothly to the payment form so the customer can
 *   complete the payment.
 *
 * Installation:
 *   Add this script to your PrestaShop theme's custom JS, or enqueue it via
 *   a small custom module using hookDisplayBeforeBodyClosingTag / hookFooter.
 *   It must load AFTER jQuery and after The Checkout module's scripts.
 *
 *   Example — in your theme's custom.js or at the bottom of checkout.tpl:
 *
 *     <script src="{$urls.theme_assets}js/stripe-popup-fix.js"></script>
 */

(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Selectors — adjust if your theme uses different class names          */
  /* ------------------------------------------------------------------ */

  /**
   * The Checkout module popup container.
   * Inspect the DOM on your site and update this selector to match the
   * exact element that wraps the popup (modal overlay + content).
   * Common selectors used by The Checkout module:
   *   '.tc-modal', '#tc-order-popup', '.checkout-popup-overlay'
   * The fallback scans for any visible overlay that contains "Processing".
   */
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

  /**
   * The element wrapping Stripe's Payment Element on the page.
   * Stripe injects iframes inside whatever container your theme/module uses.
   * Common selectors:
   *   '#payment-element', '.stripe-payment-element', '#stripe-form'
   */
  var STRIPE_CONTAINER_SELECTORS = [
    '#payment-element',
    '.stripe-payment-element',
    '#stripe-form',
    '.stripe-form',
    '[id*="stripe"]',
    '[class*="stripe"]'
  ];

  /* ------------------------------------------------------------------ */
  /* Helpers                                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Find the first element from a list of selectors that exists in the DOM.
   */
  function findFirst(selectors) {
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (el) return el;
    }
    return null;
  }

  /**
   * Find the blocking popup even when we don't know its exact selector:
   * look for any visible element that contains text matching "Processing".
   */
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

  /**
   * Close The Checkout module popup.
   * Tries the most common patterns:
   *   1. Click a close/dismiss button inside the popup.
   *   2. Trigger common modal-close methods (Bootstrap, Remodal, etc.).
   *   3. Force-hide the popup element.
   */
  function closePopup(popup) {
    if (!popup) return;

    /* 1. Click an explicit close button */
    var closeBtn = popup.querySelector(
      '.close, .popup-close, .modal-close, [data-dismiss="modal"], ' +
      '[data-remodal-action="close"], .mfp-close, .tc-close, ' +
      '[aria-label*="close" i], [title*="close" i], .fancybox-close'
    );
    if (closeBtn) {
      closeBtn.click();
      return;
    }

    /* 2. Trigger jQuery/plugin close methods */
    if (typeof jQuery !== 'undefined') {
      var $popup = jQuery(popup);
      /* Bootstrap */
      if (typeof $popup.modal === 'function') {
        $popup.modal('hide');
        return;
      }
      /* Remodal */
      if (typeof $popup.remodal === 'function') {
        try { $popup.remodal().close(); return; } catch (e) {}
      }
      /* Magnific Popup */
      if (jQuery.magnificPopup && jQuery.magnificPopup.instance) {
        jQuery.magnificPopup.close();
        return;
      }
      /* FancyBox */
      if (typeof jQuery.fancybox === 'object' && typeof jQuery.fancybox.close === 'function') {
        jQuery.fancybox.close();
        return;
      }
    }

    /* 3. Force hide as a last resort */
    popup.style.display = 'none';
    popup.style.visibility = 'hidden';
    popup.setAttribute('aria-hidden', 'true');

    /* Also hide any separate overlay */
    var overlay = document.querySelector(
      '.modal-backdrop, .mfp-bg, .fancybox-bg, .remodal-bg, ' +
      '[class*="overlay"]:not([class*="stripe"])'
    );
    if (overlay) {
      overlay.style.display = 'none';
    }

    /* Restore body scroll that modal plugins typically lock */
    document.body.style.overflow = '';
    document.body.classList.remove('modal-open', 'remodal-is-opened', 'compensate-for-scrollbar');
  }

  /**
   * Smoothly scroll to an element.
   */
  function scrollToElement(el) {
    if (!el) return;
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      window.scrollTo(0, el.getBoundingClientRect().top + window.pageYOffset - 80);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Core fix logic                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * Start watching the DOM for Stripe payment element iframes.
   * Stripe.js injects <iframe> elements inside the payment container.
   * As soon as the first one appears we know the form is ready.
   */
  function watchForStripeElement() {
    var observer = new MutationObserver(function (mutations) {
      for (var m = 0; m < mutations.length; m++) {
        var nodes = mutations[m].addedNodes;
        for (var n = 0; n < nodes.length; n++) {
          var node = nodes[n];

          /* Direct iframe from Stripe (src contains "stripe.com" or "js.stripe.com") */
          if (node.nodeType === 1) {
            var isStripeIframe = (
              node.tagName === 'IFRAME' &&
              node.src &&
              /stripe\.com/i.test(node.src)
            );

            /* Or a container holding Stripe iframes */
            var containsStripeIframe = (
              typeof node.querySelector === 'function' &&
              node.querySelector('iframe[src*="stripe.com"]')
            );

            if (isStripeIframe || containsStripeIframe) {
              observer.disconnect();
              onStripeElementReady();
              return;
            }
          }
        }
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    /* Safety timeout: if Stripe never renders (e.g. different payment
       method selected), stop watching after 30 s to avoid memory leaks. */
    setTimeout(function () { observer.disconnect(); }, 30000);
  }

  /**
   * Called once Stripe's payment iframes appear in the DOM.
   */
  function onStripeElementReady() {
    /* Small delay to let the element fully paint */
    setTimeout(function () {
      var popup = findProcessingPopup();
      closePopup(popup);

      var stripeContainer = findFirst(STRIPE_CONTAINER_SELECTORS);
      scrollToElement(stripeContainer);
    }, 300);
  }

  /* ------------------------------------------------------------------ */
  /* Entry point: hook into The Checkout module's PAGARE button          */
  /* ------------------------------------------------------------------ */

  /**
   * Wait for The Checkout popup "PAGARE" button to appear and hook into it.
   * We start watching the DOM for Stripe iframes the moment the customer
   * clicks the button (= the moment the order is submitted).
   */
  function hookPayButton() {
    var observer = new MutationObserver(function () {
      /* Look for the PAGARE / pay button inside the popup.
         The Checkout module typically uses a button or anchor with the
         order total inside the popup. */
      var payBtn = document.querySelector(
        '.tc-pay-button, .checkout-pay-btn, ' +
        '[class*="pay-button"], [class*="pagare"], ' +
        'button[class*="popup"], a[class*="popup"]'
      );

      /* Fallback: any button inside a visible popup that contains a price */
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
        payBtn.addEventListener('click', function () {
          /* Start watching for Stripe iframes as soon as the user clicks pay */
          watchForStripeElement();
        });
        observer.disconnect();
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    /* Also hook if the button is already present (page already rendered) */
    setTimeout(function () {
      var evt = new Event('DOMContentLoaded');
      observer.takeRecords(); /* flush */
    }, 500);
  }

  /* ------------------------------------------------------------------ */
  /* Bootstrap                                                            */
  /* ------------------------------------------------------------------ */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', hookPayButton);
  } else {
    hookPayButton();
  }

}());
