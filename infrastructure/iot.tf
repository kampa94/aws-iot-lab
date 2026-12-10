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

resource "aws_iot_topic_rule" "telemetry_to_timestream" {
  name        = "${var.project}_telemetry_to_timestream"
  description = "Persist device telemetry from devices/+/telemetry to Timestream"
  enabled     = true
  sql_version = "2016-03-23"
  sql         = "SELECT * FROM 'devices/+/telemetry'"

  timestream {
    database_name = aws_timestreamwrite_database.telemetry.database_name
    table_name    = aws_timestreamwrite_table.telemetry.table_name
    role_arn      = aws_iam_role.iot_timestream_writer.arn

    dimension {
      name  = "deviceId"
      value = "$${topic(2)}"
    }
    dimension {
      name  = "event"
      value = "$${event}"
    }
    dimension {
      name  = "state"
      value = "$${state}"
    }

    timestamp {
      unit  = "MILLISECONDS"
      value = "$${time_to_epoch(timestamp, \"yyyy-MM-dd'T'HH:mm:ss.SSS'Z'\")}"
    }
  }
}
