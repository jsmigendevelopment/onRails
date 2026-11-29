#!/bin/sh
# Inert test fixture for issue 882: nothing here is ever run.
eval "$(tool init sh)"
eval $SETUP_CMD
eval 'echo hi'
eval `tool env`
eval setup_cmd
