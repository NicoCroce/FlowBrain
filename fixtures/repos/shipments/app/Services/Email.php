<?php

namespace App\Services;

use App\Models\Shipment;
use GuzzleHttp\Client;
use Illuminate\Support\Facades\Http;

class Email
{
    public function __construct(private Client $client)
    {
    }

    public function dispatch(Shipment $shipment): void
    {
        Http::withToken(config('services.email.token'))->post('https://api.email.example/v2/shipments', ['weight' => $shipment->weight]);

        $this->client->post('http://notifications:8000/notify', ['json' => ['shipment' => $shipment->id]]);

        $ch = curl_init(env('TRACKING_URL') . '/track');
        curl_exec($ch);
    }
}
