<?php

namespace App\Http\Controllers;

use App\Http\Requests\CreateShipmentRequest;
use App\Http\Resources\ShipmentResource;
use App\Models\Shipment;
use App\Models\Rate;
use App\Services\Email;

class ShipmentController extends Controller
{
    public function __construct(private Email $email)
    {
    }

    public function store(CreateShipmentRequest $request): ShipmentResource
    {
        $rate = Rate::where('zone', $request->input('zone'))->first();
        $shipment = Shipment::create([...$request->validated(), 'cost' => $rate->price]);
        $this->email->dispatch($shipment);
        return new ShipmentResource($shipment);
    }

    public function show(Shipment $shipment): ShipmentResource
    {
        return new ShipmentResource($shipment);
    }

    public function cancel(Shipment $shipment): JsonResponse
    {
        $shipment->update(['status' => 'canceled']);
        return response()->json(['ok' => true]);
    }
}
