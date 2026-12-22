// konnect's stack (docs/plans/konnect-pwa-self-hosting.md, part 5, "The stack"), checked as
// CloudFormation will see it: CDK's assertions on the synthesized template, and AWS's offline
// validator (@aws/cloudformation-validate, the rules cfn-lint's successor runs) over all of it.
import { afterAll, expect, test } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CompositeEngine, TemplateContent } from '@aws/cloudformation-validate';
import { konnectApp, releaseVersion } from '../src/app.js';

const outdir = mkdtempSync(join(tmpdir(), 'konnect-cdk-test-'));
afterAll(() => rmSync(outdir, { recursive: true, force: true }));
const { app, stack } = konnectApp({ outdir });
const assembly = app.synth();
const template = Template.fromStack(stack);
const json = template.toJSON() as { Parameters: Record<string, { Default?: unknown; NoEcho?: boolean; AllowedValues?: string[] }>; Resources: Record<string, { Type: string; Condition?: string; Properties: Record<string, unknown>; DeletionPolicy?: string; UpdateReplacePolicy?: string }>; Conditions: Record<string, unknown>; Outputs: Record<string, unknown>; Rules?: Record<string, unknown> };
const ofType = (type: string) => Object.entries(json.Resources).filter(([, r]) => r.Type === type);
const one = (type: string) => { const all = ofType(type); expect(all.length).toBe(1); return all[0][1]; };
const container = () => (one('AWS::ECS::TaskDefinition').Properties.ContainerDefinitions as Record<string, unknown>[])[0];

test('it stands alone: no assets, no bootstrap rule or parameter, no bootstrap roles, no Lambda, no lookups, no CDK metadata; small enough to send inline', () => {
  const artifact = assembly.getStackByName('konnect');
  expect(artifact.assets).toStrictEqual([]);
  expect(assembly.artifacts.map((a) => a.constructor.name).filter((n) => n.includes('Asset'))).toStrictEqual([]);
  expect(artifact.assumeRoleArn).toBeUndefined();
  expect(artifact.cloudFormationExecutionRoleArn).toBeUndefined();
  expect(artifact.requiresBootstrapStackVersion).toBeUndefined();
  expect(artifact.stackTemplateAssetObjectUrl).toBeUndefined();
  expect(json.Parameters.BootstrapVersion).toBeUndefined();
  expect(Object.keys(json.Rules ?? {}).sort()).toStrictEqual(['ExistingVpcNamesSubnets']);
  expect(ofType('AWS::Lambda::Function')).toStrictEqual([]);
  expect(ofType('AWS::CDK::Metadata')).toStrictEqual([]);
  expect(ofType('Custom::AWSCDKCfnUtilsProviderEnumResource')).toStrictEqual([]);
  expect(Object.values(json.Resources).some((r) => r.Type.startsWith('Custom::'))).toBe(false);
  const text = JSON.stringify(json);
  expect(text).not.toMatch(/cdk-hnb659fds|aws:cdk:path|aws:asset/);
  // cdk deploy sends the body inline, as YAML, under 50 KiB; the YAML runs about 1.4 times the minified JSON.
  expect(text.length).toBeLessThan(36 * 1024);
  // Nothing in it is Konjir's account's but the image the form offers, which the customer may replace.
  expect(text).not.toMatch(/747533038441/);
  expect(json.Parameters.ImageUri.Default).toBe(`public.ecr.aws/m9v6l3f8/konnect:${releaseVersion()}`);
});

test('AWS\'s own validator finds nothing wrong, the acknowledged defaults aside', () => {
  const engine = new CompositeEngine();
  try {
    const report = engine.validateTemplate(new TemplateContent(JSON.stringify(json), 'konnect.template.json'));
    const found = report.diagnostics
      // The validator reads parameters at their defaults: the existing VPC's subnet lists empty
      // (used only with VpcId, which the rule ExistingVpcNamesSubnets holds to them). The stack
      // acknowledges it to CDK.
      // Information (tags that could be set, and the like) aside.
      .filter((d) => d.severity !== 'INFO')
      .filter((d) => !(d.ruleId === 'E1154' && /Subnets/.test(d.propertyPath ?? '')))
      // The ArtifactBucket output names the bucket made only under MakeArtifactBucket, the If's own
      // condition, which the validator doesn't follow in an output. The stack acknowledges it too.
      .filter((d) => !(d.ruleId === 'W1001' && d.entity?.logicalId === 'ArtifactBucket'))
      .map((d) => `${d.severity} ${d.ruleId} ${d.entity?.logicalId ?? ''} ${d.propertyPath ?? ''}: ${d.message}`);
    expect(found).toStrictEqual([]);
  } finally {
    engine.free();
  }
});

