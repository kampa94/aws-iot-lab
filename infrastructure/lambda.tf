# Fleet provisioning pre-provisioning hook: AWS IoT invokes this Lambda
# on every RegisterThing against the fleet template, before the thing,
# certificate and policy are created.
#
# The function runs OUTSIDE the VPC (option (b)). It reaches the Secrets
# Manager public endpoint directly and connects to the onboard DB through
# its public address (the RDS group allows 0.0.0.0/0 on 5432). In
# production prefer: Lambda in a VPC with a secretsmanager interface
# endpoint and a private RDS instance.

# archive_file zips the lambdas/onboard-hook directory, including its
# node_modules, which is git-ignored. BEFORE `terraform apply` run
# `npm install --omit=dev` in infrastructure/lambdas/onboard-hook, otherwise
# the zip lacks its dependencies and the Lambda fails at runtime with
# "Cannot find module 'pg'": the hook denies every provisioning request.
data "archive_file" "onboard_hook" {
  type        = "zip"
  source_dir  = "${path.module}/lambdas/onboard-hook"
  output_path = "${path.module}/lambdas/onboard-hook.zip"
}

resource "aws_iam_role" "onboard_hook" {
  name = "${var.project}-onboard-hook"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { Service = "lambda.amazonaws.com" }
        Action    = "sts:AssumeRole"
      },
    ]
  })
}

# Managed basic execution policy: CloudWatch Logs only.
resource "aws_iam_role_policy_attachment" "onboard_hook_logs" {
  role       = aws_iam_role.onboard_hook.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "onboard_hook_secrets" {
  name = "read-onboard-db-secret"
  role = aws_iam_role.onboard_hook.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "secretsmanager:GetSecretValue"
        Resource = [aws_secretsmanager_secret.onboard_db.arn]
      },
    ]
  })
}

resource "aws_lambda_function" "onboard_hook" {
  function_name = "${var.project}-onboard-hook"
  role          = aws_iam_role.onboard_hook.arn
  runtime       = "nodejs22.x"
  handler       = "index.handler"

  filename         = data.archive_file.onboard_hook.output_path
  source_code_hash = data.archive_file.onboard_hook.output_base64sha256

  memory_size = 256
  # AWS IoT abandons the hook call after 5 seconds; the margin covers retries.
  timeout = 10

  environment {
    variables = {
      SECRET_ARN = aws_secretsmanager_secret.onboard_db.arn
      DBNAME     = "onboard"
    }
  }
}

resource "aws_lambda_permission" "onboard_hook" {
  statement_id   = "AllowIoTFleetProvisioning"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.onboard_hook.function_name
  principal      = "iot.amazonaws.com"
  source_account = data.aws_caller_identity.current.account_id
  # Confused-deputy prevention: only this provisioning template may invoke.
  # ARN built from inputs to avoid a cycle: the template cannot be updated
  # until this permission exists, so it must not reference the resource.
  source_arn = "arn:aws:iot:${var.region}:${data.aws_caller_identity.current.account_id}:provisioningtemplate/${var.project}-fleet-provisioning"
}
