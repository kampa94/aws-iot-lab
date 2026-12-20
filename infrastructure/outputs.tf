output "iot_endpoint" {
  description = "AWS IoT Core data plane endpoint (ATS)"
  value       = data.aws_iot_endpoint.data.endpoint_address
}

output "claim_certificate_pem" {
  description = "Claim certificate PEM for fleet provisioning. Export: terraform output -raw claim_certificate_pem > ../nesxpressed-emulator/certs/aws/claim.crt"
  value       = aws_iot_certificate.claim.certificate_pem
  sensitive   = true
}

output "claim_private_key" {
  description = "Claim private key PEM for fleet provisioning. Export: terraform output -raw claim_private_key > ../nesxpressed-emulator/certs/aws/claim.key"
  value       = aws_iot_certificate.claim.private_key
  sensitive   = true
}

output "telemetry_table_name" {
  description = "DynamoDB table for device telemetry"
  value       = aws_dynamodb_table.telemetry.name
}

output "onboard_db_address" {
  description = "Address of the RDS PostgreSQL instance holding onboard_list"
  value       = aws_db_instance.onboard.address
}

output "onboard_db_secret_arn" {
  description = "Secrets Manager secret with the onboard DB credentials (username, password, host, port, dbname)"
  value       = aws_secretsmanager_secret.onboard_db.arn
}

output "cognito_user_pool_id" {
  description = "Cognito user pool id for the console users"
  value       = aws_cognito_user_pool.users.id
}

output "cognito_client_id" {
  description = "Cognito app client id used by the backend proxy for InitiateAuth"
  value       = aws_cognito_user_pool_client.console.id
}

output "cognito_admin_password_secret_arn" {
  description = "Secrets Manager secret with the seeded admin credentials (username, password)"
  value       = aws_secretsmanager_secret.cognito_admin.arn
}

output "onboard_db_port" {
  description = "Port of the RDS PostgreSQL instance holding onboard_list"
  value       = aws_db_instance.onboard.port
}

output "cognito_group_names" {
  description = "Names of the Cognito groups for administrators and machine owners"
  value = {
    admins = aws_cognito_user_group.admins.name
    users  = aws_cognito_user_group.users.name
  }
}

output "claim_certificate_id" {
  description = "ID of the claim certificate used for fleet provisioning"
  value       = aws_iot_certificate.claim.id
}

output "telemetry_archive_bucket" {
  description = "S3 bucket with the long-term telemetry archive (rule S3 action)"
  value       = aws_s3_bucket.telemetry_archive.bucket
}

output "telemetry_archive_glue_table" {
  description = "Glue database and table pair exposing the archive to Athena"
  value = {
    database = aws_glue_catalog_database.telemetry_archive.name
    table    = aws_glue_catalog_table.telemetry_archive.name
  }
}
