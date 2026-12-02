<?php

namespace App\Http\Controllers\Api;

use App\Services\CatalogService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class BookController
{
    public function __construct(private CatalogService $catalog)
    {
    }

    public function index(Request $request): JsonResponse
    {
        $sort = $request->query('sort', 'title');

        return response()->json($this->catalog->listAvailable($sort));
    }

    public function show(int $id): JsonResponse
    {
        $book = $this->catalog->find($id);
        if ($book === null) {
            return response()->json(['error' => 'not found'], 404);
        }

        return response()->json($book);
    }
}