test('the form: the hosts, sign-in, alarms, sizes and network are parameters, the secret never echoed; each new-or-existing choice a condition', () => {
  expect(Object.keys(json.Parameters).sort()).toStrictEqual([
    'AlarmEmail', 'AllowedCidr', 'ArtifactBucketName', 'ArtifactKmsKeyArn', 'CertificateArn', 'CpuArchitecture', 'DatabaseSubnetIds', 'DbAllocatedStorage', 'DbBackupRetentionDays', 'DbInstanceClass', 'DbMultiAz',
    'DomainName', 'GitHubClientId', 'GitHubClientSecret', 'HostedZoneId', 'ImageUri', 'InitialAdmin', 'KonnectHost', 'LoadBalancerScheme', 'LoadBalancerSubnetIds',
    'LogRetentionDays', 'TaskCpu', 'TaskMemory', 'TaskPublicIp', 'TaskSubnetIds', 'VpcId',
  ]);
  expect(json.Parameters.GitHubClientSecret.NoEcho).toBe(true);
  expect(json.Parameters.LoadBalancerScheme).toMatchObject({ Default: 'internet-facing', AllowedValues: ['internet-facing', 'internal'] });
  expect(json.Parameters).toMatchObject({ TaskCpu: { Default: '512' }, TaskMemory: { Default: '1024' }, DbInstanceClass: { Default: 'db.t4g.micro' }, DbAllocatedStorage: { Default: 20 }, DbBackupRetentionDays: { Default: 7 }, LogRetentionDays: { Default: '30' }, DbMultiAz: { Default: 'false' }, CpuArchitecture: { Default: 'ARM64' } });
  for (const optional of ['KonnectHost', 'HostedZoneId', 'CertificateArn', 'InitialAdmin', 'AlarmEmail', 'VpcId', 'ArtifactBucketName', 'ArtifactKmsKeyArn']) expect([optional, json.Parameters[optional].Default]).toStrictEqual([optional, '']);
  expect(Object.keys(json.Conditions).sort()).toStrictEqual(['DefaultKonnectHost', 'HasAlarmEmail', 'HasArtifactKmsKey', 'HasZone', 'MakeArtifactBucket', 'NewCertificate', 'NewVpc', 'NoZone']);
  // The console groups them.
  const groups = (template.toJSON() as { Metadata: { 'AWS::CloudFormation::Interface': { ParameterGroups: { Parameters: string[] }[] } } }).Metadata['AWS::CloudFormation::Interface'].ParameterGroups;
  expect(groups.flatMap((g) => g.Parameters).sort()).toStrictEqual(Object.keys(json.Parameters).sort());
});

