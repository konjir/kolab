/**
 * konnect in a customer's AWS (docs/plans/konnect-pwa-self-hosting.md, part 5, "The stack"): one
 * CloudFormation template, written here in CDK, that a customer launches from the console with no
 * tools of their own, and that Konjir's production runs too (part 6).
 *
 * It is self-contained: no CDK bootstrap, no assets, no Lambda, no lookups. Every choice the
 * customer makes is a parameter and every variant a condition, so the one template serves a new
 * VPC or their own, a hosted zone or none, a certificate made here or theirs. So it is written
 * with CloudFormation's own resources (CDK's L1 constructs) and intrinsic functions, which take
 * parameters whose values are known only at deploy time; CDK's higher-level constructs need them
 * at synthesis.
 *
 * - Compute: konnect's image (deploy/image) on ECS Fargate, one task. A deployment starts the new
 *   task and moves traffic to it once healthy before it drains the old (minimum 100%, maximum 200%),
 *   so an update has no gap in service (unless a migration locks a busy table or backfills a large
 *   one); for that minute or two two releases share the database, as
 *   the server allows (migrations under a lock, live events through Postgres's notifications, jobs
 *   claimed with skip locked; README, "Changing the schema", keeps a migration from breaking the
 *   release before it). The circuit breaker rolls back a release whose task never turns healthy.
 * - Database: RDS for PostgreSQL 18, encrypted, deletion protection on, automated backups, the
 *   master password managed by RDS in Secrets Manager, a snapshot kept when the stack is deleted
 *   or the instance replaced, reachable only from the task, TLS verified (rds.force_ssl is on by
 *   default from PostgreSQL 15).
 * - In front: an Application Load Balancer with an ACM certificate for konnect's one host, which
 *   serves the server, konnect's web app, sign-in, /mcp, /api and /healthz, sent to the task and
 *   nothing else (another Host gets 404), HTTPS only (HTTP redirects), an idle timeout of an hour
 *   for /mcp's and the app's live streams, health checks on /healthz. Internet-facing, or internal.
 * - Network: a new VPC (two public subnets for the load balancer and the task, which has a public
 *   address to reach GitHub, the push services and the image's registry with no NAT gateway to pay
 *   for, and two subnets with no route out for the database), or the customer's own VPC and subnets.
 *   The task is reachable only from the load balancer, the database only from the task.
 * - Secrets: the GitHub OAuth app's secret and the break-glass admin token in Secrets Manager, and
 *   the database's, all read by ECS as the task starts.
 * - Alarms, if an AlarmEmail is given, to an SNS topic emailing it, for what production's monitoring module
 *   watches (deploy/terraform/modules/monitoring): the health check, error lines, a dead outbox
 *   job, the break-glass token used, an admin made, a log flood, and the database's CPU and storage.
 * - Artifacts (docs/plans/konnect-artifacts.md, "Infrastructure"): an S3 bucket the stack makes, or
 *   the customer's own (ArtifactBucketName), which the task reads and writes under teams/ alone.
 *   A bucket the stack makes is private, TLS only, encrypted (SSE-S3, or SSE-KMS with an
 *   ArtifactKmsKeyArn), and kept when the stack is deleted.
 */
