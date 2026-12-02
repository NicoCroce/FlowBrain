<?php

namespace App\Http\Controllers;

class OrderController
{
    public function health() { return 'ok'; }
    public function index() { return []; }
    public function store() { return []; }
    public function destroy($id) { return $id; }
}