test('a new VPC: public subnets in two zones with an internet gateway and no NAT gateway, the database\'s with no way out; all of it only when no VPC is named', () => {
  for (const type of ['AWS::EC2::VPC', 'AWS::EC2::InternetGateway', 'AWS::EC2::VPCGatewayAttachment', 'AWS::EC2::RouteTable', 'AWS::EC2::Route', 'AWS::EC2::Subnet', 'AWS::EC2::SubnetRouteTableAssociation']) {
    for (const [id, r] of ofType(type)) expect([id, r.Condition]).toStrictEqual([id, 'NewVpc']);
  }
  expect(ofType('AWS::EC2::NatGateway')).toStrictEqual([]);
  expect(ofType('AWS::EC2::Subnet').length).toBe(4);
  // Only the public subnets have the route out.
  expect(ofType('AWS::EC2::SubnetRouteTableAssociation').map(([, r]) => r.Properties.SubnetId)).toStrictEqual([{ Ref: 'PublicSubnet1' }, { Ref: 'PublicSubnet2' }]);
  template.hasResourceProperties('AWS::EC2::Route', { DestinationCidrBlock: '0.0.0.0/0', GatewayId: { Ref: 'InternetGateway' } });
  // The load balancer and the task use the new subnets, or the customer's.
  template.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', { Subnets: { 'Fn::If': ['NewVpc', [{ Ref: 'PublicSubnet1' }, { Ref: 'PublicSubnet2' }], { Ref: 'LoadBalancerSubnetIds' }] } });
  template.hasResourceProperties('AWS::ECS::Service', { NetworkConfiguration: { AwsvpcConfiguration: {
    Subnets: { 'Fn::If': ['NewVpc', [{ Ref: 'PublicSubnet1' }, { Ref: 'PublicSubnet2' }], { Ref: 'TaskSubnetIds' }] },
    AssignPublicIp: { 'Fn::If': ['NewVpc', 'ENABLED', { Ref: 'TaskPublicIp' }] },
  } } });
  template.hasResourceProperties('AWS::RDS::DBSubnetGroup', { SubnetIds: { 'Fn::If': ['NewVpc', [{ Ref: 'DatabaseSubnet1' }, { Ref: 'DatabaseSubnet2' }], { Ref: 'DatabaseSubnetIds' }] } });
  // In a new VPC the load balancer, and so the service, waits for the way out, through a tag (DependsOn can't name a conditional resource).
  const tag = (one('AWS::ElasticLoadBalancingV2::LoadBalancer').Properties.Tags as { Key: string; Value: unknown }[]).find((t) => t.Key === 'konnect:network')!;
  for (const ref of ['InternetGatewayAttachment', 'PublicDefaultRoute', 'PublicSubnet1Routes', 'PublicSubnet2Routes']) expect(JSON.stringify(tag.Value)).toContain(`{"Ref":"${ref}"}`);
  // Only the new VPC's own resources depend on one another by name, under the same condition.
  expect(Object.values(json.Resources).some((r) => r.Condition !== 'NewVpc' && 'DependsOn' in r && JSON.stringify((r as { DependsOn: unknown }).DependsOn).match(/InternetGateway|PublicSubnet|PublicDefaultRoute/))).toBe(false);
});

test('reachable only as it should be: the load balancer from AllowedCidr on 443 and 80, the task from the load balancer alone, the database from the task alone', () => {
  template.hasResourceProperties('AWS::EC2::SecurityGroup', {
    GroupDescription: Match.stringLikeRegexp('load balancer'),
    SecurityGroupIngress: [
      { IpProtocol: 'tcp', FromPort: 443, ToPort: 443, CidrIp: { Ref: 'AllowedCidr' }, Description: 'HTTPS' },
      { IpProtocol: 'tcp', FromPort: 80, ToPort: 80, CidrIp: { Ref: 'AllowedCidr' }, Description: Match.anyValue() },
    ],
  });
  const ingress = ofType('AWS::EC2::SecurityGroupIngress').map(([, r]) => r.Properties);
  expect(ingress).toStrictEqual([
    expect.objectContaining({ GroupId: { 'Fn::GetAtt': ['TaskSecurityGroup', 'GroupId'] }, FromPort: 7420, ToPort: 7420, SourceSecurityGroupId: { 'Fn::GetAtt': ['LoadBalancerSecurityGroup', 'GroupId'] } }),
    expect.objectContaining({ GroupId: { 'Fn::GetAtt': ['DatabaseSecurityGroup', 'GroupId'] }, FromPort: 5432, ToPort: 5432, SourceSecurityGroupId: { 'Fn::GetAtt': ['TaskSecurityGroup', 'GroupId'] } }),
  ]);
  // No security group takes anything from anywhere else.
  for (const [id, sg] of ofType('AWS::EC2::SecurityGroup')) if (id !== 'LoadBalancerSecurityGroup') expect([id, sg.Properties.SecurityGroupIngress]).toStrictEqual([id, undefined]);
  // The load balancer reaches only the task; the database nothing.
  expect(ofType('AWS::EC2::SecurityGroupEgress').map(([, r]) => r.Properties)).toStrictEqual([
    expect.objectContaining({ GroupId: { 'Fn::GetAtt': ['LoadBalancerSecurityGroup', 'GroupId'] }, FromPort: 7420, DestinationSecurityGroupId: { 'Fn::GetAtt': ['TaskSecurityGroup', 'GroupId'] } }),
  ]);
  expect(json.Resources.DatabaseSecurityGroup.Properties.SecurityGroupEgress).toStrictEqual([expect.objectContaining({ CidrIp: '255.255.255.255/32' })]);
});

