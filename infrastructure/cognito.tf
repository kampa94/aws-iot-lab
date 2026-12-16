# Cognito User Pool for the console users: admins (nExpressed staff) and
# users (machine owners). The backend validates the JWT with aws-jwt-verify;
# no Identity Pool, no hosted UI, no callback URLs (login goes through the
# backend proxy with USER_PASSWORD_AUTH).

resource "aws_cognito_user_pool" "users" {
  name                = "${var.project}-users"
  username_attributes = ["email"]

  auto_verified_attributes = ["email"]

  password_policy {
    minimum_length                   = 12
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 7
  }

  # No MFA: exercise scope.
  mfa_configuration = "OFF"
}

resource "aws_cognito_user_pool_client" "console" {
  name         = "${var.project}-console"
  user_pool_id = aws_cognito_user_pool.users.id

  generate_secret = false

  explicit_auth_flows = [
    "ALLOW_USER_PASSWORD_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
  ]
}

resource "aws_cognito_user_group" "admins" {
  name         = "admins"
  user_pool_id = aws_cognito_user_pool.users.id
  precedence   = 1
  description  = "Staff nExpressed: vede e opera su tutte le macchine"
}

resource "aws_cognito_user_group" "users" {
  name         = "users"
  user_pool_id = aws_cognito_user_pool.users.id
  precedence   = 2
  description  = "Proprietari consumer: vedono e comandano solo le proprie macchine"
}

resource "random_password" "cognito_admin" {
  length  = 20
  special = true
}

resource "aws_secretsmanager_secret" "cognito_admin" {
  name = "${var.project}/cognito-admin"
}

resource "aws_secretsmanager_secret_version" "cognito_admin" {
  secret_id = aws_secretsmanager_secret.cognito_admin.id
  secret_string = jsonencode({
    username = var.cognito_admin_email
    password = random_password.cognito_admin.result
  })
}

# Seed admin. Cognito forces a password change at first login
# (status FORCE_CHANGE_PASSWORD, handled by the backend proxy).
resource "aws_cognito_user" "admin" {
  user_pool_id       = aws_cognito_user_pool.users.id
  username           = var.cognito_admin_email
  temporary_password = random_password.cognito_admin.result

  attributes = {
    email          = var.cognito_admin_email
    email_verified = "true"
  }
}

resource "aws_cognito_user_in_group" "admin" {
  user_pool_id = aws_cognito_user_pool.users.id
  group_name   = aws_cognito_user_group.admins.name
  username     = aws_cognito_user.admin.username
}
