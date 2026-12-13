import { StackSynthesizer, type DockerImageAssetLocation, type FileAssetLocation, type ISynthesisSession } from 'aws-cdk-lib';

/**
 * A synthesizer for a template that stands alone (docs/plans/konnect-pwa-self-hosting.md, "The
 * stack"): no assets, no bootstrap version rule or parameter, and no bootstrap roles or bucket for
 * the CLI to use. A customer's console launches the template as it is, and `cdk deploy` deploys
 * it with the CLI's own credentials, its body sent inline (CDK's CLI sends it as YAML, which must
 * stay under 50 KiB: the stack's test checks it). CDK's own synthesizers each want one of those:
 * CliCredentialsStackSynthesizer the bootstrap bucket for the template, BootstraplessSynthesizer
 * the bootstrap roles.
 */
export class SelfContainedSynthesizer extends StackSynthesizer {
  override addFileAsset(): FileAssetLocation {
    throw new Error('Kolab\'s template stands alone: it holds no file assets (no Lambda code, no files to upload)');
  }

  override addDockerImageAsset(): DockerImageAssetLocation {
    throw new Error('Kolab\'s template stands alone: its image is a parameter (ImageUri), never an asset built by CDK');
  }

  override synthesize(session: ISynthesisSession): void {
    this.synthesizeTemplate(session);
    this.emitArtifact(session, {});
  }
}