test('the database: PostgreSQL 18, encrypted, deletion protection, backups, the master password managed by RDS, a snapshot on delete and replace, private', () => {
  const db = one('AWS::RDS::DBInstance');
  expect(db.Properties).toMatchObject({
    Engine: 'postgres', EngineVersion: '18', StorageEncrypted: true, DeletionProtection: true, PubliclyAccessible: false,
    ManageMasterUserPassword: true, MasterUsername: 'kolab', DBName: 'kolab', StorageType: 'gp3',
    BackupRetentionPeriod: { Ref: 'DbBackupRetentionDays' }, MultiAZ: { Ref: 'DbMultiAz' }, DBInstanceClass: { Ref: 'DbInstanceClass' }, AllocatedStorage: { Ref: 'DbAllocatedStorage' },
    VPCSecurityGroups: [{ 'Fn::GetAtt': ['DatabaseSecurityGroup', 'GroupId'] }],
  });
  expect(db.Properties.MasterUserPassword).toBeUndefined();
  expect([db.DeletionPolicy, db.UpdateReplacePolicy]).toStrictEqual(['Snapshot', 'Snapshot']);
  // The name and master user are the ones the first stacks were made with: changing either would
  // replace the instance with an empty one on an update. The task names the same database.
  expect((container() as { Environment: { Name: string; Value: unknown }[] }).Environment.find((e) => e.Name === 'KONJIR_DATABASE_NAME')?.Value).toBe(db.Properties.DBName);
});

test('an update keeps what holds data: the database, its subnets, the logs, the secrets and the DNS record keep their logical ids', () => {
  for (const [id, type] of [['Database', 'AWS::RDS::DBInstance'], ['DatabaseSubnets', 'AWS::RDS::DBSubnetGroup'], ['Logs', 'AWS::Logs::LogGroup'],
    ['GitHubClientSecretValue', 'AWS::SecretsManager::Secret'], ['AdminToken', 'AWS::SecretsManager::Secret'], ['KonnectRecord', 'AWS::Route53::RecordSet'],
    ['Artifacts', 'AWS::S3::Bucket']]) {
    expect([id, json.Resources[id]?.Type]).toStrictEqual([id, type]);
  }
});

