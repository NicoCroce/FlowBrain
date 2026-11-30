<?php

namespace App\Http\Controllers\Api;

use App\Services\LoanService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class LoanController
{
    public function __construct(private LoanService $loans)
    {
    }

    public function store(Request $request): JsonResponse
    {
        $id = $this->loans->lend((int) $request->input('book_id'), $request->user()->id);

        return response()->json(['id' => $id], 201);
    }

    public function giveBack(int $id): Response
    {
        $this->loans->giveBack($id);

        return response()->noContent();
    }
}
