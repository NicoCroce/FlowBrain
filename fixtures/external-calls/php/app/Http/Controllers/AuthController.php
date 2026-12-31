<?php
namespace App\Http\Controllers;

use App\Services\AuthService;
use Illuminate\Http\Request;

class AuthController
{
    public function __construct(private AuthService $service) {}

    public function restore(Request $request)
    {
        $this->service->restorePassword($request->input('mail'));
        return response()->json(['ok' => true]);
    }

    public function logout()
    {
        return response()->json(['message' => 'bye'])->withoutCookie('auth_token');
    }

    public function version()
    {
        return response()->json(['version' => env('APP_VERSION')]);
    }

    public function metric()
    {
        return response()->json(['total' => \Metrics::count()]);
    }
}
