<?php

use App\Http\Controllers\PedidoController;
use Illuminate\Support\Facades\Route;

Route::get('/salud', [PedidoController::class, 'salud']);

Route::middleware(['auth:sanctum', 'verified'])->group(function () {
    Route::get('/pedidos', [PedidoController::class, 'index']);
    Route::post('/pedidos', [PedidoController::class, 'store'])->middleware('throttle:10,1');
});

Route::delete('/pedidos/{id}', [PedidoController::class, 'destroy'])->middleware(['auth:sanctum', 'can:delete,pedido']);
