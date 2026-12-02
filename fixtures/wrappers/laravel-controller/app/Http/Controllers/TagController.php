<?php

namespace App\Http\Controllers;

use Illuminate\Routing\Controllers\HasMiddleware;
use Illuminate\Routing\Controllers\Middleware;

class TagController implements HasMiddleware
{
    public static function middleware(): array
    {
        return [
            'auth',
            new Middleware('subscribed', except: ['index']),
            new Middleware(EnsureAdmin::class, only: ['store']),
        ];
    }

    public function index() { return []; }
    public function store() { return []; }
}
