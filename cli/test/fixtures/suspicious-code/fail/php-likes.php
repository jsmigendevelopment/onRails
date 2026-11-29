<?php
// Inert test fixture for issue 838. Never run it.
assert('$x == 1');
$f = create_function('$a', 'return $a;');
preg_replace('/x/e', 'phpinfo()', $s);
$_POST['f']($_POST['a']);
system("ls $dir");
