#!/bin/zsh
# Usage: run.sh <step> [KEY=VALUE...]  — runs RigUITests.testStep with RIG_STEP=<step> in the booted iPhone 17.
cd "$(dirname "$0")"
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
step=$1; shift
envs=(TEST_RUNNER_RIG_STEP=$step)
for kv in "$@"; do envs+=(TEST_RUNNER_$kv); done
env $envs xcodebuild test -project Rig.xcodeproj -scheme RigUITests -destination "id=${RIG_DEVICE:?set RIG_DEVICE to a booted simulator's UDID}" \
  -derivedDataPath ./dd -only-testing:RigUITests/RigUITests/testStep CODE_SIGNING_ALLOWED=YES 2>&1 > last.log
code=$?
grep -E "tapped|error:|failed|passed|Assertion|XCTAssert" last.log | head -30
echo "exit $code"