test('the task: the image on Fargate, its settings KONJIR_* variables, its secrets from Secrets Manager, the database over verified TLS, logs to CloudWatch, a health check', () => {
  template.hasResourceProperties('AWS::ECS::TaskDefinition', {
    RequiresCompatibilities: ['FARGATE'], NetworkMode: 'awsvpc', Cpu: { Ref: 'TaskCpu' }, Memory: { Ref: 'TaskMemory' },
    RuntimePlatform: { CpuArchitecture: { Ref: 'CpuArchitecture' }, OperatingSystemFamily: 'LINUX' },
  });
  const c = container() as { Image: unknown; PortMappings: unknown; Environment: { Name: string; Value: unknown }[]; Secrets: { Name: string; ValueFrom: unknown }[]; LogConfiguration: { LogDriver: string; Options: Record<string, unknown> }; HealthCheck: { Command: string[] } };
  expect(c.Image).toStrictEqual({ Ref: 'ImageUri' });
  expect(c.PortMappings).toStrictEqual([{ ContainerPort: 7420, Protocol: 'tcp' }]);
  const env = Object.fromEntries(c.Environment.map((e) => [e.Name, e.Value]));
  expect(Object.keys(env).every((k) => k.startsWith('KONJIR_'))).toBe(true);
  expect(env).toMatchObject({
    KONJIR_PUBLIC_HOST: { 'Fn::If': ['DefaultKonnectHost', { 'Fn::Join': ['.', ['konnect', { Ref: 'DomainName' }]] }, { Ref: 'KonnectHost' }] },
    KONJIR_TRUST_PROXY: 'on', KONJIR_INITIAL_ADMIN: { Ref: 'InitialAdmin' }, KONJIR_GITHUB_CLIENT_ID: { Ref: 'GitHubClientId' },
    KONJIR_DATABASE_HOST: { 'Fn::GetAtt': ['Database', 'Endpoint.Address'] }, KONJIR_DATABASE_SSLMODE: 'verify-full', KONJIR_DATABASE_SSLROOTCERT: '/etc/ssl/certs/rds-global-bundle.pem',
  });
  // One host: the server's, konnect's.
  expect(env.KONJIR_KONNECT_HOST).toBeUndefined();
  // No secret is a plain variable: the one named so is where the database's is kept, its ARN.
  expect(Object.keys(env).filter((k) => /SECRET|TOKEN|PASSWORD/.test(k))).toStrictEqual(['KONJIR_DATABASE_SECRET']);
  const dbSecret = { 'Fn::GetAtt': ['Database', 'MasterUserSecret.SecretArn'] };
  // The database's secret, by name, which the task reads again as RDS rotates it, and its role may read that one alone.
  expect(env.KONJIR_DATABASE_SECRET).toStrictEqual(dbSecret);
  template.hasResourceProperties('AWS::IAM::Role', { Policies: Match.arrayWith([{ PolicyName: 'database-password', PolicyDocument: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'secretsmanager:GetSecretValue', Resource: dbSecret }] } }]) });
  expect(Object.fromEntries(c.Secrets.map((s) => [s.Name, s.ValueFrom]))).toStrictEqual({
    KONJIR_DATABASE_USER: { 'Fn::Join': ['', [dbSecret, ':username::']] }, KONJIR_DATABASE_PASSWORD: { 'Fn::Join': ['', [dbSecret, ':password::']] },
    KONJIR_GITHUB_CLIENT_SECRET: { Ref: 'GitHubClientSecretValue' }, KONJIR_ADMIN_TOKEN: { Ref: 'AdminToken' },
  });
  expect(c.LogConfiguration).toMatchObject({ LogDriver: 'awslogs', Options: { 'awslogs-group': { Ref: 'Logs' } } });
  expect(c.HealthCheck.Command.join(' ')).toContain('/healthz');
  // The execution role reads exactly those secrets; the task's own role ECS Exec's channel (and the artifacts' bucket, below).
  template.hasResourceProperties('AWS::IAM::Role', { Policies: [{ PolicyName: 'secrets', PolicyDocument: { Statement: [{ Action: 'secretsmanager:GetSecretValue', Resource: [{ Ref: 'GitHubClientSecretValue' }, { Ref: 'AdminToken' }, dbSecret] }] } }] });
  template.hasResourceProperties('AWS::IAM::Role', { Policies: Match.arrayWith([Match.objectLike({ PolicyName: 'ecs-exec', PolicyDocument: { Statement: [{ Action: Match.arrayWith(['ssmmessages:OpenDataChannel']) }] } })]) });
  template.hasResourceProperties('AWS::SecretsManager::Secret', { GenerateSecretString: { PasswordLength: 48, ExcludePunctuation: true } });
  template.hasResourceProperties('AWS::SecretsManager::Secret', { SecretString: { Ref: 'GitHubClientSecret' } });
});

test('one task, and a deployment starts the new before it drains the old, so an update has no gap; a release that never turns healthy is rolled back', () => {
  template.hasResourceProperties('AWS::ECS::Service', {
    DesiredCount: 1, LaunchType: 'FARGATE',
    DeploymentConfiguration: { MinimumHealthyPercent: 100, MaximumPercent: 200, DeploymentCircuitBreaker: { Enable: true, Rollback: true } },
    LoadBalancers: [{ ContainerName: 'konnect', ContainerPort: 7420, TargetGroupArn: { Ref: 'Targets' } }],
    EnableExecuteCommand: true,
  });
  expect((json.Resources.Service as { DependsOn?: string[] }).DependsOn).toStrictEqual(['HostRule']);
});

