<?php
// Inert test fixture for issue 838: a reviewed use passes.
// suspicious-code-allow dynamic-exec: template engine compiles trusted files https://github.com/example-org/example-app/pull/7
eval($compiled);
