<?php

namespace App;

use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Log;
use Stripe\StripeClient;

class Cobros
{
    private StripeClient $stripe;

    public function __construct()
    {
        $this->stripe = new StripeClient(getenv('STRIPE_SECRET'));
    }

    public function cobrar(string $cliente, int $monto): void
    {
        Log::info('cobrando');
        $this->stripe->charges->create(['customer' => $cliente, 'amount' => $monto]);
        Mail::to($cliente)->send(new Recibo($monto));
    }
}
