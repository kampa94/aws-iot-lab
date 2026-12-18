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
          "${local.iot_arn_prefix}:topic/$aws/certificates/create/json",
          "${local.iot_arn_prefix}:topic/$aws/certificates/create/json/*",
          "${local.iot_arn_prefix}:topic/$aws/provisioning-templates/${local.fleet_provisioning_template_name}/provision/json",
          "${local.iot_arn_prefix}:topic/$aws/provisioning-templates/${local.fleet_provisioning_template_name}/provision/json/*",
        ]
      },
      {
        Effect = "Allow"
        Action = "iot:Subscribe"
        Resource = [
          "${local.iot_arn_prefix}:topicfilter/$aws/certificates/create/json",
          "${local.iot_arn_prefix}:topicfilter/$aws/certificates/create/json/*",
          "${local.iot_arn_prefix}:topicfilter/$aws/provisioning-templates/${local.fleet_provisioning_template_name}/provision/json",
          "${local.iot_arn_prefix}:topicfilter/$aws/provisioning-templates/${local.fleet_provisioning_template_name}/provision/json/*",
        ]
      },
    ]
  })
}

resource "aws_iot_policy_attachment" "claim" {
  policy = aws_iot_policy.claim.name
  target = aws_iot_certificate.claim.arn
}
