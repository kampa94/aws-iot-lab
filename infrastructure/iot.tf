resource "aws_iot_certificate" "claim" {
  active = true
}

resource "aws_iot_policy" "claim" {
  name = "${var.project}-claim-policy"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "iot:Connect"
        Resource = "*"
      },
      {
        Effect = "Allow"
        Action = ["iot:Publish", "iot:Receive"]
        Resource = [
          "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topic/$aws/certificates/create/json",
          "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topic/$aws/certificates/create/json/*",
          "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topic/$aws/provisioning-templates/${var.project}-fleet-provisioning/provision/json",
          "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topic/$aws/provisioning-templates/${var.project}-fleet-provisioning/provision/json/*",
        ]
      },
      {
        Effect = "Allow"
        Action = "iot:Subscribe"
        Resource = [
          "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topicfilter/$aws/certificates/create/json",
          "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topicfilter/$aws/certificates/create/json/*",
          "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topicfilter/$aws/provisioning-templates/${var.project}-fleet-provisioning/provision/json",
          "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topicfilter/$aws/provisioning-templates/${var.project}-fleet-provisioning/provision/json/*",
        ]
      },
    ]
  })
}

resource "aws_iot_policy_attachment" "claim" {
  policy = aws_iot_policy.claim.name
  target = aws_iot_certificate.claim.arn
}

resource "aws_iam_role" "iot_provisioning" {
  name = "${var.project}-iot-provisioning"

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

resource "aws_iam_role_policy_attachment" "iot_provisioning" {
  role       = aws_iam_role.iot_provisioning.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSIoTThingsRegistration"
}

resource "aws_iot_provisioning_template" "fleet" {
  name                  = "${var.project}-fleet-provisioning"
  description           = "Fleet provisioning by claim for nExpressed coffee machines"
  type                  = "FLEET_PROVISIONING"
  enabled               = true
  provisioning_role_arn = aws_iam_role.iot_provisioning.arn

  # Pre-provisioning gate: only device ids with a pending row in the
  # onboard_list Postgres table may complete provisioning. The hook claims
  # the row atomically and fails closed (allowProvisioning: false) on any
  # error or unknown device.
  pre_provisioning_hook {
    payload_version = "2020-04-01"
    target_arn      = aws_lambda_function.onboard_hook.arn
  }

  template_body = jsonencode({
    Parameters = {
      ThingName = { Type = "String" }
    }
    Resources = {
      certificate = {
        Type = "AWS::IoT::Certificate"
        Properties = {
          CertificateId = { Ref = "AWS::IoT::Certificate::Id" }
          Status        = "Active"
        }
      }
      thing = {
        Type = "AWS::IoT::Thing"
        Properties = {
          ThingName = { Ref = "ThingName" }
        }
      }
      policy = {
        Type = "AWS::IoT::Policy"
        Properties = {
          PolicyDocument = {
            Version = "2012-10-17"
            Statement = [
              {
                Effect   = "Allow"
                Action   = "iot:Connect"
                Resource = "*"
              },
              {
                Effect   = "Allow"
                Action   = "iot:Publish"
                Resource = "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topic/devices/$${iot:Connection.Thing.ThingName}/telemetry"
              },
              {
                Effect   = "Allow"
                Action   = "iot:Publish"
                Resource = "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topic/$aws/things/$${iot:Connection.Thing.ThingName}/shadow/*"
              },
              {
                Effect   = "Allow"
                Action   = "iot:Subscribe"
                Resource = "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topicfilter/$aws/things/$${iot:Connection.Thing.ThingName}/shadow/*"
              },
              {
                Effect   = "Allow"
                Action   = "iot:Receive"
                Resource = "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:topic/$aws/things/$${iot:Connection.Thing.ThingName}/shadow/*"
              },
            ]
          }
        }
      }
    }
  })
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
