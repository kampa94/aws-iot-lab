resource "aws_iam_role" "iot_provisioning" {
  name = "${var.project}-iot-provisioning"

  assume_role_policy = local.service_assume_role_policies["iot.amazonaws.com"]
}

resource "aws_iam_role_policy_attachment" "iot_provisioning" {
  role       = aws_iam_role.iot_provisioning.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSIoTThingsRegistration"
}

resource "aws_iot_provisioning_template" "fleet" {
  name                  = local.fleet_provisioning_template_name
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
                Resource = "${local.iot_arn_prefix}:topic/devices/$${iot:Connection.Thing.ThingName}/telemetry"
              },
              {
                Effect   = "Allow"
                Action   = "iot:Publish"
                Resource = "${local.iot_arn_prefix}:topic/$aws/things/$${iot:Connection.Thing.ThingName}/shadow/*"
              },
              {
                Effect   = "Allow"
                Action   = "iot:Subscribe"
                Resource = "${local.iot_arn_prefix}:topicfilter/$aws/things/$${iot:Connection.Thing.ThingName}/shadow/*"
              },
              {
                Effect   = "Allow"
                Action   = "iot:Receive"
                Resource = "${local.iot_arn_prefix}:topic/$aws/things/$${iot:Connection.Thing.ThingName}/shadow/*"
              },
            ]
          }
        }
      }
    }
  })
}
