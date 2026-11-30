<?php

use App\Http\Controllers\UserController;
use Illuminate\Support\Facades\Route;

Route::get('/users/{id}', [UserController::class, 'show']);
Route::prefix('admin')->group(function () {
    Route::post('/users', [UserController::class, 'store']);
});
