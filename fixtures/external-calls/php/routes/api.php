<?php
use App\Http\Controllers\AuthController;
use Illuminate\Support\Facades\Route;

Route::post('/auth/restore', [AuthController::class, 'restore']);
Route::post('/auth/logout', [AuthController::class, 'logout']);
