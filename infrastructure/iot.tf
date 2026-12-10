resource "aws_iot_thing" "device" {
  name = var.thing_name
}

resource "aws_iot_certificate" "device" {
  active = true
}

resource "aws_iot_thing_principal_attachment" "device" {
  thing     = aws_iot_thing.device.name
  principal = aws_iot_certificate.device.arn
}

resource "aws_iot_policy" "device" {
  name = "${var.project}-device-policy"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "iot:Connect"
        Resource = "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:client/$${iot:Connection.Thing.ThingName}"
      },
      {
        Effect   = "Allow"
        Action   = "iot:Publish"
        Resource = "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topic/devices/$${iot:Connection.Thing.ThingName}/telemetry"
      },
    ]
  })
}

resource "aws_iot_policy_attachment" "device" {
  policy = aws_iot_policy.device.name
  target = aws_iot_certificate.device.arn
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
}
