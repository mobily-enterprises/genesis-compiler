<?php
require './helpers.php';
include './other.php';

class App
{
    #[Deprecated]
    public function run()
    {
        $this->save();
        self::create();
        helper();
        format();
        strlen('x');
        $callback = function () { return 1; };
        $double = fn($x) => $x * 2;
        $callback();
    }

    private function save() {}

    public static function create() {}
}
