<?php
/**
 * Stripe Popup Fix module for PrestaShop
 *
 * Fixes the conflict between The Checkout module's confirmation popup
 * and Stripe's Payment Element, which renders inline on the page.
 *
 * Without this fix:
 *   - Customer selects "Paga con carta di credito"
 *   - Clicks "Conferma Ordine" → The Checkout popup appears
 *   - Clicks "PAGARE X €" → popup shows "Processing your order..." forever
 *   - Stripe's payment form renders BEHIND the popup, invisible to the customer
 *   - Customer abandons the cart
 *
 * With this fix:
 *   - As soon as Stripe's payment iframes appear in the DOM, the popup is
 *     automatically closed and the page scrolls to the payment form
 */

if (!defined('_PS_VERSION_')) {
    exit;
}

class Stripefix extends Module
{
    public function __construct()
    {
        $this->name            = 'stripefix';
        $this->tab             = 'checkout';
        $this->version         = '1.0.0';
        $this->author          = 'Custom';
        $this->need_instance   = 0;
        $this->ps_versions_compliancy = ['min' => '1.7', 'max' => _PS_VERSION_];
        $this->bootstrap       = true;

        parent::__construct();

        $this->displayName = $this->l('Stripe Popup Fix');
        $this->description = $this->l(
            'Closes The Checkout module popup when Stripe\'s Payment Element '
            . 'renders on the page, preventing customers from getting stuck.'
        );
    }

    public function install()
    {
        return parent::install()
            && $this->registerHook('actionFrontControllerSetMedia');
    }

    public function uninstall()
    {
        return parent::uninstall();
    }

    /**
     * Load the fix script only on the checkout/order page.
     * Using actionFrontControllerSetMedia keeps it off every other page.
     */
    public function hookActionFrontControllerSetMedia()
    {
        $controller = $this->context->controller->php_self ?? '';

        if (in_array($controller, ['order', 'checkout', 'order-opc'], true)) {
            $this->context->controller->addJS(
                $this->_path . 'stripe-popup-fix.js'
            );
        }
    }
}
