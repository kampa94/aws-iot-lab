resource "aws_iam_role" "iot_dynamodb_writer" {
  name = "${var.project}-iot-dynamodb-writer"

  assume_role_policy = local.service_assume_role_policies["iot.amazonaws.com"]
}

resource "aws_iam_role_policy" "iot_dynamodb_writer" {
  name = "${var.project}-iot-dynamodb-writer"
  role = aws_iam_role.iot_dynamodb_writer.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "dynamodb:PutItem"
        Resource = aws_dynamodb_table.telemetry.arn
      },
      {
        Effect   = "Allow"
        Action   = "cloudwatch:PutMetricData"
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = "sqs:SendMessage"
        Resource = aws_sqs_queue.telemetry_dlq.arn
      },
    ]
  })
}

resource "aws_sqs_queue" "telemetry_dlq" {
  name = "${var.project}-telemetry-dlq"
}

resource "aws_iot_topic_rule" "telemetry_to_dynamodb" {
  name        = "${var.project}_telemetry_to_dynamodb"
  description = "Persist device telemetry from devices/+/telemetry to DynamoDB"
  enabled     = true
  sql_version = "2016-03-23"
  sql         = "SELECT *, topic(2) AS deviceId, floor(time_to_epoch(timestamp, \"yyyy-MM-dd'T'HH:mm:ss.SSS'Z'\") / 1000) + ${var.telemetry_ttl_days * 86400} AS expiresAt FROM 'devices/+/telemetry'"

  dynamodbv2 {
    role_arn = aws_iam_role.iot_dynamodb_writer.arn

    put_item {
      table_name = aws_dynamodb_table.telemetry.name
    }
  }

  cloudwatch_metric {
    metric_namespace = var.project
    metric_name      = "waterMl"
    metric_value     = "$${waterMl}"
    metric_unit      = "Count"
    role_arn         = aws_iam_role.iot_dynamodb_writer.arn
  }

  cloudwatch_metric {
    metric_namespace = var.project
    metric_name      = "coffeeG"
    metric_value     = "$${coffeeG}"
    metric_unit      = "Count"
    role_arn         = aws_iam_role.iot_dynamodb_writer.arn
  }

  cloudwatch_metric {
    metric_namespace = var.project
    metric_name      = "temperatureC"
    metric_value     = "$${temperatureC}"
    metric_unit      = "None"
    role_arn         = aws_iam_role.iot_dynamodb_writer.arn
  }

  cloudwatch_metric {
    metric_namespace = var.project
    metric_name      = "espressosBrewed"
    metric_value     = "$${espressosBrewed}"
    metric_unit      = "Count"
    role_arn         = aws_iam_role.iot_dynamodb_writer.arn
  }

  error_action {
    sqs {
      role_arn   = aws_iam_role.iot_dynamodb_writer.arn
      queue_url  = aws_sqs_queue.telemetry_dlq.url
      use_base64 = false
    }
  }
}