test('in front: one certificate for the one host, HTTPS only with HTTP redirected, an hour\'s idle timeout, /healthz checked, only that host forwarded, internet-facing or internal', () => {
  template.hasResourceProperties('AWS::ElasticLoadBalancingV2::LoadBalancer', {
    Type: 'application', Scheme: { Ref: 'LoadBalancerScheme' },
    LoadBalancerAttributes: Match.arrayWith([{ Key: 'idle_timeout.timeout_seconds', Value: '3600' }, { Key: 'routing.http.drop_invalid_header_fields.enabled', Value: 'true' }]),
  });
  const host = { 'Fn::If': ['DefaultKonnectHost', { 'Fn::Join': ['.', ['konnect', { Ref: 'DomainName' }]] }, { Ref: 'KonnectHost' }] };
  const cert = one('AWS::CertificateManager::Certificate');
  expect(cert.Condition).toBe('NewCertificate');
  expect(cert.Properties).toMatchObject({ DomainName: host, ValidationMethod: 'DNS' });
  expect(cert.Properties.SubjectAlternativeNames).toBeUndefined();
  expect(cert.Properties.DomainValidationOptions).toStrictEqual({ 'Fn::If': ['HasZone', [{ DomainName: host, HostedZoneId: { Ref: 'HostedZoneId' } }], { Ref: 'AWS::NoValue' }] });
  template.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', { Port: 80, Protocol: 'HTTP', DefaultActions: [{ Type: 'redirect', RedirectConfig: { Protocol: 'HTTPS', Port: '443', StatusCode: 'HTTP_301' } }] });
  template.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', {
    Port: 443, Protocol: 'HTTPS', SslPolicy: Match.stringLikeRegexp('^ELBSecurityPolicy-TLS13'),
    Certificates: [{ CertificateArn: { 'Fn::If': ['NewCertificate', { Ref: 'Certificate' }, { Ref: 'CertificateArn' }] } }],
    DefaultActions: [{ Type: 'fixed-response', FixedResponseConfig: Match.objectLike({ StatusCode: '404' }) }],
  });
  expect(ofType('AWS::ElasticLoadBalancingV2::Listener').length).toBe(2);
  // Priority 2, not 1: an older stack's rule held 1 until an update removes it.
  template.hasResourceProperties('AWS::ElasticLoadBalancingV2::ListenerRule', {
    Priority: 2,
    Conditions: [{ Field: 'host-header', HostHeaderConfig: { Values: [host] } }],
    Actions: [{ Type: 'forward', TargetGroupArn: { Ref: 'Targets' } }],
  });
  template.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', { TargetType: 'ip', Port: 7420, Protocol: 'HTTP', HealthCheckPath: '/healthz', Matcher: { HttpCode: '200' } });
});

test('a hosted zone given: the host is an alias of the load balancer in it; without one, the outputs say what to add', () => {
  const records = ofType('AWS::Route53::RecordSet');
  expect(records.map(([id, r]) => [id, r.Condition, r.Properties.Type])).toStrictEqual([['KonnectRecord', 'HasZone', 'A']]);
  for (const [, r] of records) expect(r.Properties.AliasTarget).toMatchObject({ DNSName: { 'Fn::GetAtt': ['LoadBalancer', 'DNSName'] }, HostedZoneId: { 'Fn::GetAtt': ['LoadBalancer', 'CanonicalHostedZoneID'] } });
  template.hasOutput('DnsRecords', { Condition: 'NoZone' });
  template.hasOutput('GitHubCallbackUrl', { Value: { 'Fn::Join': ['', ['https://', { 'Fn::If': ['DefaultKonnectHost', { 'Fn::Join': ['.', ['konnect', { Ref: 'DomainName' }]] }, { Ref: 'KonnectHost' }] }, '/oauth/callback/github']] } });
  template.hasOutput('KonnectUrl', { Value: { 'Fn::Join': ['', ['https://', Match.anyValue()]] } });
  for (const o of ['KonnectUrl', 'ArtifactBucket', 'LoadBalancerDnsName', 'AdminTokenSecret', 'DatabaseInstance', 'DatabaseSecret', 'LogGroup', 'ClusterName', 'ServiceName']) template.hasOutput(o, {});
});

