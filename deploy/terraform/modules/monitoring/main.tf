# Failures noticed before users report them (P11, D68; W2.19): the server's logs in CloudWatch Logs,
# and alarms that email the operator through SNS.
#
# - Logs: the log group /konjir/<name>, kept 30 days. The release's deploy/release/observe.sh
#   installs the CloudWatch agent on the instance and ships the journal of konjir.service and
#   caddy.service into it, as the streams `konjir` and `caddy`, through its journal copy
#   (deploy/release/journal-copy.py): every line masked and at most 16 KiB; the server's and Caddy's JSON
#   lines with the journal's _SYSTEMD_UNIT added; systemd's own lines about each unit as JSON with
#   the journal's _PID 1 and UNIT; and a heartbeat from each copy every 5 minutes. Nothing here
#   touches the boot script, so nothing replaces the instance.
# - Alarms: /healthz (a Route 53 health check), the server or Caddy exiting, a dead outbox job, a spike
#   in the server's error lines, any use of the break-glass admin token, a person made a Konjir admin
#   (W2.22), no fresh heartbeat from a journal copy for 30 minutes, a flood of log lines (cost),
#   the instance's root disk filling, and RDS CPU and free storage. Each emails the SNS topic when
#   it fires and when it recovers. README, "Logs and alarms", says what each means and what to do.

variable "name" { type = string }
variable "domain_name" { type = string }
variable "db_instance_identifier" { type = string }

variable "alarm_email" {
  description = "The operator's email address. Empty: the topic has no subscriber, and alarms email no one."
  type        = string
  default     = ""
}

variable "log_retention_days" {
  type    = number
  default = 30
}

variable "server_error_threshold" {
  description = "The server's error-level lines in 5 minutes that count as a spike, in 2 of 3 such periods."
  type        = number
  default     = 10
}

variable "log_flood_gib_per_hour" {
  description = "GiB ingested into the log group in an hour above which the flood alarm fires: at $0.50 a GB, a flood costs money before it fills anything."
  type        = number
  default     = 1
}

variable "disk_used_percent" {
  description = "The instance's root disk use, in percent, above which the disk alarm fires."
  type        = number
  default     = 80
}

variable "db_cpu_percent" {
  type    = number
  default = 80
}

variable "db_free_storage_gib" {
  type    = number
  default = 2
}

data "aws_region" "current" {}

locals {
  log_group = "/konjir/${var.name}"
  # The agent's metrics and the log metric filters' share one namespace, the only one the
  # instance role may write to (modules/iam).
  namespace = "Konjir/${var.name}"
  topic     = [aws_sns_topic.alarms.arn]
}

# ---- Logs

resource "aws_cloudwatch_log_group" "konnect" {
  #checkov:skip=CKV_AWS_158:Logs are masked of tokens at the source; a customer-managed key is a production step
  #checkov:skip=CKV_AWS_338:30 days is enough for a test server (D68)
  name              = local.log_group
  retention_in_days = var.log_retention_days
}

# ---- Where alarms go

resource "aws_sns_topic" "alarms" {
  #checkov:skip=CKV_AWS_26:Alarm notices carry no secrets; an encrypted topic needs a key policy CloudWatch can use, a production step
  name = "${var.name}-alarms"
}

