#!/bin/zsh
# Prototype item 8's throwaway rig (docs/plans/konnect-pwa-self-hosting.md): a local CA and a
# certificate for the rig's hosts, written to ./tls (never committed). Trust the CA in a simulator:
#   xcrun simctl keychain <udid> add-root-cert tools/proto-signin/tls/ca.pem
# Then: node tools/proto-signin/rig.mjs (HTTPS on 8443: konnect.localtest.me, kolab.localtest.me,
# idp.lvh.me; *.localtest.me and *.lvh.me resolve to 127.0.0.1 in public DNS), and
# REPO=$PWD node tools/proto-signin/chromium.mjs, or the XCUITest runner in xc/ (run.sh dump|open|install|launch|tapweb).
set -e
cd "$(dirname "$0")" && mkdir -p tls && cd tls
openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 30 -subj "/CN=Konjir prototype local CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
openssl req -newkey rsa:2048 -nodes -keyout leaf.key -out leaf.csr -subj "/CN=konnect.localhost"
printf "subjectAltName=DNS:konnect.localhost,DNS:kolab.localhost,DNS:idp.localhost,DNS:konnect.konjir.localhost,DNS:kolab.konjir.localhost,DNS:konnect.localtest.me,DNS:kolab.localtest.me,DNS:idp.lvh.me,DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n" > ext.cnf
openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -out leaf.pem -days 30 -extfile ext.cnf
