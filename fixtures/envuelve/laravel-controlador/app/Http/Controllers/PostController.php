<?php

namespace App\Http\Controllers;

class PostController extends Controller
{
    public function __construct()
    {
        $this->middleware('auth:sanctum');
        $this->middleware('can:admin')->only(['store']);
        $this->middleware('log')->except('index');
        // $this->middleware('comentado');
        $this->middleware(function ($request, $next) {
            return $next($request);
        })->only('show');
    }

    public function index() { return []; }
    public function store() { return []; }
    public function show($id) { return $id; }
}
