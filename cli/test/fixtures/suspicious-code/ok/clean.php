<?php
// Inert test fixture for issue 838: ordinary code passes.
$pdo->exec('SELECT 1');
assert($x > 0);
file_put_contents('log.txt', 'hello');
system('ls -l');