test('alarms for what production watches, to an SNS topic emailing the address given; none of them without one', () => {
  for (const type of ['AWS::SNS::Topic', 'AWS::SNS::Subscription', 'AWS::CloudWatch::Alarm', 'AWS::Logs::MetricFilter']) {
    for (const [id, r] of ofType(type)) expect([id, r.Condition]).toStrictEqual([id, 'HasAlarmEmail']);
  }
  template.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'email', Endpoint: { Ref: 'AlarmEmail' } });
  expect(one('AWS::SNS::Subscription').Condition).toBe('HasAlarmEmail');
  const alarms = Object.fromEntries(ofType('AWS::CloudWatch::Alarm').map(([id, r]) => [id, r.Properties]));
  expect(Object.keys(alarms).sort()).toStrictEqual(['AdminsGranted', 'BreakGlassUses', 'DatabaseCpu', 'DatabaseStorage', 'ErrorLines', 'LoadBalancer5xx', 'LogFlood', 'OutboxJobsDead', 'Unhealthy']);
  for (const [id, a] of Object.entries(alarms)) expect([id, a.AlarmActions, a.OKActions]).toStrictEqual([id, [{ Ref: 'Alarms' }], [{ Ref: 'Alarms' }]]);
  // The server's JSON log lines, as production's metric filters read them.
  const filters = Object.fromEntries(ofType('AWS::Logs::MetricFilter').map(([, r]) => [(r.Properties.MetricTransformations as { MetricName: string }[])[0].MetricName, r.Properties.FilterPattern]));
  expect(filters).toStrictEqual({
    ErrorLines: '{ $.level = "error" }', OutboxJobsDead: '{ $.event = "outbox_job_dead" }',
    BreakGlassUses: '{ $.event = "break_glass_used" }', AdminsGranted: '{ $.event = "admin_granted" }',
  });
  expect(alarms.Unhealthy).toMatchObject({ Namespace: 'AWS/ApplicationELB', MetricName: 'HealthyHostCount', ComparisonOperator: 'LessThanThreshold', Threshold: 1, TreatMissingData: 'breaching' });
  expect(alarms.DatabaseCpu).toMatchObject({ Namespace: 'AWS/RDS', MetricName: 'CPUUtilization', Threshold: 80 });
  expect(alarms.DatabaseStorage).toMatchObject({ Namespace: 'AWS/RDS', MetricName: 'FreeStorageSpace', Threshold: 2 * 1024 ** 3 });
  template.hasResource('AWS::Logs::LogGroup', { DeletionPolicy: 'Retain', Properties: { RetentionInDays: { Ref: 'LogRetentionDays' } } });
});

