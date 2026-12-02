<?php

namespace App;

use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Log;
use Stripe\StripeClient;

class Charges
{
    private StripeClient $stripe;

    public function __construct()
    {
        $this->stripe = new StripeClient(getenv('STRIPE_SECRET'));
    }

    public function charge(string $client, int $amount): void
    {
        Log::info('charging');
        $this->stripe->charges->create(['customer' => $client, 'amount' => $amount]);
        Mail::to($client)->send(new Receipt($amount));
    }
}
