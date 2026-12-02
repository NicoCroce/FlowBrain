<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Book extends Model
{
    protected $table = 'catalog_books';

    protected $fillable = ['title', 'author', 'isbn', 'copies', 'archived'];

    public $timestamps = false;
}