# Email subscriptions wait for the address to confirm: AWS sends a link, which Lee follows once.
resource "aws_sns_topic_subscription" "email" {
  count     = var.alarm_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

# ---- /healthz, from outside: a Route 53 health check (cheaper than a Synthetics canary)

resource "aws_route53_health_check" "healthz" {
  fqdn              = var.domain_name
  port              = 443
  type              = "HTTPS"
  resource_path     = "/healthz"
  enable_sni        = true
  request_interval  = 30
  failure_threshold = 3
  # Three regions, the fewest Route 53 allows, so the checkers add as few requests as they can.
  regions = ["us-east-1", "us-west-2", "eu-west-1"]
  tags    = { Name = "${var.name}-healthz" }
}

resource "aws_cloudwatch_metric_alarm" "healthz" {
  alarm_name        = "${var.name}-healthz-failing"
  alarm_description = "https://${var.domain_name}/healthz has failed for 2 minutes: konnect's server is down, or can't reach its database, or Caddy or DNS is broken. Run deploy/konjir-ops.sh status, then logs; see README, Logs and alarms."
  namespace         = "AWS/Route53"
  metric_name       = "HealthCheckStatus"
  dimensions        = { HealthCheckId = aws_route53_health_check.healthz.id }
  statistic         = "Minimum"
  period            = 60
  # Route 53 already waits for 3 failed checks, 30 s apart, before it reports a failure.
  evaluation_periods  = 2
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  # No status at all is as bad as a failing one.
  treat_missing_data = "breaching"
  alarm_actions      = local.topic
  ok_actions         = local.topic

  lifecycle {
    precondition {
      condition     = data.aws_region.current.region == "us-east-1"
      error_message = "Route 53 health check metrics are only in us-east-1; the healthz alarm needs a us-east-1 provider in any other region."
    }
  }
}

# ---- From the logs

# systemd logs "<unit>: Main process exited, code=…, status=…" only when a service's process ends
# with a failure (a crash, a kill, a failed start); a stop or restart for a deploy exits cleanly and
# logs nothing like it. The server restarts itself 3 s later (Restart=always), so this is the alarm for
# a service that is restarting, and /healthz's is the one for a service that stays down.
#
# The journal copy (deploy/release/journal-copy.py) writes systemd's own lines as JSON with the
# journal's trusted _PID 1 and UNIT, and strips those fields from every service's line, so only
# systemd can match: not a server line that quotes the words.
resource "aws_cloudwatch_log_metric_filter" "service_exits" {
  for_each       = toset(["konjir", "caddy"])
  name           = "${var.name}-${each.key}-exited"
  log_group_name = aws_cloudwatch_log_group.konnect.name
  pattern        = "{ $._PID = \"1\" && $.UNIT = \"${each.key}.service\" && $.message = \"${each.key}.service: Main process exited*\" }"
  metric_transformation {
    name      = "ServiceExits"
    namespace = local.namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "service_exits" {
  alarm_name          = "${var.name}-service-exited"
  alarm_description   = "konnect's server (konjir.service) or Caddy exited with a failure and systemd is restarting it. Read why with deploy/konjir-ops.sh logs, or CloudWatch Logs ${local.log_group} (streams konjir and caddy); see README, Logs and alarms."
  namespace           = local.namespace
  metric_name         = "ServiceExits"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.topic
  ok_actions          = local.topic
  depends_on          = [aws_cloudwatch_log_metric_filter.service_exits]
}

# The server logs one line, at error level, with "event":"outbox_job_dead", when an outbox job dies
# after its tenth failed attempt (libs/engine). The outbox carries konnect's push jobs only.
# _SYSTEMD_UNIT is the journal's own, added by the journal copy: only the server's lines carry
# konjir.service.
resource "aws_cloudwatch_log_metric_filter" "outbox_dead" {
  name           = "${var.name}-outbox-job-dead"
  log_group_name = aws_cloudwatch_log_group.konnect.name
  pattern        = "{ $.event = \"outbox_job_dead\" && $._SYSTEMD_UNIT = \"konjir.service\" }"
  metric_transformation {
    name      = "OutboxJobsDead"
    namespace = local.namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "outbox_dead" {
  alarm_name          = "${var.name}-outbox-job-dead"
  alarm_description   = "An outbox job died after 10 failed attempts: a push notification konnect didn't deliver. List them with konnect admin outbox state=dead, read last_error, fix the cause (a push service's credentials or answer), then konnect admin outbox retry=<id>; see README, Logs and alarms."
  namespace           = local.namespace
  metric_name         = "OutboxJobsDead"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.topic
  ok_actions          = local.topic
  depends_on          = [aws_cloudwatch_log_metric_filter.outbox_dead]
}

# Admins are people who sign in (W2.22, D69): the static admin token is only a break-glass, and
# the server logs one warn line, "event":"break_glass_used", for each request made with it
# (apps/server, KonjirAuth). Any use emails, so a day-to-day use, or a leaked token, is seen.
resource "aws_cloudwatch_log_metric_filter" "break_glass" {
  name           = "${var.name}-break-glass-used"
  log_group_name = aws_cloudwatch_log_group.konnect.name
  pattern        = "{ $.event = \"break_glass_used\" && $._SYSTEMD_UNIT = \"konjir.service\" }"
  metric_transformation {
    name      = "BreakGlassUses"
    namespace = local.namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "break_glass" {
  alarm_name          = "${var.name}-break-glass-used"
  alarm_description   = "The break-glass admin token was used. Admins run admin verbs from their own sign-in; the token is for bootstrapping and emergencies. If that wasn't you, rotate it now: deploy/konjir-ops.sh rotate-admin-token, then read konnect admin audit for break_glass.used; see README, Konjir's admins."
  namespace           = local.namespace
  metric_name         = "BreakGlassUses"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.topic
  ok_actions          = local.topic
  depends_on          = [aws_cloudwatch_log_metric_filter.break_glass]
}

# A person made a Konjir admin (W2.22). It is rare and lasts beyond the moment, since a new admin
# stays one, and every session they sign in to runs the admin verbs (D111), so it emails every time.
# The server logs a warn line for it, "event":"admin_granted" (libs/engine, makeAdmin).
# A test of the server's admins checks that the event this filter matches is logged.
resource "aws_cloudwatch_log_metric_filter" "admin_granted" {
  name           = "${var.name}-admin-granted"
  log_group_name = aws_cloudwatch_log_group.konnect.name
  pattern        = "{ $.event = \"admin_granted\" && $._SYSTEMD_UNIT = \"konjir.service\" }"
  metric_transformation {
    name      = "AdminsGranted"
    namespace = local.namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "admin_granted" {
  alarm_name          = "${var.name}-admin-granted"
  alarm_description   = "A person was made a Konjir admin. If you didn't expect it, read konnect admin audit for admin.granted (who, and by whom), remove them with konnect admin remove_admin actor=<person>, and check what they did; see README, Konjir's admins."
  namespace           = local.namespace
  metric_name         = "AdminsGranted"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.topic
  ok_actions          = local.topic
  depends_on          = [aws_cloudwatch_log_metric_filter.admin_granted]
}

# The server's own error-level lines (each 5xx answer is one, event http_5xx), not Caddy's: while a
# deploy restarts it, Caddy logs an error for every request it can't pass on and every stream that's
# cut, and a server that is down is healthz-failing's and service-exited's to report. Lines that
# aren't JSON never match. It takes 2 of 3 periods over the threshold, so a burst in one 5 minutes
# (a deploy, a brief database blip) doesn't fire it.
resource "aws_cloudwatch_log_metric_filter" "errors" {
  name           = "${var.name}-error-lines"
  log_group_name = aws_cloudwatch_log_group.konnect.name
  pattern        = "{ $.level = \"error\" && $._SYSTEMD_UNIT = \"konjir.service\" }"
  metric_transformation {
    name      = "ErrorLines"
    namespace = local.namespace
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "errors" {
  alarm_name          = "${var.name}-server-errors"
  alarm_description   = "At least ${var.server_error_threshold} error-level lines from konnect's server in 5 minutes, twice in 15 minutes (5xx answers among them). In CloudWatch Logs ${local.log_group}, stream konjir, filter { $.level = \"error\" } to see which; see README, Logs and alarms."
  namespace           = local.namespace
  metric_name         = "ErrorLines"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 3
  datapoints_to_alarm = 2
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = var.server_error_threshold
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.topic
  ok_actions          = local.topic
  depends_on          = [aws_cloudwatch_log_metric_filter.errors]
}

# ---- The shipping itself, and the instance

# Each journal copy writes a probe into its unit's journal every 5 minutes, reads it back through
# journalctl, and writes a heartbeat line with how long ago it last read a journal line
# (journal_age_s). A fresh heartbeat (under 15 minutes) proves the whole path: journald,
# journalctl, the copy, the agent and the log group. Each filter emits 0 for every other line the
# group receives (default_value), so a copy that goes quiet or stale while the other still ships
# reads as 0, not as missing; and nothing at all, from both, is missing data, which breaches.
resource "aws_cloudwatch_log_metric_filter" "heartbeats" {
  for_each       = toset(["konjir", "caddy"])
  name           = "${var.name}-${each.key}-heartbeat"
  log_group_name = aws_cloudwatch_log_group.konnect.name
  pattern        = "{ $.event = \"heartbeat\" && $.unit = \"${each.key}.service\" && $.journal_age_s < 900 }"
  metric_transformation {
    name          = "FreshHeartbeats-${each.key}"
    namespace     = local.namespace
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "no_logs" {
  alarm_name          = "${var.name}-no-logs"
  alarm_description   = "No fresh heartbeat from the journal copy of konjir.service or caddy.service for 30 minutes: the copy, journalctl, the CloudWatch agent or observe.sh has stopped, so the log alarms are blind. In a shell: systemctl status konjir-journal@konjir konjir-journal@caddy amazon-cloudwatch-agent, and journalctl -t konjir-observe for an observe_failed line; see README, Logs and alarms."
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  evaluation_periods  = 3
  # No data at all is what this alarm is for.
  treat_missing_data = "breaching"
  alarm_actions      = local.topic
  ok_actions         = local.topic
  depends_on         = [aws_cloudwatch_log_metric_filter.heartbeats]

  metric_query {
    id          = "fresh"
    expression  = "MIN([konjir, caddy])"
    label       = "Fresh heartbeats from the quieter copy"
    return_data = true
  }
  dynamic "metric_query" {
    for_each = toset(["konjir", "caddy"])
    content {
      id = metric_query.key
      metric {
        namespace   = local.namespace
        metric_name = "FreshHeartbeats-${metric_query.key}"
        stat        = "Sum"
        period      = 600
      }
    }
  }
}

# A log flood is rotated on the instance, but every line shipped is paid for ($0.50 a GB).
resource "aws_cloudwatch_metric_alarm" "log_flood" {
  alarm_name          = "${var.name}-log-flood"
  alarm_description   = "Over ${var.log_flood_gib_per_hour} GiB of log lines in an hour into ${local.log_group}, at $0.50 a GB. Find the line that repeats (CloudWatch Logs Insights: stats count(*) by message), then fix or restart what writes it; see README, Logs and alarms."
  namespace           = "AWS/Logs"
  metric_name         = "IncomingBytes"
  dimensions          = { LogGroupName = aws_cloudwatch_log_group.konnect.name }
  statistic           = "Sum"
  period              = 3600
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.log_flood_gib_per_hour * 1024 * 1024 * 1024
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.topic
  ok_actions          = local.topic
}

# The agent's root-disk use (observe.sh), whatever its dimensions (the instance, the device's file
# system), through a Metrics Insights query, so a replaced instance needs no change here. A log
# flood is rotated every 10 minutes; this catches what else fills the disk (releases, the journal).
resource "aws_cloudwatch_metric_alarm" "disk" {
  alarm_name          = "${var.name}-disk-high"
  alarm_description   = "The instance's root disk is over ${var.disk_used_percent}% full: deploys and Caddy's certificate renewals fail when it fills. In a shell: sudo du -xh -d1 / | sort -h; check /var/log/konjir, /var/log/journal and /opt/konjir/releases; see README, Logs and alarms."
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.disk_used_percent
  evaluation_periods  = 2
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.topic
  ok_actions          = local.topic

  metric_query {
    id          = "disk"
    expression  = "SELECT MAX(disk_used_percent) FROM \"${local.namespace}\""
    period      = 300
    return_data = true
  }
}

# ---- The database

resource "aws_cloudwatch_metric_alarm" "db_cpu" {
  alarm_name          = "${var.name}-rds-cpu-high"
  alarm_description   = "konnect's database has averaged over ${var.db_cpu_percent}% CPU for 15 minutes. Look in the logs for a runaway query or a flood of requests; a db.t4g.micro out of CPU credits (CPUCreditBalance) is throttled. Consider a bigger db_instance_class; see README, Logs and alarms."
  namespace           = "AWS/RDS"
  metric_name         = "CPUUtilization"
  dimensions          = { DBInstanceIdentifier = var.db_instance_identifier }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.db_cpu_percent
  treat_missing_data  = "missing"
  alarm_actions       = local.topic
  ok_actions          = local.topic
}

resource "aws_cloudwatch_metric_alarm" "db_storage" {
  alarm_name          = "${var.name}-rds-storage-low"
  alarm_description   = "konnect's database has under ${var.db_free_storage_gib} GiB free. Raise db_allocated_gib in deploy/terraform/variables.tf and deploy it, before writes start failing: RDS grows storage in place, but at its next maintenance window, as the module doesn't apply immediately, so raise it early; see README, Logs and alarms."
  namespace           = "AWS/RDS"
  metric_name         = "FreeStorageSpace"
  dimensions          = { DBInstanceIdentifier = var.db_instance_identifier }
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "LessThanThreshold"
  threshold           = var.db_free_storage_gib * 1024 * 1024 * 1024
  treat_missing_data  = "missing"
  alarm_actions       = local.topic
  ok_actions          = local.topic
}

output "log_group_name" { value = aws_cloudwatch_log_group.konnect.name }
output "log_group_arn" { value = aws_cloudwatch_log_group.konnect.arn }

# Renamed from "kolab" (2026-12-13), in Terraform only: the group keeps its name, /konjir/<name>.
moved {
  from = aws_cloudwatch_log_group.kolab
  to   = aws_cloudwatch_log_group.konnect
}
output "metrics_namespace" { value = local.namespace }
output "alarm_topic_arn" { value = aws_sns_topic.alarms.arn }
output "alarm_names" {
  value = concat(
    [aws_cloudwatch_metric_alarm.healthz.alarm_name, aws_cloudwatch_metric_alarm.service_exits.alarm_name],
    [aws_cloudwatch_metric_alarm.outbox_dead.alarm_name, aws_cloudwatch_metric_alarm.errors.alarm_name, aws_cloudwatch_metric_alarm.break_glass.alarm_name],
    [aws_cloudwatch_metric_alarm.admin_granted.alarm_name],
    [aws_cloudwatch_metric_alarm.no_logs.alarm_name, aws_cloudwatch_metric_alarm.log_flood.alarm_name, aws_cloudwatch_metric_alarm.disk.alarm_name],
    [aws_cloudwatch_metric_alarm.db_cpu.alarm_name, aws_cloudwatch_metric_alarm.db_storage.alarm_name],
  )
}