test('the image the form offers can be another, and the stack named otherwise', () => {
  const dir = mkdtempSync(join(tmpdir(), 'konnect-cdk-test-'));
  try {
    const other = konnectApp({ outdir: dir, image: '123456789012.dkr.ecr.us-east-1.amazonaws.com/konnect:abc', stackName: 'konnect-test' });
    const t = Template.fromStack(other.stack).toJSON() as typeof json;
    expect(t.Parameters.ImageUri.Default).toBe('123456789012.dkr.ecr.us-east-1.amazonaws.com/konnect:abc');
    expect(other.stack.stackName).toBe('konnect-test');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('security group rules\' descriptions use only the characters EC2 takes (found creating the first stack: no validator checks them)', () => {
  const ec2 = /^[a-zA-Z0-9. _\-:/()#,@[\]+=&;{}!$*]{0,255}$/;
  const bad: string[] = [];
  for (const [id, r] of Object.entries(template.toJSON().Resources as Record<string, { Type: string; Properties?: Record<string, unknown> }>)) {
    if (!r.Type.startsWith('AWS::EC2::SecurityGroup')) continue;
    const rules = [r.Properties ?? {}, ...((r.Properties?.SecurityGroupIngress as object[]) ?? []), ...((r.Properties?.SecurityGroupEgress as object[]) ?? [])];
    for (const rule of rules as Record<string, unknown>[]) {
      if (typeof rule.Description === 'string' && !ec2.test(rule.Description)) bad.push(`${id}: ${rule.Description}`);
    }
  }
  expect(bad).toEqual([]);
});

test('artifacts: a bucket made only when none is named, private, TLS only, encrypted, kept when the stack goes; the task reaches teams/ alone, and the KMS key only when one is given', () => {
  // Both branches: the bucket the stack makes, or the one named.
  expect(json.Conditions.MakeArtifactBucket).toStrictEqual({ 'Fn::Equals': [{ Ref: 'ArtifactBucketName' }, ''] });
  expect(json.Conditions.HasArtifactKmsKey).toStrictEqual({ 'Fn::Not': [{ 'Fn::Equals': [{ Ref: 'ArtifactKmsKeyArn' }, ''] }] });
  const bucket = template.toJSON().Resources.Artifacts as typeof json.Resources[string];
  expect(bucket).toMatchObject({ Type: 'AWS::S3::Bucket', Condition: 'MakeArtifactBucket', DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' });
  expect(bucket.Properties).toMatchObject({
    PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
    OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
    BucketEncryption: { ServerSideEncryptionConfiguration: [{
      ServerSideEncryptionByDefault: { 'Fn::If': ['HasArtifactKmsKey', { SSEAlgorithm: 'aws:kms', KMSMasterKeyID: { Ref: 'ArtifactKmsKeyArn' } }, { SSEAlgorithm: 'AES256' }] },
      BucketKeyEnabled: { 'Fn::If': ['HasArtifactKmsKey', true, { Ref: 'AWS::NoValue' }] },
    }] },
    LifecycleConfiguration: { Rules: [{ Status: 'Enabled', AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 } }] },
  });
  // konnect keeps its own versions.
  expect(bucket.Properties.VersioningConfiguration).toBeUndefined();
  const policy = one('AWS::S3::BucketPolicy');
  expect(policy.Condition).toBe('MakeArtifactBucket');
  expect(policy.Properties.PolicyDocument).toMatchObject({ Statement: [{ Effect: 'Deny', Principal: '*', Action: 's3:*', Condition: { Bool: { 'aws:SecureTransport': 'false' } } }] });
  // The name used: the bucket made, or the one named; the task and the output both have it.
  const used = { 'Fn::If': ['MakeArtifactBucket', { Ref: 'Artifacts' }, { Ref: 'ArtifactBucketName' }] };
  const env = Object.fromEntries((container() as { Environment: { Name: string; Value: unknown }[] }).Environment.map((e) => [e.Name, e.Value]));
  expect(env.KONJIR_ARTIFACT_BUCKET).toStrictEqual(used);
  template.hasOutput('ArtifactBucket', { Value: used });
  // The task's role: objects under teams/ alone, and a listing only of that prefix.
  const arn = (suffix: string) => ({ 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':s3:::', used, suffix]] });
  const role = json.Resources.TaskRole.Properties.Policies as { PolicyName: string; PolicyDocument: { Statement: unknown[] } }[];
  const statements = role.find((p) => p.PolicyName === 'artifacts')!.PolicyDocument.Statement;
  expect(statements).toStrictEqual([
    { Effect: 'Allow', Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], Resource: arn('/teams/*') },
    { Effect: 'Allow', Action: 's3:ListBucket', Resource: arn(''), Condition: { StringLike: { 's3:prefix': 'teams/*' } } },
    { 'Fn::If': ['HasArtifactKmsKey', {
      Effect: 'Allow', Action: ['kms:Decrypt', 'kms:GenerateDataKey'], Resource: { Ref: 'ArtifactKmsKeyArn' },
      Condition: { StringEquals: { 'kms:ViaService': { 'Fn::Sub': 's3.${AWS::Region}.amazonaws.com' } } },
    }, { Ref: 'AWS::NoValue' }] },
  ]);
  // Nothing else in the stack reaches S3 or KMS.
  expect(JSON.stringify(json.Resources.ExecutionRole)).not.toMatch(/s3:|kms:/);
});
