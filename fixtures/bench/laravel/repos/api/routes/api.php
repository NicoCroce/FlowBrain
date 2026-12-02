<?php

use App\Http\Controllers\Admin\BookController as AdminBookController;
use App\Http\Controllers\Api\BookController;
use App\Http\Controllers\Api\LoanController;
use Illuminate\Support\Facades\Route;

Route::get('/ping', function () {
    return response()->json(['ok' => true]);
});

Route::prefix('v1')->group(function () {
    Route::get('/books', [BookController::class, 'index']);
    Route::get('/books/{id}', [BookController::class, 'show']);

    Route::middleware('auth:sanctum')->group(function () {
        Route::post('/loans', [LoanController::class, 'store'])->middleware('throttle:10,1');
        Route::post('/loans/{id}/return', [LoanController::class, 'giveBack']);

        Route::prefix('admin')->group(function () {
            Route::get('/books', [AdminBookController::class, 'index']);
            Route::post('/books', [AdminBookController::class, 'store']);
            Route::delete('/books/{id}', [AdminBookController::class, 'destroy']);
        });
    });
});
