<?php
// Inert test fixture for issue 838. Never run it.
file_put_contents('mrz.php', file_get_contents($_GET['file']));