import { CfnCondition, CfnDeletionPolicy, CfnRule, CfnOutput, CfnParameter, CfnResource, Fn, Stack, Token, Validations, type StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elb from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secrets from 'aws-cdk-lib/aws-secretsmanager';
import * as sns from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { SelfContainedSynthesizer } from './synthesizer.js';

/** The port konnect's image listens on (deploy/image/Dockerfile). */
export const PORT = 7420;
/** The image the form offers unless the customer names their own copy. */
export const PUBLIC_IMAGE = 'public.ecr.aws/m9v6l3f8/konnect';
/** Where the image keeps RDS's certificate bundle (deploy/image/Dockerfile). */
const RDS_CA = '/etc/ssl/certs/rds-global-bundle.pem';
/**
 * The database's name and master user. Both are fixed when RDS makes the instance: changing either
 * replaces it with a new, empty database, so they keep the name the first stacks were made with.
 */
const DATABASE = 'kolab';
/** The new VPC's range, as production's (deploy/terraform/modules/network). */
const VPC_CIDR = '10.42.0.0/16';

export interface KonnectStackProps extends StackProps {
  /** The image the form's ImageUri defaults to: `public.ecr.aws/m9v6l3f8/konnect:<version>`, or a branch's build in the account's own ECR. */
  image: string;
}

export class KonnectStack extends Stack {
  constructor(scope: Construct, id: string, props: KonnectStackProps) {
    // No bootstrap: the CLI's own credentials deploy it, and the template asks for no bootstrap
    // version, so a customer's console launches it as it is.
    super(scope, id, { ...props, synthesizer: new SelfContainedSynthesizer(), analyticsReporting: false });
    this.templateOptions.description = 'konnect, by Konjir: team chat for people and their AI agents. Its server and web app on ECS Fargate, PostgreSQL 18 on RDS, behind an Application Load Balancer (docs: https://github.com/konjir/kolab/blob/main/deploy/aws/README.md)';

    // ---- The form
    const param = (name: string, p: ConstructorParameters<typeof CfnParameter>[2]) => new CfnParameter(this, name, p);
    const domain = param('DomainName', { type: 'String', description: 'Your domain. konnect is served at konnect.<domain> unless you name another host below.', allowedPattern: '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$', constraintDescription: 'a domain name in lowercase, such as example.com' });
    const konnectHostParam = param('KonnectHost', { type: 'String', default: '', description: 'konnect\'s host name: the app, sign-in, /mcp and /api are all served there. Empty: konnect.<domain>.', allowedPattern: '^$|^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' });
    const zone = param('HostedZoneId', { type: 'String', default: '', description: 'A Route 53 public hosted zone holding the host: the certificate is validated and the host pointed at konnect in it. Empty: add the DNS records yourself (the stack\'s events show the certificate\'s; its outputs the host\'s).', allowedPattern: '^$|^Z[A-Z0-9]{1,31}$' });
    const certificateArn = param('CertificateArn', { type: 'String', default: '', description: 'An ACM certificate of your own covering the host, in this region. Empty: the stack requests one.', allowedPattern: '^$|^arn:aws[a-z-]*:acm:[a-z0-9-]+:[0-9]{12}:certificate/[a-f0-9-]+$' });
    const githubId = param('GitHubClientId', { type: 'String', description: 'Your GitHub OAuth app\'s client ID. Its callback URL is https://<konnect\'s host>/oauth/callback/github.', minLength: 1 });
    const githubSecret = param('GitHubClientSecret', { type: 'String', noEcho: true, description: 'Your GitHub OAuth app\'s client secret, kept in Secrets Manager.', minLength: 1 });
    const initialAdmin = param('InitialAdmin', { type: 'String', default: '', description: 'The GitHub username made konnect\'s first admin when they first sign in.', allowedPattern: '^$|^[A-Za-z0-9](-?[A-Za-z0-9]){0,38}$', constraintDescription: 'a GitHub username, without @' });
    const alarmEmail = param('AlarmEmail', { type: 'String', default: '', description: 'Where alarms are emailed (confirm the subscription AWS sends). Empty: no one.' });
    const image = param('ImageUri', { type: 'String', default: props.image, description: 'konnect\'s image: Konjir\'s, or your own copy of it (in your ECR, say).' });
    const arch = param('CpuArchitecture', { type: 'String', default: 'ARM64', allowedValues: ['ARM64', 'X86_64'], description: 'The task\'s processor: ARM64 (Graviton) costs about 20% less.' });
    const cpu = param('TaskCpu', { type: 'String', default: '512', allowedValues: ['256', '512', '1024', '2048', '4096'], description: 'The task\'s CPU units (1024 is one vCPU).' });
    const memory = param('TaskMemory', { type: 'String', default: '1024', allowedValues: ['512', '1024', '2048', '3072', '4096', '5120', '6144', '7168', '8192', '16384', '30720'], description: 'The task\'s memory, MiB: 512 to 2048 for 256 CPU, 1024 to 4096 for 512, 2048 to 8192 for 1024, 4096 to 16384 for 2048, 8192 to 30720 for 4096.' });
    const dbClass = param('DbInstanceClass', { type: 'String', default: 'db.t4g.micro', allowedPattern: '^db\\.[a-z0-9]+\\.[a-z0-9]+$', description: 'The database\'s instance class.' });
    const dbStorage = param('DbAllocatedStorage', { type: 'Number', default: 20, minValue: 20, maxValue: 65536, description: 'The database\'s storage, GiB (gp3).' });
    const dbMultiAz = param('DbMultiAz', { type: 'String', default: 'false', allowedValues: ['false', 'true'], description: 'A standby database in a second zone (twice the database\'s cost).' });
    const dbBackupDays = param('DbBackupRetentionDays', { type: 'Number', default: 7, minValue: 1, maxValue: 35, description: 'Days of automated backups, to restore to any second within them.' });
    const vpcId = param('VpcId', { type: 'String', default: '', description: 'Your own VPC. Empty: the stack makes one.', allowedPattern: '^$|^vpc-[a-f0-9]+$' });
    const lbSubnets = param('LoadBalancerSubnetIds', { type: 'CommaDelimitedList', default: '', description: 'With your own VPC: the load balancer\'s subnets, in two zones or more (public ones for internet-facing).' });
    const taskSubnets = param('TaskSubnetIds', { type: 'CommaDelimitedList', default: '', description: 'With your own VPC: the task\'s subnets. The task reaches GitHub, the push services and the image\'s registry over HTTPS, through a NAT gateway or a public address.' });
    const dbSubnets = param('DatabaseSubnetIds', { type: 'CommaDelimitedList', default: '', description: 'With your own VPC: the database\'s subnets, in two zones or more.' });
    const taskPublicIp = param('TaskPublicIp', { type: 'String', default: 'DISABLED', allowedValues: ['DISABLED', 'ENABLED'], description: 'With your own VPC: whether the task has a public address (ENABLED in public subnets with no NAT gateway). A new VPC\'s task always has one.' });
    const scheme = param('LoadBalancerScheme', { type: 'String', default: 'internet-facing', allowedValues: ['internet-facing', 'internal'], description: 'internal: konnect is reachable only from your network.' });
    const allowedCidr = param('AllowedCidr', { type: 'String', default: '0.0.0.0/0', allowedPattern: '^[0-9]{1,3}(\\.[0-9]{1,3}){3}/[0-9]{1,2}$', description: 'Who may reach the load balancer: everyone, or your network\'s range.' });
    const artifactBucketName = param('ArtifactBucketName', { type: 'String', default: '', description: 'An S3 bucket of your own, in this region, to keep artifacts in. Empty: the stack makes one, and keeps it when the stack is deleted.', allowedPattern: '^$|^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$', constraintDescription: 'an S3 bucket name' });
    const artifactKmsKey = param('ArtifactKmsKeyArn', { type: 'String', default: '', description: 'A KMS key for SSE-KMS: the key your own bucket is encrypted with, or the key to encrypt the bucket the stack makes with. Its key policy must let the account\'s roles use it. Empty: SSE-S3.', allowedPattern: '^$|^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[a-zA-Z0-9-]+$', constraintDescription: 'a KMS key\'s ARN (arn:aws:kms:<region>:<account>:key/<id>)' });
    const logDays = param('LogRetentionDays', { type: 'Number', default: '30', allowedValues: ['7', '14', '30', '60', '90', '180', '365'], description: 'Days konnect\'s logs are kept.' });

    this.templateOptions.metadata = {
      'AWS::CloudFormation::Interface': {
        ParameterGroups: [
          { Label: { default: 'Hosts' }, Parameters: ['DomainName', 'KonnectHost', 'HostedZoneId', 'CertificateArn'] },
          { Label: { default: 'Sign-in' }, Parameters: ['GitHubClientId', 'GitHubClientSecret', 'InitialAdmin'] },
          { Label: { default: 'Alarms' }, Parameters: ['AlarmEmail'] },
          { Label: { default: 'Artifacts' }, Parameters: ['ArtifactBucketName', 'ArtifactKmsKeyArn'] },
          { Label: { default: 'Sizes' }, Parameters: ['CpuArchitecture', 'TaskCpu', 'TaskMemory', 'DbInstanceClass', 'DbAllocatedStorage', 'DbMultiAz', 'DbBackupRetentionDays'] },
          { Label: { default: 'Network' }, Parameters: ['LoadBalancerScheme', 'AllowedCidr', 'VpcId', 'LoadBalancerSubnetIds', 'TaskSubnetIds', 'DatabaseSubnetIds', 'TaskPublicIp'] },
          { Label: { default: 'Image and logs' }, Parameters: ['ImageUri', 'LogRetentionDays'] },
        ],
      },
    };

    // ---- Conditions
    const condition = (name: string, expression: ReturnType<typeof Fn.conditionEquals>) => new CfnCondition(this, name, { expression });
    const empty = (p: CfnParameter) => Fn.conditionEquals(p.valueAsString, '');
    const newVpc = condition('NewVpc', empty(vpcId));
    const hasZone = condition('HasZone', Fn.conditionNot(empty(zone)));
    const newCertificate = condition('NewCertificate', empty(certificateArn));
    const hasEmail = condition('HasAlarmEmail', Fn.conditionNot(empty(alarmEmail)));
    const defaultKonnectHost = condition('DefaultKonnectHost', empty(konnectHostParam));
    const makeArtifactBucket = condition('MakeArtifactBucket', empty(artifactBucketName));
    const hasArtifactKey = condition('HasArtifactKmsKey', Fn.conditionNot(empty(artifactKmsKey)));
    const ifNew = <T>(cond: CfnCondition, a: T, b: unknown) => Fn.conditionIf(cond.logicalId, a, b);
    const host = ifNew(defaultKonnectHost, Fn.join('.', ['konnect', domain.valueAsString]), konnectHostParam.valueAsString).toString();
    const noValue = Fn.ref('AWS::NoValue');
    const when = <T extends CfnResource>(r: T, c: CfnCondition) => { r.cfnOptions.condition = c; return r; };

    // Checked as the form is submitted, before anything is made.
    // Rules take only And, Or, Not, Equals, Contains, EachMember*, Ref and ValueOf (no Select): an
    // unfilled list is [''], every member of which is empty.
    const notEmptyList = (p: CfnParameter) => Fn.conditionNot(Fn.conditionEachMemberEquals(p.valueAsList, ''));
    new CfnRule(this, 'ExistingVpcNamesSubnets', {
      ruleCondition: Fn.conditionNot(empty(vpcId)),
      assertions: [lbSubnets, taskSubnets, dbSubnets].map((p) => ({ assert: notEmptyList(p), assertDescription: `With your own VPC, name ${p.logicalId}.` })),
    });
    // The offline validator CDK runs reads each parameter at its default: the existing VPC's
    // subnet lists empty (used only once VpcId names a VPC, and the rule above holds them to it).
    const subnetsAtDefault = (c: CfnResource) => {
      Validations.of(c).acknowledge({ id: 'CloudFormation-Validate::E1154', reason: 'The subnet lists are used only with VpcId, and ExistingVpcNamesSubnets requires them then.' });
      c.addMetadata('cfn-lint', { config: { ignore_checks: ['W1030'] } });
    };

    // ---- Network: a new VPC, or the customer's
    const vpc = when(new ec2.CfnVPC(this, 'Vpc', { cidrBlock: VPC_CIDR, enableDnsHostnames: true, enableDnsSupport: true, tags: [{ key: 'Name', value: Fn.ref('AWS::StackName') }] }), newVpc);
    const igw = when(new ec2.CfnInternetGateway(this, 'InternetGateway', {}), newVpc);
    const attach = when(new ec2.CfnVPCGatewayAttachment(this, 'InternetGatewayAttachment', { vpcId: vpc.ref, internetGatewayId: igw.ref }), newVpc);
    const publicRoutes = when(new ec2.CfnRouteTable(this, 'PublicRoutes', { vpcId: vpc.ref }), newVpc);
    const route = when(new ec2.CfnRoute(this, 'PublicDefaultRoute', { routeTableId: publicRoutes.ref, destinationCidrBlock: '0.0.0.0/0', gatewayId: igw.ref }), newVpc);
    route.addResourceDependency(attach);
    const cidrs = Fn.cidr(VPC_CIDR, 4, '8');
    const subnet = (name: string, index: number, zoneIndex: number) => when(new ec2.CfnSubnet(this, name, {
      vpcId: vpc.ref, cidrBlock: Fn.select(index, cidrs), availabilityZone: Fn.select(zoneIndex, Fn.getAzs()), mapPublicIpOnLaunch: false,
      tags: [{ key: 'Name', value: Fn.join('-', [Fn.ref('AWS::StackName'), name]) }],
    }), newVpc);
    const public1 = subnet('PublicSubnet1', 0, 0);
    const public2 = subnet('PublicSubnet2', 1, 1);
    // The database's subnets have only the VPC's own route: nothing in them reaches out, or in from outside.
    const db1 = subnet('DatabaseSubnet1', 2, 0);
    const db2 = subnet('DatabaseSubnet2', 3, 1);
    const theVpc = ifNew(newVpc, vpc.ref, vpcId.valueAsString).toString();
    const lbSubnetIds = Token.asList(ifNew(newVpc, [public1.ref, public2.ref], lbSubnets.valueAsList));
    const taskSubnetIds = Token.asList(ifNew(newVpc, [public1.ref, public2.ref], taskSubnets.valueAsList));
    const dbSubnetIds = Token.asList(ifNew(newVpc, [db1.ref, db2.ref], dbSubnets.valueAsList));
    const associations = [public1, public2].map((s, i) => when(new ec2.CfnSubnetRouteTableAssociation(this, `PublicSubnet${i + 1}Routes`, { subnetId: s.ref, routeTableId: publicRoutes.ref }), newVpc));
    // What must be in place before the load balancer, and so the task, starts in a new VPC: its way
    // out to the internet. DependsOn can't name a resource a condition leaves out, so the load
    // balancer depends on them through a tag whose value refers to them in a new VPC alone.
    const firstPart = (ref: string) => Fn.select(0, Fn.split('|', ref));
    const networkReady = ifNew(newVpc, Fn.join('-', [attach.ref, route.ref, ...associations.map((a) => a.ref)].map(firstPart)), 'own').toString();

    // The load balancer takes HTTPS and HTTP (to redirect) from AllowedCidr, and reaches only the task;
    // the task takes konnect's port from the load balancer alone, and reaches out over the internet;
    // the database takes Postgres from the task alone, and reaches nothing.
    const lbSg = new ec2.CfnSecurityGroup(this, 'LoadBalancerSecurityGroup', {
      vpcId: theVpc, groupDescription: 'konnect load balancer: HTTPS, and HTTP to redirect it',
      securityGroupIngress: [443, 80].map((port) => ({ ipProtocol: 'tcp', fromPort: port, toPort: port, cidrIp: allowedCidr.valueAsString, description: port === 443 ? 'HTTPS' : 'HTTP, redirected to HTTPS' })),
      securityGroupEgress: [{ ipProtocol: 'icmp', fromPort: 252, toPort: 86, cidrIp: '255.255.255.255/32', description: 'nothing but the rule below' }],
    });
    const taskSg = new ec2.CfnSecurityGroup(this, 'TaskSecurityGroup', {
      vpcId: theVpc, groupDescription: 'konnect task: its port from the load balancer alone',
      securityGroupEgress: [{ ipProtocol: '-1', cidrIp: '0.0.0.0/0', description: 'GitHub, the push services, the image registry, Secrets Manager, CloudWatch Logs and the database' }],
    });
    const dbSg = new ec2.CfnSecurityGroup(this, 'DatabaseSecurityGroup', {
      vpcId: theVpc, groupDescription: 'konnect database: Postgres from the task alone',
      securityGroupEgress: [{ ipProtocol: 'icmp', fromPort: 252, toPort: 86, cidrIp: '255.255.255.255/32', description: 'nothing' }],
    });
    new ec2.CfnSecurityGroupEgress(this, 'LoadBalancerToTask', { groupId: lbSg.attrGroupId, ipProtocol: 'tcp', fromPort: PORT, toPort: PORT, destinationSecurityGroupId: taskSg.attrGroupId, description: 'the task' });
    new ec2.CfnSecurityGroupIngress(this, 'TaskFromLoadBalancer', { groupId: taskSg.attrGroupId, ipProtocol: 'tcp', fromPort: PORT, toPort: PORT, sourceSecurityGroupId: lbSg.attrGroupId, description: 'the load balancer' });
    new ec2.CfnSecurityGroupIngress(this, 'DatabaseFromTask', { groupId: dbSg.attrGroupId, ipProtocol: 'tcp', fromPort: 5432, toPort: 5432, sourceSecurityGroupId: taskSg.attrGroupId, description: 'the task' });

    // ---- Secrets
    const githubSecretValue = new secrets.CfnSecret(this, 'GitHubClientSecretValue', { description: 'konnect: the GitHub OAuth app\'s client secret', secretString: githubSecret.valueAsString });
    const adminToken = new secrets.CfnSecret(this, 'AdminToken', {
      description: 'konnect\'s break-glass admin token: it runs every admin verb, each use recorded and alarmed. Use it only when no admin can sign in.',
      generateSecretString: { passwordLength: 48, excludePunctuation: true, includeSpace: false },
    });

    // ---- The database
    const dbSubnetGroup = new rds.CfnDBSubnetGroup(this, 'DatabaseSubnets', { dbSubnetGroupDescription: 'konnect\'s database', subnetIds: dbSubnetIds });
    const db = new rds.CfnDBInstance(this, 'Database', {
      engine: 'postgres', engineVersion: '18', dbInstanceClass: dbClass.valueAsString,
      allocatedStorage: dbStorage.valueAsString, storageType: 'gp3', storageEncrypted: true,
      dbName: DATABASE, masterUsername: DATABASE, manageMasterUserPassword: true,
      // CloudFormation takes "true" and "false" for a boolean.
      multiAz: dbMultiAz.valueAsString as unknown as boolean,
      backupRetentionPeriod: dbBackupDays.valueAsNumber, deletionProtection: true, publiclyAccessible: false,
      copyTagsToSnapshot: true, autoMinorVersionUpgrade: true,
      dbSubnetGroupName: dbSubnetGroup.ref, vpcSecurityGroups: [dbSg.attrGroupId],
    });
    // Deleting the stack, or a change that replaces the instance, keeps a final snapshot.
    db.cfnOptions.deletionPolicy = CfnDeletionPolicy.SNAPSHOT;
    db.cfnOptions.updateReplacePolicy = CfnDeletionPolicy.SNAPSHOT;
    const dbSecret = db.getAtt('MasterUserSecret.SecretArn').toString();

    // ---- Logs
    const logGroup = new logs.CfnLogGroup(this, 'Logs', { retentionInDays: logDays.valueAsNumber });
    // Kept when the stack goes, for what happened last.
    logGroup.cfnOptions.deletionPolicy = CfnDeletionPolicy.RETAIN;
    logGroup.cfnOptions.updateReplacePolicy = CfnDeletionPolicy.RETAIN;

    // ---- Artifacts: the customer's bucket, or one made here. Objects are teams/<team>/artifacts/<id>/<version>.
    const artifactBucket = when(new s3.CfnBucket(this, 'Artifacts', {
      publicAccessBlockConfiguration: { blockPublicAcls: true, blockPublicPolicy: true, ignorePublicAcls: true, restrictPublicBuckets: true },
      ownershipControls: { rules: [{ objectOwnership: 'BucketOwnerEnforced' }] },
      // SSE-S3, or SSE-KMS with the key given. No versioning: konnect keeps its own versions.
      bucketEncryption: { serverSideEncryptionConfiguration: [{
        serverSideEncryptionByDefault: ifNew(hasArtifactKey, { SSEAlgorithm: 'aws:kms', KMSMasterKeyID: artifactKmsKey.valueAsString }, { SSEAlgorithm: 'AES256' }) as never,
        bucketKeyEnabled: ifNew(hasArtifactKey, true, noValue) as never,
      }] },
      lifecycleConfiguration: { rules: [{ id: 'abort-incomplete-uploads', status: 'Enabled', abortIncompleteMultipartUpload: { daysAfterInitiation: 7 } }] },
    }), makeArtifactBucket);
    // Kept when the stack goes, or the bucket is replaced: deleting the stack never deletes artifacts.
    artifactBucket.cfnOptions.deletionPolicy = CfnDeletionPolicy.RETAIN;
    artifactBucket.cfnOptions.updateReplacePolicy = CfnDeletionPolicy.RETAIN;
    when(new s3.CfnBucketPolicy(this, 'ArtifactsTlsOnly', {
      bucket: artifactBucket.ref,
      policyDocument: { Version: '2012-10-17', Statement: [{
        Sid: 'TlsOnly', Effect: 'Deny', Principal: '*', Action: 's3:*',
        Resource: [artifactBucket.attrArn, Fn.join('', [artifactBucket.attrArn, '/*'])],
        Condition: { Bool: { 'aws:SecureTransport': 'false' } },
      }] },
    }), makeArtifactBucket);
    const artifactBucketUsed = ifNew(makeArtifactBucket, artifactBucket.ref, artifactBucketName.valueAsString).toString();
    const artifactArn = (suffix: string) => Fn.join('', ['arn:', Fn.ref('AWS::Partition'), ':s3:::', artifactBucketUsed, suffix]);

    // ---- The task
    const executionRole = new iam.CfnRole(this, 'ExecutionRole', {
      assumeRolePolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'ecs-tasks.amazonaws.com' }, Action: 'sts:AssumeRole' }] },
      managedPolicyArns: [Fn.sub('arn:${AWS::Partition}:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy')],
      policies: [{ policyName: 'secrets', policyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: [githubSecretValue.ref, adminToken.ref, dbSecret] }] } }],
    });
    // The task's own role: ECS Exec's channel, for `aws ecs execute-command … --container konnect …`,
    // the database's own secret, whose password RDS rotates,
    // and the artifacts' bucket under teams/ alone (with the KMS key given, through S3 only).
    const taskRole = new iam.CfnRole(this, 'TaskRole', {
      assumeRolePolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'ecs-tasks.amazonaws.com' }, Action: 'sts:AssumeRole' }] },
      policies: [
        { policyName: 'ecs-exec', policyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['ssmmessages:CreateControlChannel', 'ssmmessages:CreateDataChannel', 'ssmmessages:OpenControlChannel', 'ssmmessages:OpenDataChannel'], Resource: '*' }] } },
        { policyName: 'database-password', policyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: dbSecret }] } },
        { policyName: 'artifacts', policyDocument: { Version: '2012-10-17', Statement: [
          { Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], Resource: artifactArn('/teams/*') },
          { Effect: 'Allow', Action: 's3:ListBucket', Resource: artifactArn(''), Condition: { StringLike: { 's3:prefix': 'teams/*' } } },
          ifNew(hasArtifactKey, {
            Effect: 'Allow', Action: ['kms:Decrypt', 'kms:GenerateDataKey'], Resource: artifactKmsKey.valueAsString,
            Condition: { StringEquals: { 'kms:ViaService': Fn.sub('s3.${AWS::Region}.amazonaws.com') } },
          }, noValue),
        ] } },
      ],
    });
    const env = (name: string, value: string) => ({ name, value });
    const secret = (name: string, valueFrom: string) => ({ name, valueFrom });
    const task = new ecs.CfnTaskDefinition(this, 'Task', {
      cpu: cpu.valueAsString, memory: memory.valueAsString, networkMode: 'awsvpc', requiresCompatibilities: ['FARGATE'],
      runtimePlatform: { cpuArchitecture: arch.valueAsString, operatingSystemFamily: 'LINUX' },
      executionRoleArn: executionRole.attrArn, taskRoleArn: taskRole.attrArn,
      containerDefinitions: [{
        name: 'konnect', image: image.valueAsString, essential: true,
        portMappings: [{ containerPort: PORT, protocol: 'tcp' }],
        // Every setting a KONJIR_* variable (deploy/aws/README.md lists them).
        environment: [
          env('KONJIR_PUBLIC_HOST', host),
          env('KONJIR_TRUST_PROXY', 'on'), env('KONJIR_INITIAL_ADMIN', initialAdmin.valueAsString),
          env('KONJIR_GITHUB_CLIENT_ID', githubId.valueAsString),
          env('KONJIR_DATABASE_HOST', db.attrEndpointAddress), env('KONJIR_DATABASE_PORT', db.attrEndpointPort), env('KONJIR_DATABASE_NAME', DATABASE),
          env('KONJIR_DATABASE_SSLMODE', 'verify-full'), env('KONJIR_DATABASE_SSLROOTCERT', RDS_CA),
          // Read again as connections open: RDS changes the password every 7 days, while the task runs.
          env('KONJIR_DATABASE_SECRET', dbSecret),
          env('KONJIR_ARTIFACT_BUCKET', artifactBucketUsed),
        ],
        secrets: [
          secret('KONJIR_DATABASE_USER', `${dbSecret}:username::`), secret('KONJIR_DATABASE_PASSWORD', `${dbSecret}:password::`),
          secret('KONJIR_GITHUB_CLIENT_SECRET', githubSecretValue.ref), secret('KONJIR_ADMIN_TOKEN', adminToken.ref),
        ],
        logConfiguration: { logDriver: 'awslogs', options: { 'awslogs-group': logGroup.ref, 'awslogs-region': Fn.ref('AWS::Region'), 'awslogs-stream-prefix': 'konnect' } },
        healthCheck: { command: ['CMD', 'node', '-e', `fetch('http://127.0.0.1:${PORT}/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))`], interval: 30, timeout: 5, retries: 3, startPeriod: 120 },
        stopTimeout: 30,
      }],
    });

    // ---- In front
    const lb = new elb.CfnLoadBalancer(this, 'LoadBalancer', {
      type: 'application', scheme: scheme.valueAsString, subnets: lbSubnetIds, securityGroups: [lbSg.attrGroupId],
      loadBalancerAttributes: [
        // An hour: /mcp's listen streams and the app's event streams stay open, each pinged well within it.
        { key: 'idle_timeout.timeout_seconds', value: '3600' },
        { key: 'routing.http.drop_invalid_header_fields.enabled', value: 'true' },
      ],
      tags: [{ key: 'konnect:network', value: networkReady }],
    });
    const targets = new elb.CfnTargetGroup(this, 'Targets', {
      targetType: 'ip', protocol: 'HTTP', port: PORT, vpcId: theVpc,
      healthCheckPath: '/healthz', matcher: { httpCode: '200' }, healthCheckIntervalSeconds: 15, healthCheckTimeoutSeconds: 5, healthyThresholdCount: 2, unhealthyThresholdCount: 3,
      targetGroupAttributes: [{ key: 'deregistration_delay.timeout_seconds', value: '30' }],
    });
    const certificate = when(new acm.CfnCertificate(this, 'Certificate', {
      domainName: host, validationMethod: 'DNS',
      domainValidationOptions: ifNew(hasZone, [{ DomainName: host, HostedZoneId: zone.valueAsString }], noValue) as never,
    }), newCertificate);
    new elb.CfnListener(this, 'HttpListener', {
      loadBalancerArn: lb.ref, protocol: 'HTTP', port: 80,
      defaultActions: [{ type: 'redirect', redirectConfig: { protocol: 'HTTPS', port: '443', statusCode: 'HTTP_301' } }],
    });
    const https = new elb.CfnListener(this, 'HttpsListener', {
      loadBalancerArn: lb.ref, protocol: 'HTTPS', port: 443, sslPolicy: 'ELBSecurityPolicy-TLS13-1-2-2021-06',
      certificates: [{ certificateArn: ifNew(newCertificate, certificate.ref, certificateArn.valueAsString).toString() }],
      defaultActions: [{ type: 'fixed-response', fixedResponseConfig: { statusCode: '404', contentType: 'text/plain', messageBody: 'Not a host this konnect serves.' } }],
    });
    // Priority 2: a stack made before konnect had one host has its rule at 1, and an update makes
    // this rule before it removes that one, so the two never hold the same priority.
    const hostRule = new elb.CfnListenerRule(this, 'HostRule', {
      listenerArn: https.ref, priority: 2,
      conditions: [{ field: 'host-header', hostHeaderConfig: { values: [host] } }],
      actions: [{ type: 'forward', targetGroupArn: targets.ref }],
    });
    when(new route53.CfnRecordSet(this, 'KonnectRecord', {
      hostedZoneId: zone.valueAsString, name: host, type: 'A',
      aliasTarget: { dnsName: lb.attrDnsName, hostedZoneId: lb.attrCanonicalHostedZoneId, evaluateTargetHealth: false },
    }), hasZone);

    // ---- The service: one task; a deployment starts the new and drains the old once the new is healthy.
    const cluster = new ecs.CfnCluster(this, 'Cluster', {});
    const service = new ecs.CfnService(this, 'Service', {
      cluster: cluster.ref, taskDefinition: task.ref, launchType: 'FARGATE', desiredCount: 1, platformVersion: 'LATEST',
      deploymentConfiguration: { minimumHealthyPercent: 100, maximumPercent: 200, deploymentCircuitBreaker: { enable: true, rollback: true } },
      // Room for a release's migrations before the load balancer's checks count.
      healthCheckGracePeriodSeconds: 300,
      loadBalancers: [{ containerName: 'konnect', containerPort: PORT, targetGroupArn: targets.ref }],
      networkConfiguration: { awsvpcConfiguration: { subnets: taskSubnetIds, securityGroups: [taskSg.attrGroupId], assignPublicIp: ifNew(newVpc, 'ENABLED', taskPublicIp.valueAsString).toString() } },
      enableExecuteCommand: true, propagateTags: 'SERVICE',
    });
    service.addResourceDependency(hostRule);
    subnetsAtDefault(lb);
    subnetsAtDefault(service);

    // ---- Alarms: only with an AlarmEmail. Without one, no topic, alarm or metric filter is made.
    const topic = when(new sns.CfnTopic(this, 'Alarms', { displayName: 'konnect alarms' }), hasEmail);
    when(new sns.CfnSubscription(this, 'AlarmEmailSubscription', { topicArn: topic.ref, protocol: 'email', endpoint: alarmEmail.valueAsString }), hasEmail);
    const namespace = Fn.join('/', ['Konnect', Fn.ref('AWS::StackName')]);
    const alarm = (name: string, p: Omit<cloudwatch.CfnAlarmProps, 'alarmActions' | 'okActions'>) =>
      when(new cloudwatch.CfnAlarm(this, name, { ...p, alarmActions: [topic.ref], okActions: [topic.ref] }), hasEmail);
    // The server's JSON lines (P11, D68), counted by what they say.
    const fromLogs = (name: string, pattern: string, p: { threshold: number; periods: number; datapoints?: number; description: string }) => {
      const filter = when(new logs.CfnMetricFilter(this, `${name}Lines`, {
        logGroupName: logGroup.ref, filterPattern: pattern,
        metricTransformations: [{ metricNamespace: namespace, metricName: name, metricValue: '1', defaultValue: 0 }],
      }), hasEmail);
      alarm(name, {
        alarmDescription: p.description, namespace, metricName: name, statistic: 'Sum', period: 300,
        evaluationPeriods: p.periods, datapointsToAlarm: p.datapoints, threshold: p.threshold,
        comparisonOperator: 'GreaterThanOrEqualToThreshold', treatMissingData: 'notBreaching',
      }).addResourceDependency(filter);
    };
    fromLogs('ErrorLines', '{ $.level = "error" }', { threshold: 10, periods: 3, datapoints: 2, description: 'At least 10 error lines from konnect in 5 minutes, twice in 15 (5xx answers among them). In its logs: filter { $.level = "error" }.' });
    fromLogs('OutboxJobsDead', '{ $.event = "outbox_job_dead" }', { threshold: 1, periods: 1, description: 'A job in konnect\'s outbox failed for good. Its log line says which; retry it with konjir_admin_outbox once fixed.' });
    fromLogs('BreakGlassUses', '{ $.event = "break_glass_used" }', { threshold: 1, periods: 1, description: 'konnect\'s break-glass admin token was used. If no one you know did, rotate it in Secrets Manager and restart the service.' });
    fromLogs('AdminsGranted', '{ $.event = "admin_granted" }', { threshold: 1, periods: 1, description: 'Someone was made a konnect admin (the first, by InitialAdmin, included). Check it was meant.' });
    const lbDims = [{ name: 'LoadBalancer', value: lb.attrLoadBalancerFullName }];
    alarm('Unhealthy', {
      alarmDescription: 'konnect has had no healthy task behind its load balancer for 5 minutes. Its logs say why; the ECS service\'s events say whether tasks are failing to start.',
      namespace: 'AWS/ApplicationELB', metricName: 'HealthyHostCount', dimensions: [...lbDims, { name: 'TargetGroup', value: targets.attrTargetGroupFullName }],
      statistic: 'Minimum', period: 60, evaluationPeriods: 5, threshold: 1, comparisonOperator: 'LessThanThreshold', treatMissingData: 'breaching',
    });
    alarm('LoadBalancer5xx', {
      alarmDescription: 'The load balancer answered 5xx itself at least 20 times in 5 minutes: konnect\'s task down or not answering.',
      namespace: 'AWS/ApplicationELB', metricName: 'HTTPCode_ELB_5XX_Count', dimensions: lbDims,
      statistic: 'Sum', period: 300, evaluationPeriods: 1, threshold: 20, comparisonOperator: 'GreaterThanOrEqualToThreshold', treatMissingData: 'notBreaching',
    });
    alarm('LogFlood', {
      alarmDescription: 'Over 1 GiB of konnect\'s log lines in an hour, at $0.50 a GB. Find the line that repeats (Logs Insights: stats count(*) by message).',
      namespace: 'AWS/Logs', metricName: 'IncomingBytes', dimensions: [{ name: 'LogGroupName', value: logGroup.ref }],
      statistic: 'Sum', period: 3600, evaluationPeriods: 1, threshold: 1024 ** 3, comparisonOperator: 'GreaterThanThreshold', treatMissingData: 'notBreaching',
    });
    const dbDims = [{ name: 'DBInstanceIdentifier', value: db.ref }];
    alarm('DatabaseCpu', {
      alarmDescription: 'konnect\'s database has averaged over 80% CPU for 15 minutes. A db.t4g out of CPU credits is throttled: consider a bigger DbInstanceClass.',
      namespace: 'AWS/RDS', metricName: 'CPUUtilization', dimensions: dbDims,
      statistic: 'Average', period: 300, evaluationPeriods: 3, threshold: 80, comparisonOperator: 'GreaterThanThreshold', treatMissingData: 'missing',
    });
    alarm('DatabaseStorage', {
      alarmDescription: 'konnect\'s database has under 2 GiB free. Raise DbAllocatedStorage by updating the stack before writes fail.',
      namespace: 'AWS/RDS', metricName: 'FreeStorageSpace', dimensions: dbDims,
      statistic: 'Minimum', period: 300, evaluationPeriods: 1, threshold: 2 * 1024 ** 3, comparisonOperator: 'LessThanThreshold', treatMissingData: 'missing',
    });

    // ---- What the customer needs next
    const out = (name: string, value: string, description: string, c?: CfnCondition) => { const o = new CfnOutput(this, name, { value, description }); if (c) o.condition = c; return o; };
    out('KonnectUrl', Fn.join('', ['https://', host]), 'konnect: sign in here first, as InitialAdmin. The app installs from the browser.');
    out('GitHubCallbackUrl', Fn.join('', ['https://', host, '/oauth/callback/github']), 'Your GitHub OAuth app\'s authorization callback URL.');
    out('LoadBalancerDnsName', lb.attrDnsName, 'The load balancer\'s name, which the host points at.');
    out('DnsRecords', Fn.join('', [host, ' CNAME ', lb.attrDnsName, ' ; and the certificate\'s CNAME record, as the stack\'s events or ACM show them']),
      'The records to add at your DNS provider (no HostedZoneId was given).', new CfnCondition(this, 'NoZone', { expression: Fn.conditionEquals(zone.valueAsString, '') }));
    out('AdminTokenSecret', adminToken.ref, 'The break-glass admin token, in Secrets Manager.');
    out('DatabaseInstance', db.ref, 'The database\'s instance identifier, for its snapshots.');
    out('DatabaseSecret', dbSecret, 'The database\'s master credentials, managed and rotated by RDS.');
    out('LogGroup', logGroup.ref, 'konnect\'s logs.');
    out('ArtifactBucket', artifactBucketUsed, 'The S3 bucket konnect keeps artifacts in, under teams/.');
    // The validator reads the output's If without its condition (it reports it against the stack):
    // Artifacts is there whenever that branch is taken.
    Validations.of(this).acknowledge({ id: 'CloudFormation-Validate::W1001', reason: 'The ArtifactBucket output refers to Artifacts only when MakeArtifactBucket holds, the condition it is made under.' });
    out('ClusterName', cluster.ref, 'The ECS cluster, for `aws ecs execute-command`.');
    out('ServiceName', service.attrName, 'The ECS service.');
  }
}
