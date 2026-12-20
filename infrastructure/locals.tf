locals {
  iot_arn_prefix                   = "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}"
  fleet_provisioning_template_name = "${var.project}-fleet-provisioning"
  onboard_db_name                  = "onboard"
  onboard_db_username              = "nexpressed_app"

  service_assume_role_policies = {
    for principal in [
      "iot.amazonaws.com",
      "lambda.amazonaws.com",
      "firehose.amazonaws.com",
      ] : principal => jsonencode({
        Version = "2012-10-17"
        Statement = [
          {
            Effect    = "Allow"
            Principal = { Service = principal }
            Action    = "sts:AssumeRole"
          },
        ]
    })
  }
}
