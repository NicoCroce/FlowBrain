<?php

use App\Http\Controllers\ShipmentController;
use Illuminate\Support\Facades\Route;

Route::prefix('shipments')->group(function () {
    Route::post('/', [ShipmentController::class, 'store']);
    Route::get('/{shipment}', [ShipmentController::class, 'show']);
    Route::post('/{shipment}/cancel', 'ShipmentController@cancel');
});
