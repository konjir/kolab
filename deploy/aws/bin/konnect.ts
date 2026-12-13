// The CDK app's entry, for the cdk CLI (cdk.json runs it with tsx): `npx cdk synth` and, against
// an account, `npx cdk deploy` (scripts/deploy-branch.sh). Context: -c image=<uri> -c stackName=<name>.
import { konnectApp } from '../src/app.js';

konnectApp().app.synth();
