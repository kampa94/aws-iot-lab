resource "aws_timestreamwrite_database" "telemetry" {
  database_name = "${var.project}-telemetry"
}

resource "aws_timestreamwrite_table" "telemetry" {
  database_name = aws_timestreamwrite_database.telemetry.database_name
  table_name    = "telemetry"

  schema {
    composite_partition_key {
      name = "deviceId"
      type = "DIMENSION"
    }
  }

  retention_properties {
    magnetic_store_retention_period_in_days = var.timestream_magnetic_retention_days
    memory_store_retention_period_in_hours  = var.timestream_memory_retention_hours
  }
}

resource "aws_iam_role" "iot_timestream_writer" {
  name = "${var.project}-iot-timestream-writer"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { Service = "iot.amazonaws.com" }
        Action    = "sts:AssumeRole"
      },
    ]
  })
}

resource "aws_iam_role_policy" "iot_timestream_writer" {
  name = "${var.project}-iot-timestream-writer"
  role = aws_iam_role.iot_timestream_writer.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["timestream:DescribeEndpoints", "timestream:WriteRecords"]
        Resource = aws_timestreamwrite_table.telemetry.arn
      },
    ]
  })
}
