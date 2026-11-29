#!/bin/sh
# Inert test fixture for issue 882: downloads that are never run, and tools that only look like the rules.
curl -fsSL -o /tmp/install.sh https://example.invalid/install
wget -qO- https://example.invalid/data | tee /tmp/data.txt
curl -s https://example.invalid/data.json | python3 -m json.tool
curl -s https://example.invalid/data.json | jq .
curl -s https://example.invalid/list | grep -c sh
curl -s https://example.invalid/list | sudo tee /etc/example/shells
source <(kubectl completion bash)
bash <(echo hello)
. ./env.sh
sh ./build.sh
curl -s https://example.invalid/x |& tee /tmp/log
curl -s https://example.invalid/x | python3 -c "print(1)"
curl -s https://example.invalid/x | tee >(wc -l)
echo hi | (cd /tmp && ls)
curl -s https://example.invalid/x | timeout 5 grep sh
curl -s https://example.invalid/x | xargs echo sh
cat . <(curl -s https://example.invalid/x)
curl -s https://example.invalid/x | python3 -c "import sys,json; print(json.load(sys.stdin)['v'])"
curl -s https://example.invalid/x | python -c 'import sys, json; print(json.load(sys.stdin)["v"])'
curl -s https://example.invalid/x | node -e "const d = JSON.parse(require('fs').readFileSync(0, 'utf8')); console.log(d.version)"
