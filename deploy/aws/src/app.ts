import { readFileSync } from 'node:fs';
import { App } from 'aws-cdk-lib';
import { KolabStack, PUBLIC_IMAGE } from './kolab-stack.js';

/** The release's version, the CLI's (@konjir/kolab, whose kolab@<version> tags a release): the image the form offers by default. */
export function releaseVersion(): string {
  return (JSON.parse(readFileSync(new URL('../../../apps/cli/package.json', import.meta.url), 'utf8')) as { version: string }).version;
}

/**
 * The CDK app: one stack, `stackName` (kolab by default), offering `image` (Konjir's public image
 * at this release's version by default; deploy-branch.sh gives its own ECR's). Each may come from
 * the CLI's context instead (-c image=… -c stackName=…). No path metadata and no version
 * reporting, so the template holds only what CloudFormation needs.
 */
export function kolabApp(opts: { image?: string; stackName?: string; outdir?: string } = {}) {
  const app = new App({ outdir: opts.outdir, context: { 'aws:cdk:enable-path-metadata': false, 'aws:cdk:version-reporting': false } });
  const context = (key: string) => (app.node.tryGetContext(key) as string | undefined)?.trim() || undefined;
  const stack = new KolabStack(app, 'Kolab', {
    stackName: opts.stackName ?? context('stackName') ?? 'kolab',
    image: opts.image ?? context('image') ?? `${PUBLIC_IMAGE}:${releaseVersion()}`,
  });
  return { app, stack };
}
