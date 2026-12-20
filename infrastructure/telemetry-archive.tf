/**
 * Long-term telemetry archive. Design note: the natural AWS path is a
 * Kinesis Data Firehose delivery stream (buffering, batching, gzip), but this
 * AWS account cannot subscribe Firehose (SubscriptionRequiredException on
 * ListDeliveryStreams, sandbox-account whitelist). The topic rule therefore
 * writes each telemetry JSON directly to S3, one object per message, with the
 * ingest date computed in the rule SQL so the prefix stays partitioned.
 * A Glue table with Athena partition projection reads the archive back:
 * no crawler, no extra Lambda, pure IaC.
 */

resource "aws_s3_bucket" "telemetry_archive" {
  bucket = "${var.project}-telemetry-archive-${data.aws_caller_identity.current.account_id}"

  tags = {
    Project = var.project
    Purpose = "telemetry-archive"
  }
}

resource "aws_s3_bucket_public_access_block" "telemetry_archive" {
  bucket                  = aws_s3_bucket.telemetry_archive.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "telemetry_archive" {
  bucket = aws_s3_bucket.telemetry_archive.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "telemetry_archive" {
  bucket = aws_s3_bucket.telemetry_archive.id

  rule {
    id     = "archive-retention"
    status = "Enabled"

    filter {}

    expiration {
      days = var.telemetry_archive_retention_days
    }
  }
}

resource "aws_iam_role" "iot_s3_archive_writer" {
  name = "${var.project}-iot-s3-archive-writer"

  assume_role_policy = local.service_assume_role_policies["iot.amazonaws.com"]
}

resource "aws_iam_role_policy" "iot_s3_archive_writer" {
  name = "${var.project}-iot-s3-archive-writer"
  role = aws_iam_role.iot_s3_archive_writer.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "s3:PutObject"
        Resource = "${aws_s3_bucket.telemetry_archive.arn}/*"
      },
    ]
  })
}

resource "aws_glue_catalog_database" "telemetry_archive" {
  # Glue names reject hyphens: the project prefix becomes a snake_case one.
  name = "${replace(var.project, "-", "_")}_telemetry_archive"
}

resource "aws_glue_catalog_table" "telemetry_archive" {
  name          = "telemetry"
  database_name = aws_glue_catalog_database.telemetry_archive.name
  table_type    = "EXTERNAL_TABLE"

  # Athena partition projection: partitions are derived from the S3 prefix,
  # with no crawler and no partition-refresh Lambda.
  parameters = {
    "EXTERNAL"                             = "TRUE"
    "projection.enabled"                   = "true"
    "projection.ingest_date.type"          = "date"
    "projection.ingest_date.format"        = "yyyy-MM-dd"
    "projection.ingest_date.interval"      = "1"
    "projection.ingest_date.interval.unit" = "DAYS"
    "projection.ingest_date.range"         = "${var.telemetry_archive_partition_start},NOW"
    "storage.location.template"            = "s3://${aws_s3_bucket.telemetry_archive.bucket}/telemetry/ingest_date=$${ingest_date}/"
  }

  storage_descriptor {
    location      = "s3://${aws_s3_bucket.telemetry_archive.bucket}/telemetry/"
    input_format  = "org.apache.hadoop.mapred.TextInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat"

    ser_de_info {
      name                  = "telemetry-json"
      serialization_library = "org.openx.data.jsonserde.JsonSerDe"
      parameters = {
        "ignore.malformed.json" = "TRUE"
      }
    }

    columns {
      name = "timestamp"
      type = "string"
    }
    columns {
      name = "event"
      type = "string"
    }
    columns {
      name = "state"
      type = "string"
    }
    columns {
      name = "waterml"
      type = "double"
    }
    columns {
      name = "coffeeg"
      type = "double"
    }
    columns {
      name = "temperaturec"
      type = "double"
    }
    columns {
      name = "espressosbrewed"
      type = "bigint"
    }
    columns {
      name = "boileronms"
      type = "double"
    }
    columns {
      name = "waterpumpedmltotal"
      type = "double"
    }
    columns {
      name = "brewssincedescale"
      type = "bigint"
    }
    columns {
      name = "warnings"
      type = "array<string>"
    }
    columns {
      name = "deviceid"
      type = "string"
    }
    columns {
      name = "expiresat"
      type = "bigint"
    }
  }

  partition_keys {
    name = "ingest_date"
    type = "string"
  }
}

/**
 * Console-only alarms on the metrics the rule already publishes. No SNS:
 * verification happens in the AWS console during the e2e smoke.
 * The rule emits one metric stream for the whole fleet, so the Maximum
 * statistic catches any single overheating device.
 */
resource "aws_cloudwatch_metric_alarm" "temperature_overheating" {
  alarm_name          = "${var.project}-temperature-overheating"
  alarm_description   = "Any device reported a boiler temperature above the safe limit"
  namespace           = var.project
  metric_name         = "temperatureC"
  statistic           = "Maximum"
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.temperature_alarm_threshold_c
  evaluation_periods  = 2
  period              = 300
  datapoints_to_alarm = 2
  treat_missing_data  = "notBreaching"

  tags = {
    Project = var.project
  }
}

resource "aws_cloudwatch_metric_alarm" "telemetry_silent" {
  alarm_name          = "${var.project}-telemetry-silent"
  alarm_description   = "No temperature telemetry from the fleet for over an hour"
  namespace           = var.project
  metric_name         = "temperatureC"
  statistic           = "SampleCount"
  comparison_operator = "LessThanOrEqualToThreshold"
  threshold           = 0
  evaluation_periods  = 4
  period              = 900
  datapoints_to_alarm = 4
  treat_missing_data  = "breaching"

  tags = {
    Project = var.project
  }
}
